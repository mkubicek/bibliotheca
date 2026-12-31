import express from "express";
import type { AppConfig } from "./config.js";
import type { ArtifactRepository } from "./artifacts.js";
import type { SqliteDatabase } from "./database.js";
import type { Summaries } from "./summaries.js";
import type { ThreadedComments } from "./threads.js";
import { createAccessVerifier } from "./access.js";
import { originHost } from "./config.js";
import { createMcpRouter } from "./mcp.js";
import { accessCaller, ExecutorUploadService } from "./uploads.js";

/** Uploads are remembered per caller. Token callers are 64-hex digests. */

interface Dependencies {
  config: AppConfig;
  database: SqliteDatabase;
  artifacts: ArtifactRepository;
  comments: ThreadedComments;
  summaries: Summaries;
}

/**
 * MCP for clients that can only sign in with OAuth, on a hostname of its own
 * where Cloudflare Access runs the OAuth flow (Managed OAuth). It serves MCP and
 * executor uploads, nothing else, and every request must carry an assertion
 * Access signed for the owner. Returns undefined unless configured.
 */
export function createAgentSignIn({
  config,
  database,
  artifacts,
  comments,
  summaries,
}: Dependencies) {
  const signIn = config.accessSignIn;
  if (!signIn?.agents) return undefined;
  const { origin, audience, readFeedback, writeComments } = signIn.agents;
  const verify = createAccessVerifier({ ...signIn, audience });
  // Upload links have to point back here, where this caller can sign in.
  const uploads = new ExecutorUploadService(
    database,
    config,
    artifacts,
    "",
    origin,
  );
  const allowedOrigins = [origin.origin, config.adminOrigin.origin];

  const app = express();
  app.disable("x-powered-by");
  app.use(async (request, response, next) => {
    // A browser names the site it acts for. Access cannot tell an OAuth client
    // from a page that rides on the owner's Access cookie, so refuse other sites.
    const from = request.get("origin");
    if (from && !allowedOrigins.includes(from)) {
      // A new client that names itself would otherwise fail without a trace.
      console.warn("Agent sign-in refused the Origin:", from.slice(0, 200));
      response.status(403).json({ error: "invalid_origin" });
      return;
    }
    if (!(await verify(request.get("cf-access-jwt-assertion")))) {
      response.status(401).json({ error: "invalid_token" });
      return;
    }
    next();
  });
  app.put("/uploads/:uploadId", (request, response, next) =>
    uploads.forCaller(accessCaller).putHandler()(request, response, next),
  );
  const mcp = createMcpRouter({
    config,
    artifacts,
    uploads,
    comments,
    summaries,
    // The gate above has already decided who is calling.
    sessions: {
      authenticateBearer: () => accessCaller,
      canReadFeedback: () => readFeedback,
      commenter: () => (writeComments ? "Agent (OAuth)" : undefined),
    },
  });
  app.use("/mcp", mcp);
  // People paste the bare hostname into their client, so answer there too.
  app.all("/", mcp);
  app.use((_request, response) => {
    response
      .status(404)
      .json({ error: { code: "not_found", message: "Not found" } });
  });
  return { host: originHost(origin), app };
}
