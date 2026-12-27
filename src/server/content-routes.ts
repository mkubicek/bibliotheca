import { isDocument } from "./documents/formats.js";
import { viewers } from "./documents/index.js";
import { isSea, getAsset } from "node:sea";
import express, { type Request, type Response } from "express";
import { renderMarkdown } from "./markdown.js";
import { z } from "zod";
import type { AppConfig } from "./config.js";
import {
  ArtifactError,
  type ArtifactRecord,
  type ArtifactRepository,
} from "./artifacts.js";
import { FixedWindowRateLimiter } from "./auth.js";
import {
  CommentRepository,
  type ContentAuthorization,
  SharingService,
} from "./sharing.js";
import {
  acceptedOrigins,
  noStore,
  requireOrigin,
  serializeArtifact,
} from "./http.js";
import { shareShellHtml, shareShellScript } from "./share-shell.js";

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
const ownerAnnotationSchema = z
  .object({
    grant: z.string().min(20).max(200),
    body: z.string().min(1).max(5000),
    annotation: z
      .object({
        quote: z.string().min(1).max(2000),
        prefix: z.string().max(200),
        suffix: z.string().max(200),
      })
      .strict(),
  })
  .strict();

function parsed<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new ArtifactError("invalid_request", "Request body is invalid");
  return result.data;
}

const annotationBridge = `<script>(()=>{"use strict";const selectionType="bibliotheca:selection",annotationsType="bibliotheca:annotations";const style=document.createElement("style");style.textContent="mark[data-artifact-annotation]{background:#d4d4d4;color:inherit;border-radius:2px;padding:0 1px;box-shadow:0 0 0 1px rgba(0,0,0,.14)}";document.head.append(style);function capture(){const selection=getSelection();if(!selection||selection.rangeCount!==1||selection.isCollapsed)return;const range=selection.getRangeAt(0);if(!document.body.contains(range.commonAncestorContainer))return;const raw=selection.toString(),quote=raw.trim();if(!quote||quote.length>2000)return;const offset=raw.indexOf(quote);const before=document.createRange();before.selectNodeContents(document.body);before.setEnd(range.startContainer,range.startOffset);const after=document.createRange();after.selectNodeContents(document.body);after.setStart(range.endContainer,range.endOffset);parent.postMessage({type:selectionType,quote,prefix:(before.toString()+raw.slice(0,offset)).slice(-120),suffix:(raw.slice(offset+quote.length)+after.toString()).slice(0,120)},"*")}function clear(){for(const mark of document.querySelectorAll("mark[data-artifact-annotation]")){mark.replaceWith(...mark.childNodes)}document.body.normalize()}function nodes(){const result=[],walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT,{acceptNode(node){const parent=node.parentElement;return !parent||parent.closest("script,style,noscript")?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT}});let node;while((node=walker.nextNode()))result.push(node);return result}function locate(text,annotation){let first=-1,from=0;while(true){const index=text.indexOf(annotation.quote,from);if(index<0)return first;first=first<0?index:first;const prefix=text.slice(Math.max(0,index-annotation.prefix.length),index);const suffix=text.slice(index+annotation.quote.length,index+annotation.quote.length+annotation.suffix.length);if(prefix.endsWith(annotation.prefix)&&suffix.startsWith(annotation.suffix))return index;from=index+1}}function highlight(annotation){const textNodes=nodes();let text="",positions=[];for(const node of textNodes){const start=text.length;text+=node.data;positions.push({node,start,end:text.length})}const start=locate(text,annotation);if(start<0)return;const end=start+annotation.quote.length;for(let index=positions.length-1;index>=0;index--){const item=positions[index];if(item.end<=start||item.start>=end)continue;let node=item.node;const localStart=Math.max(start,item.start)-item.start,localEnd=Math.min(end,item.end)-item.start;if(localEnd<node.data.length)node.splitText(localEnd);if(localStart>0)node=node.splitText(localStart);const mark=document.createElement("mark");mark.dataset.artifactAnnotation=annotation.id;node.replaceWith(mark);mark.append(node)}}addEventListener("message",event=>{if(event.source!==parent||event.data?.type!==annotationsType||!Array.isArray(event.data.annotations))return;clear();for(const annotation of event.data.annotations.slice(0,200)){if(annotation&&typeof annotation.id==="string"&&typeof annotation.quote==="string"&&typeof annotation.prefix==="string"&&typeof annotation.suffix==="string")highlight(annotation)}});document.addEventListener("mouseup",()=>setTimeout(capture,0));document.addEventListener("keyup",event=>{if(event.key==="Shift"||event.key.startsWith("Arrow"))setTimeout(capture,0)})})()</script>`;

function injectAnnotationBridge(source: string): string {
  const doctype = source.match(/^\s*<!doctype[^>]*>/i);
  if (!doctype) return `${annotationBridge}${source}`;
  const insertionPoint = doctype[0].length;
  return `${source.slice(0, insertionPoint)}${annotationBridge}${source.slice(insertionPoint)}`;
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
  comments: CommentRepository;
}

export function createContentApp(
  dependencies: ContentRouterDependencies,
): express.Application {
  const { config, artifacts, sharing, comments } = dependencies;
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
        comments: comments.list(result.artifact.id),
        canComment: false,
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
    response.json({
      artifact: serializeArtifact(authorization.artifact),
      comments: comments.list(authorization.artifact.id),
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
    theme?: unknown,
  ): Promise<void> {
    const contents = await artifacts.readArtifactFile(artifact);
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
    if (isDocument(artifact.fileType)) {
      const viewer = viewers[artifact.fileType];
      response.setHeader(
        "Content-Security-Policy",
        rawCsp(config, true, viewer.scripted),
      );
      const html = await viewer.preview(contents);
      response
        .type("html")
        .send(viewer.scripted ? html : injectAnnotationBridge(html));
      return;
    }
    response.setHeader(
      "Content-Security-Policy",
      rawCsp(
        config,
        artifact.fileType === "html" || artifact.fileType === "markdown",
      ),
    );
    if (artifact.fileType === "html") {
      response
        .type("html")
        .send(injectAnnotationBridge(contents.toString("utf8")));
      return;
    }
    if (artifact.fileType === "markdown") {
      response
        .type("html")
        .send(
          injectAnnotationBridge(
            renderMarkdown(contents.toString("utf8"), theme),
          ),
        );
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
    await sendArtifact(authorization.artifact, response, false);
  });

  app.get("/a/:slug/download", async (request, response) => {
    const authorization = authorize(request, response);
    if (!authorization) return;
    response.vary("Cookie");
    await sendArtifact(authorization.artifact, response, true);
  });

  app.post(
    "/a/:slug/preview-content",
    (request, response, next) => {
      if (request.get("sec-fetch-dest") !== "iframe") {
        response.status(400).json({
          error: {
            code: "invalid_preview_target",
            message: "Interactive previews must run in a sandboxed frame",
          },
        });
        return;
      }
      const origin = request.get("origin");
      // A form navigation into an iframe already marked sandbox="allow-scripts"
      // is assigned the opaque Origin "null" by browsers. The one-time render
      // grant remains mandatory and is never exposed to the artifact document.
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
      const { grant } = parsed(previewRenderSchema, request.body);
      const artifact = sharing.consumePreviewRenderGrant(
        routeParameter(request.params.slug),
        grant,
        "content",
      );
      await sendArtifact(artifact, response, false, request.query.theme);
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
      await sendArtifact(artifact, response, true);
    },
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
