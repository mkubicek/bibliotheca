import { isDocument } from "./documents/formats.js";
import { viewers } from "./documents/index.js";
import { isSea, getAsset } from "node:sea";
import express, { type Request, type Response } from "express";
import { z } from "zod";
import type { AppConfig } from "./config.js";
import {
  ArtifactError,
  type ArtifactRecord,
  type ArtifactRepository,
} from "./artifacts.js";
import { FixedWindowRateLimiter } from "./auth.js";
import { type ContentAuthorization, SharingService } from "./sharing.js";
import {
  acceptedOrigins,
  noStore,
  requireOrigin,
  serializeArtifact,
} from "./http.js";
import { shareShellHtml, shareShellScript } from "./share-shell.js";
import { artifactPage } from "./artifact-page.js";
import { linkedLibrary, withoutLibraryLinks } from "./library-links.js";
import { registerOfflineFrame } from "./offline-frame.js";
import { registerThreadRoutes } from "./thread-routes.js";
import { registerReadingRoutes, type ReadingPlaces } from "./reading-places.js";
import { registerSummaryRoutes, type Summaries } from "./summaries.js";
import type { ThreadedComments } from "./threads.js";

const sessionSchema = z.union([
  z.object({ token: z.string().min(20).max(200) }).strict(),
  z.object({ previewGrant: z.string().min(20).max(200) }).strict(),
]);
const guestCommentSchema = z
  .object({ displayName: z.string(), body: z.string() })
  .strict();
const previewRenderSchema = z
  .object({ grant: z.string().min(20).max(200) })
  .strict();
const httpFrameSchema = z.union([
  previewRenderSchema,
  z.object({ csrfToken: z.string().length(43) }).strict(),
]);
export const annotationSchema = z
  .object({
    quote: z.string().min(1).max(2000),
    prefix: z.string().max(200),
    suffix: z.string().max(200),
  })
  .strict();
const ownerAnnotationSchema = z
  .object({
    grant: z.string().min(20).max(200),
    id: z.string().uuid().optional(),
    body: z.string().min(1).max(5000),
    annotation: annotationSchema,
  })
  .strict();

function parsed<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new ArtifactError("invalid_request", "Request body is invalid");
  return result.data;
}

function rawCsp(
  config: AppConfig,
  scripts: boolean,
  trustedViewer = false,
): string {
  if (
    !trustedViewer &&
    config.adminOrigin.origin === config.contentOrigin.origin
  )
    scripts = false;
  return [
    `sandbox${scripts ? " allow-scripts" : ""}`,
    "default-src 'none'",
    scripts ? "script-src 'unsafe-inline'" : "script-src 'none'",
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data:",
    "media-src data: blob:",
    "connect-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "manifest-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${[
      ...acceptedOrigins(config.contentOrigin, !config.cookieSecure),
      ...acceptedOrigins(config.adminOrigin, !config.cookieSecure),
    ].join(" ")}`,
  ].join("; ");
}

function routeParameter(value: string | string[] | undefined): string {
  if (typeof value !== "string")
    throw new ArtifactError("invalid_route", "Route parameter is invalid");
  return value;
}

function attachmentHeader(name: string): string {
  const fallback =
    name.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 100) || "artifact";
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export interface ContentRouterDependencies {
  config: AppConfig;
  artifacts: ArtifactRepository;
  sharing: SharingService;
  comments: ThreadedComments;
  places: ReadingPlaces;
  summaries: Summaries;
}

export function createContentApp(
  dependencies: ContentRouterDependencies,
): express.Application {
  const { config, artifacts, sharing, comments, places, summaries } =
    dependencies;
  const app = express();
  const commentIpLimiter = new FixedWindowRateLimiter(10, 60 * 1000);
  const commentSessionLimiter = new FixedWindowRateLimiter(6, 60 * 1000);
  const adminOrigins = acceptedOrigins(
    config.adminOrigin,
    !config.cookieSecure,
  );
  const contentOrigins = acceptedOrigins(
    config.contentOrigin,
    !config.cookieSecure,
  );
  const contentCookieName = config.cookieSecure
    ? "__Host-content"
    : "bibliotheca_content";
  const cookieOptions = {
    secure: config.cookieSecure,
    httpOnly: true,
    sameSite: "strict" as const,
    path: "/",
    maxAge: config.shareSessionTtlSeconds * 1000,
  };

  app.use(noStore);
  const json = express.json({ limit: "16kb", strict: true, inflate: false });
  const form = express.urlencoded({
    limit: "4kb",
    extended: false,
    inflate: false,
  });
  app.get("/healthz", (_request, response) => response.json({ status: "ok" }));

  app.get(["/bibliotheca.svg", "/favicon.svg"], (request, response) => {
    if (isSea()) {
      response.type("svg").send(Buffer.from(getAsset(request.path.slice(1))));
      return;
    }
    const root =
      process.env.NODE_ENV === "production"
        ? "dist/client"
        : "src/client/public";
    response.sendFile(request.path.slice(1), { root });
  });

  registerOfflineFrame(app, config);

  app.get("/share-shell.js", (_request, response) => {
    response.setHeader("Content-Type", "text/javascript; charset=utf-8");
    response.setHeader("Content-Security-Policy", "default-src 'none'");
    response.send(shareShellScript);
  });

  app.get("/a/:slug", (_request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.setHeader(
      "Content-Security-Policy",
      `default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors ${[...adminOrigins, ...contentOrigins].join(" ")}`,
    );
    response.send(shareShellHtml);
  });

  app.post(
    "/a/:slug/session",
    requireOrigin(contentOrigins),
    json,
    (request, response) => {
      const body = parsed(sessionSchema, request.body);
      if ("token" in body) {
        const existing = request.cookies?.[contentCookieName] as
          string | undefined;
        const result = sharing.exchangeShareToken(
          routeParameter(request.params.slug),
          body.token,
          existing,
        );
        response.cookie(contentCookieName, result.sessionToken, cookieOptions);
        response.status(204).end();
        return;
      }
      const result = sharing.exchangePreviewGrant(
        routeParameter(request.params.slug),
        body.previewGrant,
      );
      response.cookie(contentCookieName, result.sessionToken, cookieOptions);
      response.json({
        artifact: serializeArtifact(result.artifact),
        comments: comments.threads(result.artifact.id),
        reading: places.get(result.artifact.id),
        summary: summaries.get(result.artifact),
        canComment: false,
        // For links into the library, such as the private one to a comment.
        libraryUrl: config.adminOrigin.origin,
        previewGrants: {
          embedded: result.embeddedGrant,
          direct: result.directGrant,
          download: result.downloadGrant,
          annotation: result.annotationGrant,
        },
      });
    },
  );

  function authorize(
    request: Request,
    response: Response,
  ): ContentAuthorization | null {
    const authorization = sharing.authorizeContent(
      routeParameter(request.params.slug),
      request.cookies?.[contentCookieName] as string | undefined,
    );
    if (!authorization) {
      response
        .status(404)
        .json({ error: { code: "not_found", message: "Artifact not found" } });
      return null;
    }
    return authorization;
  }

  app.get("/a/:slug/meta", (request, response) => {
    const authorization = authorize(request, response);
    if (!authorization) return;
    const sessionToken = request.cookies?.[contentCookieName] as string;
    response.vary("Cookie");
    const artifact = serializeArtifact(authorization.artifact);
    response.json({
      // Where it is in the library is nothing a guest needs to know.
      artifact:
        authorization.kind === "owner"
          ? artifact
          : { ...artifact, folderId: undefined, folderName: undefined },
      // Guests get upstream's flat list, which holds no replies or agent notes.
      comments:
        authorization.kind === "owner"
          ? comments.threads(authorization.artifact.id)
          : comments.list(authorization.artifact.id),
      reading:
        authorization.kind === "owner"
          ? places.get(authorization.artifact.id)
          : undefined,
      summary:
        authorization.kind === "owner"
          ? summaries.get(authorization.artifact)
          : undefined,
      canComment:
        authorization.kind === "share" && authorization.commentsEnabled,
      csrfToken: sharing.contentCsrfToken(
        sessionToken,
        authorization.artifact.id,
      ),
    });
  });

  async function sendArtifact(
    artifact: ArtifactRecord,
    response: Response,
    download: boolean,
    owner: boolean,
    theme?: unknown,
  ): Promise<void> {
    const file = await artifacts.readArtifactFile(artifact);
    const contents = owner
      ? file
      : withoutLibraryLinks(file, artifact.fileType, config);
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    response.setHeader("Connection-Allowlist", "()");
    response.vary("Sec-Fetch-Dest");
    if (download) {
      response.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; sandbox",
      );
      response.setHeader(
        "Content-Disposition",
        attachmentHeader(artifact.originalName),
      );
      response.type(artifact.mediaType).send(contents);
      return;
    }
    response.setHeader(
      "Content-Security-Policy",
      rawCsp(
        config,
        isDocument(artifact.fileType) ||
          artifact.fileType === "html" ||
          artifact.fileType === "markdown",
        isDocument(artifact.fileType) && viewers[artifact.fileType].scripted,
      ),
    );
    const page = await artifactPage(
      artifact,
      contents,
      theme,
      owner ? linkedLibrary(config) : undefined,
    );
    if (page !== null) {
      response.type("html").send(page);
      return;
    }
    if (artifact.fileType === "png" || artifact.fileType === "jpeg") {
      response.type(artifact.mediaType).send(contents);
      return;
    }
    response.setHeader(
      "Content-Disposition",
      attachmentHeader(artifact.originalName),
    );
    response.type("application/octet-stream").send(contents);
  }

  app.get("/a/:slug/content", async (request, response) => {
    if (request.get("sec-fetch-dest") !== "iframe") {
      response.redirect(
        302,
        `/a/${encodeURIComponent(routeParameter(request.params.slug))}`,
      );
      return;
    }
    const authorization = authorize(request, response);
    if (!authorization) return;
    response.vary("Cookie");
    await sendArtifact(
      authorization.artifact,
      response,
      false,
      authorization.kind === "owner",
    );
  });

  app.get("/a/:slug/download", async (request, response) => {
    const authorization = authorize(request, response);
    if (!authorization) return;
    response.vary("Cookie");
    await sendArtifact(
      authorization.artifact,
      response,
      true,
      authorization.kind === "owner",
    );
  });

  app.post(
    "/a/:slug/preview-content",
    (request, response, next) => {
      // Insecure HTTP sites lack Fetch Metadata. Allow only a sandbox form
      // POST with independent authorization, never a bare navigation to /content.
      const destination = request.get("sec-fetch-dest");
      const origin = request.get("origin");
      const httpForm =
        config.contentOrigin.protocol === "http:" &&
        destination === undefined &&
        origin === "null" &&
        request.is("application/x-www-form-urlencoded");
      if (destination !== "iframe" && !httpForm) {
        response.status(400).json({
          error: {
            code: "invalid_preview_target",
            message: "Interactive previews must run in a sandboxed frame",
          },
        });
        return;
      }
      // Sandboxed form navigations can have an opaque Origin. Neither the
      // origin nor the destination substitutes for the credentials below.
      if (!contentOrigins.includes(origin ?? "") && origin !== "null") {
        response.status(403).json({
          error: {
            code: "invalid_origin",
            message: "Request origin is not allowed",
          },
        });
        return;
      }
      next();
    },
    form,
    json,
    async (request, response) => {
      const input =
        request.get("sec-fetch-dest") === undefined
          ? parsed(httpFrameSchema, request.body)
          : parsed(previewRenderSchema, request.body);
      if ("csrfToken" in input) {
        const authorization = authorize(request, response);
        if (!authorization) return;
        if (
          !sharing.validateContentCsrf(
            request.cookies[contentCookieName],
            authorization.artifact.id,
            input.csrfToken,
          )
        ) {
          response.status(403).json({
            error: { code: "invalid_csrf", message: "CSRF validation failed" },
          });
          return;
        }
        await sendArtifact(
          authorization.artifact,
          response,
          false,
          authorization.kind === "owner",
        );
        return;
      }
      const artifact = sharing.consumePreviewRenderGrant(
        routeParameter(request.params.slug),
        input.grant,
        "content",
      );
      await sendArtifact(artifact, response, false, true, request.query.theme);
    },
  );

  app.post(
    "/a/:slug/preview-download",
    requireOrigin(contentOrigins),
    form,
    json,
    async (request, response) => {
      const { grant } = parsed(previewRenderSchema, request.body);
      const artifact = sharing.consumePreviewRenderGrant(
        routeParameter(request.params.slug),
        grant,
        "download",
      );
      await sendArtifact(artifact, response, true, true);
    },
  );

  registerThreadRoutes(
    app,
    sharing,
    comments,
    requireOrigin(contentOrigins),
    json,
  );

  registerReadingRoutes(
    app,
    sharing,
    places,
    requireOrigin(contentOrigins),
    json,
  );
  registerSummaryRoutes(
    app,
    sharing,
    summaries,
    requireOrigin(contentOrigins),
    json,
  );

  app.post(
    "/a/:slug/owner-annotations",
    requireOrigin(contentOrigins),
    json,
    (request, response) => {
      const input = parsed(ownerAnnotationSchema, request.body);
      const artifact = sharing.authorizeOwnerAnnotationGrant(
        routeParameter(request.params.slug),
        input.grant,
      );
      response.status(201).json({
        comment: comments.add(
          artifact.id,
          "owner",
          "Owner",
          input.body,
          input.annotation,
          { id: input.id },
        ),
      });
    },
  );

  app.post(
    "/a/:slug/comments",
    requireOrigin(contentOrigins),
    (request, response, next) => {
      const authorization = authorize(request, response);
      if (!authorization) return;
      if (authorization.kind !== "share" || !authorization.commentsEnabled) {
        response.status(403).json({
          error: {
            code: "comments_disabled",
            message: "Guest comments are disabled",
          },
        });
        return;
      }
      const sessionToken = request.cookies?.[contentCookieName] as string;
      if (
        !sharing.validateContentCsrf(
          sessionToken,
          authorization.artifact.id,
          request.get("x-csrf-token"),
        )
      ) {
        response.status(403).json({
          error: { code: "invalid_csrf", message: "CSRF validation failed" },
        });
        return;
      }
      const ipLimit = commentIpLimiter.consume(
        `${request.ip}:${authorization.artifact.id}`,
      );
      const sessionLimit = commentSessionLimiter.consume(
        `${sessionToken ?? "missing"}:${authorization.artifact.id}`,
      );
      const limit = !ipLimit.allowed ? ipLimit : sessionLimit;
      if (!limit.allowed) {
        response.setHeader("Retry-After", String(limit.retryAfterSeconds));
        response.status(429).json({
          error: { code: "rate_limited", message: "Too many comments" },
        });
        return;
      }
      response.locals.commentArtifact = authorization.artifact.id;
      next();
    },
    json,
    (request, response) => {
      const input = parsed(guestCommentSchema, request.body);
      response.status(201).json({
        comment: comments.add(
          response.locals.commentArtifact,
          "guest",
          input.displayName,
          input.body,
        ),
      });
    },
  );

  app.use((_request, response) => {
    response
      .status(404)
      .json({ error: { code: "not_found", message: "Not found" } });
  });

  return app;
}
