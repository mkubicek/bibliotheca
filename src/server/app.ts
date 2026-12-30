import express from "express";
import cookieParser from "cookie-parser";
import { isSea, getAssetKeys, getAsset } from "node:sea";
import fs from "node:fs";
import path from "node:path";
import type { Server } from "node:http";
import type { AppConfig } from "./config.js";
import { originHost } from "./config.js";
import { openDatabase } from "./database.js";
import { ArtifactRepository } from "./artifacts.js";
import { AgentSessions } from "./agent-permissions.js";
import { SharingService } from "./sharing.js";
import { ThreadedComments } from "./threads.js";
import { ReadingPlaces } from "./reading-places.js";
import { readSections } from "./passages.js";
import { Summaries } from "./summaries.js";
import { adminCsp, commonHeaders, errorHandler } from "./http.js";
import { createAdminApi } from "./admin-routes.js";
import { createContentApp } from "./content-routes.js";
import { createMcpRouter } from "./mcp.js";
import { createAgentSignIn } from "./agent-sign-in.js";
import { followRevision } from "./anchoring.js";
import { ExecutorUploadService } from "./uploads.js";

export async function createApplication(config: AppConfig) {
  const database = openDatabase(config.dataDirectory);
  const artifacts = new ArtifactRepository(database, config);
  await artifacts.initialize();
  const summaries = new Summaries(database);
  artifacts.onRevision = async (current, contents, previous) => {
    await followRevision(database, artifacts, current, contents, previous);
    await summaries.relabel(current.artifact, () =>
      readSections(current.artifact, async () => contents),
    );
  };
  const sessions = new AgentSessions(database, config);
  const sharing = new SharingService(database, config, artifacts);
  const comments = new ThreadedComments(database, artifacts);
  const places = new ReadingPlaces(database);
  const uploads = new ExecutorUploadService(database, config, artifacts);
  await uploads.initialize();

  const main = express();
  main.disable("x-powered-by");
  if (config.trustProxy)
    main.set("trust proxy", "loopback, linklocal, uniquelocal");
  main.use(commonHeaders);
  main.use(cookieParser());

  const admin = express();
  admin.disable("x-powered-by");
  admin.use(adminCsp(config));
  admin.get("/healthz", (_request, response) =>
    response.json({ status: "ok" }),
  );
  admin.put("/uploads/:uploadId", (req, res, next) => {
    const header = req.get("authorization");
    const caller =
      sessions.authenticateBearer(header) ??
      uploads.secretCaller(String(req.params.uploadId), header);
    if (!caller) {
      // Say why, so that a sandbox using curl does not fail silently.
      if (header?.startsWith("Bearer bibup_"))
        res.status(401).json({
          error: {
            code: "invalid_upload_credential",
            message:
              "This secret does not open this upload. uploadSecretSha256 must be the SHA-256 of the secret's text without a newline.",
          },
        });
      else res.status(401).end();
      return;
    }
    return uploads.forCaller(caller).putHandler()(req, res, next);
  });
  admin.use(
    "/api",
    createAdminApi({
      config,
      artifacts,
      sessions,
      sharing,
      comments,
      places,
      summaries,
    }),
  );
  admin.use(
    "/mcp",
    createMcpRouter({
      config,
      artifacts,
      uploads,
      sessions,
      comments,
      summaries,
    }),
  );

  const clientDirectory = path.resolve("dist/client");
  if (isSea()) {
    const assets = new Set(getAssetKeys());
    admin.get(/.*/, (req, res, next) => {
      const key = req.path.slice(1) || "index.html";
      if (!assets.has(key)) {
        next();
        return;
      }
      res.type(path.extname(key)).send(Buffer.from(getAsset(key)));
    });
  } else if (fs.existsSync(clientDirectory)) {
    admin.use(
      express.static(clientDirectory, {
        index: false,
        maxAge: "1h",
        immutable: false,
      }),
    );
    admin.use((request, response, next) => {
      if (
        request.method !== "GET" ||
        request.path.startsWith("/api/") ||
        request.path.startsWith("/a/") ||
        request.path === "/share-shell.js" ||
        request.path === "/mcp"
      ) {
        next();
        return;
      }
      response.sendFile("index.html", { root: clientDirectory });
    });
  }
  admin.use((_request, response) =>
    response
      .status(404)
      .json({ error: { code: "not_found", message: "Not found" } }),
  );

  const content = createContentApp({
    config,
    artifacts,
    sharing,
    comments,
    places,
    summaries,
  });
  const agents = createAgentSignIn({
    config,
    database,
    artifacts,
    comments,
    summaries,
  });

  const adminHost = originHost(config.adminOrigin);
  const contentHost = originHost(config.contentOrigin);
  main.use((request, response, next) => {
    const host = request.headers.host?.toLowerCase();
    const forwardedHost = request.get("x-forwarded-host")?.toLowerCase();
    if (forwardedHost && forwardedHost !== host) {
      response
        .status(421)
        .json({ error: { code: "unknown_host", message: "Unknown host" } });
      return;
    }
    if (
      host === contentHost &&
      (adminHost !== contentHost ||
        request.path.startsWith("/a/") ||
        request.path === "/share-shell.js")
    ) {
      content(request, response, next);
      return;
    }
    if (host === adminHost) {
      admin(request, response, next);
      return;
    }
    if (agents && host === agents.host) {
      agents.app(request, response, next);
      return;
    }

    response
      .status(421)
      .json({ error: { code: "unknown_host", message: "Unknown host" } });
  });
  main.use(errorHandler);

  const cleanupTimer = setInterval(
    () => {
      sessions.deleteExpired();
      sharing.deleteExpired();
      uploads.deleteExpired();
    },
    60 * 60 * 1000,
  );
  cleanupTimer.unref();

  let server: Server | undefined;
  return {
    app: main,
    database,
    artifacts,
    sessions,
    sharing,
    comments,
    places,
    summaries,
    uploads,
    setServer(value: Server) {
      server = value;
    },
    async close() {
      clearInterval(cleanupTimer);
      if (server?.listening)
        await new Promise<void>((resolve, reject) =>
          server!.close((error) => (error ? reject(error) : resolve())),
        );
      database.close();
    },
  };
}
