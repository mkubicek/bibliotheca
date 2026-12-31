import { createHash, randomUUID } from "node:crypto";
import { artifactPage } from "./artifact-page.js";
import { linkedLibrary } from "./library-links.js";
import { offlineFrameUrl } from "./offline-frame.js";
import { isDocument } from "./documents/formats.js";
import { renderMarkdown } from "./markdown.js";
import { createAccessVerifier } from "./access.js";
import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import multer from "multer";
import { z } from "zod";
import { placeholder, type AppConfig } from "./config.js";
import {
  ArtifactError,
  type ArtifactRecord,
  type ArtifactRepository,
} from "./artifacts.js";
import { FixedWindowRateLimiter, type AdminSession } from "./auth.js";
import { tokenAccessLevels, type AgentSessions } from "./agent-permissions.js";
import { annotationSchema } from "./content-routes.js";
import { readingSchema, type ReadingPlaces } from "./reading-places.js";
import type { Summaries } from "./summaries.js";
import type { ThreadedComments } from "./threads.js";
import { SharingService } from "./sharing.js";
import {
  acceptedOrigins,
  noStore,
  requireOrigin,
  serializeArtifact,
} from "./http.js";

function ownerArtifact(a: ArtifactRecord) {
  return { ...serializeArtifact(a), unread: a.unread, expiresAt: a.expiresAt };
}
const credentialsSchema = z
  .object({ password: z.string().min(1).max(1024) })
  .strict();
const artifactUpdateSchema = z
  .object({
    title: z.string().optional(),
    slug: z.string().optional(),
    folderId: z.string().uuid().nullable().optional(),
  })
  .strict();
const shareSchema = z
  .object({
    commentsEnabled: z.boolean().default(false),
    expiresAt: z.iso
      .datetime()
      .transform((v) => new Date(v).toISOString())
      .nullable()
      .optional(),
  })
  .strict();
const folderSchema = z
  .object({
    name: z.string(),
    parentId: z.string().uuid().nullable().optional(),
  })
  .strict();
const commentSchema = z
  .object({
    body: z.string(),
    // From the installed app, for what was written without a connection.
    id: z.string().uuid().optional(),
    threadId: z.string().uuid().optional(),
    annotation: annotationSchema.optional(),
    version: z.iso.datetime().optional(),
  })
  .strict();

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new ArtifactError("invalid_request", "Request body is invalid");
  return result.data;
}

function clientKey(request: Request): string {
  return request.ip || request.socket.remoteAddress || "unknown";
}

function routeParameter(value: string | string[] | undefined): string {
  if (typeof value !== "string")
    throw new ArtifactError("invalid_route", "Route parameter is invalid");
  return value;
}

export interface AdminRouterDependencies {
  config: AppConfig;
  artifacts: ArtifactRepository;
  sessions: AgentSessions;
  sharing: SharingService;
  comments: ThreadedComments;
  places: ReadingPlaces;
  summaries: Summaries;
}

export function createAdminApi(
  dependencies: AdminRouterDependencies,
): express.Router {
  const { config, artifacts, sessions, sharing, comments, places, summaries } =
    dependencies;
  const router = express.Router();
  const loginLimiter = new FixedWindowRateLimiter(5, 15 * 60 * 1000);
  const globalLoginLimiter = new FixedWindowRateLimiter(25, 15 * 60 * 1000);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: config.uploadLimitBytes,
      files: 1,
      fields: 8,
      fieldSize: 16 * 1024,
    },
  });
  const adminOrigins = acceptedOrigins(
    config.adminOrigin,
    !config.cookieSecure,
  );
  const adminCookieName = config.cookieSecure
    ? "__Host-admin"
    : "bibliotheca_admin";
  const cookieOptions = {
    secure: config.cookieSecure,
    httpOnly: true,
    sameSite: "strict" as const,
    path: "/",
    maxAge: config.sessionTtlSeconds * 1000,
  };

  router.use(noStore);
  router.post(
    "/login",
    requireOrigin(adminOrigins),
    (request, response, next) => {
      const clientLimit = loginLimiter.consume(clientKey(request));
      const globalLimit = globalLoginLimiter.consume("admin-account");
      const limit = !clientLimit.allowed ? clientLimit : globalLimit;
      if (!limit.allowed) {
        response.setHeader("Retry-After", String(limit.retryAfterSeconds));
        response.status(429).json({
          error: {
            code: "rate_limited",
            message: "Too many sign-in attempts",
          },
        });
        return;
      }
      next();
    },
    express.json({ limit: "8kb", inflate: false }),
    (request, response) => {
      const { password } = parse(credentialsSchema, request.body);
      if (!sessions.verifyPassword(password)) {
        response.status(401).json({
          error: {
            code: "invalid_credentials",
            message: "Invalid credentials",
          },
        });
        return;
      }
      sessions.destroy(
        request.cookies?.[adminCookieName] as string | undefined,
      );
      const session = sessions.create();
      response.cookie(adminCookieName, session.sessionToken, cookieOptions);
      response.json({
        csrfToken: session.csrfToken,
        expiresAt: session.expiresAt,
      });
    },
  );

  const verifyAccess =
    config.accessSignIn && createAccessVerifier(config.accessSignIn);
  const accessOwner = async (request: Request) =>
    verifyAccess ? verifyAccess(request.get("cf-access-jwt-assertion")) : false;

  // The page asks for its session first. An owner whom Access has already
  // signed in gets one here; everything after it works as with a password.
  router.get("/session", async (request, response, next) => {
    if (
      sessions.authenticate(
        request.cookies?.[adminCookieName] as string | undefined,
      ) ||
      !(await accessOwner(request))
    ) {
      next();
      return;
    }
    const session = sessions.create();
    response.cookie(adminCookieName, session.sessionToken, cookieOptions);
    response.json({
      csrfToken: session.csrfToken,
      expiresAt: session.expiresAt,
    });
  });

  // Without ending the Access session too, the next page load signs back in.
  // Ending one needs no proof, so this works while the keys cannot be fetched.
  const answerSignedOut = (request: Request, response: Response) => {
    if (verifyAccess && request.get("cf-access-jwt-assertion"))
      response.json({ signOutUrl: "/cdn-cgi/access/logout" });
    else response.status(204).end();
  };

  router.use((request: Request, response: Response, next: NextFunction) => {
    const session = sessions.authenticate(
      request.cookies?.[adminCookieName] as string | undefined,
    );
    if (!session) {
      response.status(401).json({
        error: {
          code: "authentication_required",
          message: "Authentication required",
        },
      });
      return;
    }
    response.locals.adminSession = session;
    next();
  });

  router.get("/session", (_request, response) => {
    const session = response.locals.adminSession as AdminSession;
    response.json({
      csrfToken: sessions.rotateCsrf(session),
      expiresAt: session.expiresAt,
    });
  });

  router.get("/mcp-configuration", (_request, response) => {
    // Apps that sign in themselves need the other hostname, not this one.
    const agents = config.accessSignIn?.agents;
    response.json({
      tokens: sessions.listTokens(),
      signInUrl: agents && new URL("/mcp", agents.origin).href,
    });
  });

  router.use((request, response, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      next();
      return;
    }
    if (!adminOrigins.includes(request.get("origin") ?? "")) {
      response.status(403).json({
        error: {
          code: "invalid_origin",
          message: "Request origin is not allowed",
        },
      });
      return;
    }
    const session = response.locals.adminSession as AdminSession;
    if (!sessions.validateCsrf(session, request.get("x-csrf-token"))) {
      response.status(403).json({
        error: { code: "invalid_csrf", message: "CSRF validation failed" },
      });
      return;
    }
    next();
  });

  router.use(express.json({ limit: "64kb", strict: true }));
  router.post("/tokens", (request, response) => {
    const { name, feedback, write, commentAccess } = parse(
      z
        .object({
          name: z.string().trim().min(1).max(64),
          feedback: z.boolean().optional(),
          write: z.boolean().optional(),
          commentAccess: z.enum(tokenAccessLevels).optional(),
        })
        .strict(),
      request.body,
    );
    const reading = feedback ? "read" : "none";
    const writing = feedback ? "manage" : "write";
    response
      .status(201)
      .json(
        sessions.issueToken(name, commentAccess ?? (write ? writing : reading)),
      );
  });
  router.delete("/tokens/:id", (request, response) => {
    sessions.revokeToken(request.params.id);
    response.status(204).end();
  });
  router.get("/decisions", (_request, response) => {
    response.json({ decisions: comments.decisions() });
  });
  router.post("/password", (request, response) => {
    const input = parse(
      z
        .object({
          current: z.string().min(1).max(1024),
          password: z
            .string()
            .min(12)
            .max(1024)
            .refine((v) => !!v.trim() && !placeholder(v)),
        })
        .strict(),
      request.body,
    );
    if (!loginLimiter.consume(clientKey(request)).allowed) {
      response.status(429).json({ error: { message: "Try again later" } });
      return;
    }
    if (!sessions.verifyPassword(input.current)) {
      response
        .status(403)
        .json({ error: { message: "Incorrect current password" } });
      return;
    }
    sessions.changePassword(input.password);
    response.clearCookie(adminCookieName, cookieOptions);
    answerSignedOut(request, response);
  });

  router.post("/logout", (request, response) => {
    sessions.destroy(request.cookies?.[adminCookieName] as string | undefined);
    response.clearCookie(adminCookieName, cookieOptions);
    answerSignedOut(request, response);
  });

  /** The list says which artifacts have a summary, so it can link to it. */
  function listed(options: Parameters<typeof artifacts.listArtifacts>[0]) {
    const summarized = summaries.summarized();
    return artifacts.listArtifacts(options).map((artifact) => ({
      ...ownerArtifact(artifact),
      summarized: summarized.has(artifact.id),
    }));
  }
  router.get("/artifacts", (request, response) => {
    const search =
      typeof request.query.search === "string"
        ? request.query.search
        : undefined;
    const folder =
      typeof request.query.folder === "string"
        ? request.query.folder
        : undefined;
    response.json({
      storage: {
        used: artifacts.usedStorageBytes(),
        limit: config.storageLimitBytes,
      },
      artifacts: listed({ search, folder }),
    });
  });

  router.post(
    "/artifacts",
    upload.single("file"),
    async (request, response) => {
      if (!request.file)
        throw new ArtifactError(
          "file_required",
          "One artifact file is required",
        );
      const artifact = await artifacts.createArtifact({
        title: String(request.body.title ?? ""),
        slug: String(request.body.slug ?? ""),
        folderId: request.body.folderId ? String(request.body.folderId) : null,
        file: {
          originalName: request.file.originalname,
          declaredMediaType: request.file.mimetype,
          contents: request.file.buffer,
        },
      });
      response.status(201).json({ artifact: ownerArtifact(artifact) });
    },
  );

  router.get("/artifacts/:id", (request, response) => {
    const artifact = artifacts.getArtifact(routeParameter(request.params.id));
    if (!artifact)
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    response.json({
      artifact: ownerArtifact(artifact),
      share: sharing.getShareDetails(artifact.id),
      comments: comments.listWithReplies(artifact.id),
    });
  });

  // What the installed app keeps to work without a connection. Saved documents
  // are checked again after a restart, which may have brought a newer viewer.
  const started = randomUUID();
  router.get("/offline", (_request, response) => {
    response.json({
      frameUrl: offlineFrameUrl(config),
      started,
      storage: {
        used: artifacts.usedStorageBytes(),
        limit: config.storageLimitBytes,
      },
      folders: artifacts.listFolders(),
      artifacts: listed({}).map((artifact) => ({
        artifact,
        summary: summaries.get(artifact),
        comments: comments.listWithReplies(artifact.id),
        threads: comments.threads(artifact.id),
        reading: places.get(artifact.id),
      })),
    });
  });
  // JSON, so that this origin never renders the page itself.
  router.get("/artifacts/:id/document", async (request, response) => {
    const artifact = artifacts.getArtifact(request.params.id);
    if (!artifact)
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    const contents = await artifacts.readArtifactFile(artifact);
    const html =
      (await artifactPage(
        artifact,
        contents,
        request.query.theme,
        linkedLibrary(config),
      )) ??
      `<!doctype html><img alt="" style="max-width:100%" src="data:${artifact.mediaType};base64,${contents.toString("base64")}">`;
    const hash = createHash("sha256").update(html).digest("hex");
    response.json(request.query.have === hash ? { hash } : { hash, html });
  });

  // Sent by the installed app for what was read without a connection.
  router.put("/artifacts/:id/reading-place", (request, response) => {
    const reading = parse(readingSchema, request.body);
    if (!artifacts.getArtifact(request.params.id))
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    places.save(request.params.id, reading);
    response.status(204).end();
  });

  router.post("/artifacts/:id/read", (req, res) => {
    const { ids } = parse(
      z.object({ ids: z.array(z.string().uuid()) }),
      req.body,
    );
    comments.markRead(req.params.id, ids);
    res.status(204).end();
  });
  router.get("/artifacts/:id/revisions", (req, res) =>
    res.json(artifacts.listArtifactRevisions(req.params.id)),
  );
  router.get("/artifacts/:id/revisions/:revision", async (req, res) => {
    const { artifact, contents } = await artifacts.readArtifactRevision(
      req.params.id,
      parse(z.coerce.number().int().positive(), req.params.revision),
    );
    if (req.query.preview === "1") {
      if (isDocument(artifact.fileType))
        throw new ArtifactError(
          "download_only",
          "Download this revision to view",
        );
      const html =
        artifact.fileType === "markdown"
          ? renderMarkdown(contents.toString(), req.query.theme)
          : artifact.fileType === "html"
            ? contents.toString()
            : `<img style="max-width:100%" src="data:${artifact.mediaType};base64,${contents.toString("base64")}">`;
      return res.json({ html });
    }
    res
      .set("Content-Security-Policy", "default-src 'none'; sandbox")
      .attachment(artifact.originalName)
      .type("application/octet-stream")
      .send(contents);
  });
  router.post(
    "/artifacts/:id/revisions/:revision/restore",
    async (req, res) => {
      const { artifact, contents } = await artifacts.readArtifactRevision(
        req.params.id,
        parse(z.coerce.number().int().positive(), req.params.revision),
      );
      await artifacts.replaceArtifact(req.params.id, {
        originalName: artifact.originalName,
        contents,
      });
      res.status(204).end();
    },
  );
  router.patch("/artifacts/:id", (request, response) => {
    const input = parse(artifactUpdateSchema, request.body);
    response.json({
      artifact: ownerArtifact(
        artifacts.updateArtifact(routeParameter(request.params.id), input),
      ),
    });
  });

  router.post(
    "/artifacts/:id/replace",
    upload.single("file"),
    async (request, response) => {
      if (!request.file)
        throw new ArtifactError(
          "file_required",
          "One artifact file is required",
        );
      const artifact = await artifacts.replaceArtifact(
        routeParameter(request.params.id),
        {
          originalName: request.file.originalname,
          declaredMediaType: request.file.mimetype,
          contents: request.file.buffer,
        },
      );
      response.json({ artifact: ownerArtifact(artifact) });
    },
  );

  router.delete("/artifacts/:id", async (request, response) => {
    await artifacts.deleteArtifact(routeParameter(request.params.id));
    response.status(204).end();
  });

  router.post("/artifacts/:id/preview-grant", (request, response) => {
    const session = response.locals.adminSession as AdminSession;
    response
      .status(201)
      .json(
        sharing.createPreviewGrant(
          routeParameter(request.params.id),
          session.tokenHash,
        ),
      );
  });

  router.post("/artifacts/:id/share", (request, response) => {
    const { commentsEnabled, expiresAt } = parse(shareSchema, request.body);
    response.status(201).json({
      share: sharing.enableShare(
        routeParameter(request.params.id),
        commentsEnabled ?? false,
        expiresAt,
      ),
    });
  });

  router.patch("/artifacts/:id/share", (request, response) => {
    const { commentsEnabled, expiresAt } = parse(shareSchema, request.body);
    response.json({
      share: sharing.enableShare(
        routeParameter(request.params.id),
        commentsEnabled ?? false,
        expiresAt,
      ),
    });
  });

  router.delete("/artifacts/:id/share", (request, response) => {
    sharing.revokeShare(routeParameter(request.params.id));
    response.status(204).end();
  });

  router.post("/artifacts/:id/comments", async (request, response) => {
    const { body, id, threadId, annotation, version } = parse(
      commentSchema,
      request.body,
    );
    const artifactId = routeParameter(request.params.id);
    if (threadId) {
      comments.reply(artifactId, threadId, { type: "owner" }, body, false, id);
      response.status(204).end();
      return;
    }
    const comment = comments.add(
      artifactId,
      "owner",
      "Owner",
      body,
      annotation,
      { id, version },
    );
    if (comment.annotation?.detached)
      await artifacts.moveLateComments(artifacts.getArtifact(artifactId)!);
    response.status(201).json({ comment });
  });

  router.delete("/comments/:id", (request, response) => {
    comments.delete(routeParameter(request.params.id));
    response.status(204).end();
  });

  router.get("/folders", (_request, response) => {
    response.json({ folders: artifacts.listFolders() });
  });

  router.post("/folders", (request, response) => {
    const { name, parentId } = parse(folderSchema, request.body);
    response
      .status(201)
      .json({ folder: artifacts.createFolder(name, parentId) });
  });

  router.patch("/folders/:id", (request, response) => {
    const { name, parentId } = parse(folderSchema.partial(), request.body);
    response.json({
      folder: artifacts.renameFolder(
        routeParameter(request.params.id),
        name,
        parentId,
      ),
    });
  });

  router.delete("/folders/:id", (request, response) => {
    artifacts.deleteFolder(routeParameter(request.params.id));
    response.status(204).end();
  });

  return router;
}
