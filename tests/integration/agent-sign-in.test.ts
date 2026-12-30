import { it, expect, vi, afterEach, beforeAll, onTestFinished } from "vitest";
import request from "supertest";
import http from "node:http";
import { createHash } from "node:crypto";
import { generateKeyPair, exportJWK, SignJWT, type CryptoKey } from "jose";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { setupApplication, adminHost, adminOrigin } from "./fixtures.js";

const teamDomain = "https://team.cloudflareaccess.com";
const agentHost = "agents.localhost:3000";
const agentOrigin = `http://${agentHost}`;
const header = "Cf-Access-Jwt-Assertion";

let teamKey: CryptoKey;
let otherKey: CryptoKey;
let published: object;

beforeAll(async () => {
  const team = await generateKeyPair("RS256");
  teamKey = team.privateKey;
  otherKey = (await generateKeyPair("RS256")).privateKey;
  published = {
    keys: [{ ...(await exportJWK(team.publicKey)), kid: "k1", alg: "RS256" }],
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function assertion(
  claims: Record<string, unknown> = {},
  { key = teamKey, expires = "5m" } = {},
) {
  return new SignJWT({ email: "owner@example.com", ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(teamDomain)
    .setAudience((claims.aud as string) ?? "agent-audience")
    .setExpirationTime(expires)
    .sign(key);
}

async function library({
  readFeedback = false,
  writeComments = false,
  agents = true,
} = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(published)),
  );
  return setupApplication({
    accessSignIn: {
      teamDomain: new URL(teamDomain),
      audience: "library-audience",
      ownerEmail: "owner@example.com",
      agents: agents
        ? {
            origin: new URL(agentOrigin),
            audience: "agent-audience",
            readFeedback,
            writeComments,
          }
        : undefined,
    },
  });
}

/** The standard SDK client, on a real socket, as Access would forward it. */
async function connect(
  application: Awaited<ReturnType<typeof library>>["application"],
  endpoint = "/mcp",
) {
  const server = application.app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as { port: number };
  const signed = await assertion();
  // fetch() is stubbed for the key download and cannot set Host.
  const forward: typeof fetch = async (url, init) => {
    const { pathname } = new URL(String(url));
    return new Promise((resolve, reject) => {
      const headers = Object.fromEntries(new Headers(init?.headers));
      const outgoing = http.request(
        {
          port,
          path: pathname,
          method: init?.method ?? "GET",
          headers: { ...headers, host: agentHost, [header]: signed },
        },
        (incoming) => {
          const chunks: Buffer[] = [];
          incoming.on("data", (chunk) => chunks.push(chunk));
          incoming.on("end", () => {
            const body = Buffer.concat(chunks);
            resolve(
              new Response(body.length ? body : null, {
                status: incoming.statusCode,
                headers: incoming.headers as Record<string, string>,
              }),
            );
          });
        },
      );
      outgoing.on("error", reject);
      outgoing.end(init?.body as string | undefined);
    });
  };
  const client = new Client({ name: "oauth-client", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(endpoint, agentOrigin), {
      fetch: forward,
    }),
  );
  onTestFinished(async () => {
    await client.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return { client, forward };
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
) {
  const result = await client.callTool({ name, arguments: args });
  const [block] = result.content as Array<{ text: string }>;
  return JSON.parse(block.text);
}

const initialize = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "t", version: "1" },
  },
};

async function mcp(
  app: Parameters<typeof request>[0],
  headers: Record<string, string>,
  host = agentHost,
) {
  return request(app)
    .post("/mcp")
    .set("Host", host)
    .set("Accept", "application/json, text/event-stream")
    .set(headers)
    .send(initialize);
}

it("serves MCP to a client that Access signed in", async () => {
  const { application, admin } = await library();
  const { client } = await connect(application);
  const artifact = await call(client, "publish", {
    title: "From an OAuth client",
    slug: "from-oauth",
    filename: "note.md",
    contentBase64: Buffer.from("# Note").toString("base64"),
  });
  expect(artifact.private).toBe(true);
  expect(artifact.adminUrl).toBe(`${adminOrigin}/?view=${artifact.id}`);
  const listed = await admin
    .get("/api/artifacts")
    .set("Host", adminHost)
    .expect(200);
  expect(listed.body.artifacts).toHaveLength(1);
});

it("serves MCP to a client that was given the bare hostname", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { application } = await library();
  const { client } = await connect(application, "/");
  const { tools } = await client.listTools();
  expect(tools.map((tool) => tool.name)).toContain("publish");

  const root = () =>
    request(application.app)
      .post("/")
      .set("Host", agentHost)
      .set("Accept", "application/json, text/event-stream");
  await root().send(initialize).expect(401);
  await root()
    .set(header, await assertion())
    .set("Origin", "https://evil.example.com")
    .send(initialize)
    .expect(403);
  expect(console.warn).toHaveBeenCalledWith(
    "Agent sign-in refused the Origin:",
    "https://evil.example.com",
  );
  await request(application.app)
    .get("/")
    .set("Host", agentHost)
    .set(header, await assertion())
    .expect(405);
});

it.each([
  [true, `${agentOrigin}/mcp`],
  [false, undefined],
])(
  "tells the owner where apps that sign in connect (%s)",
  async (agents, expected) => {
    const { admin } = await library({ agents });
    const { body } = await admin
      .get("/api/mcp-configuration")
      .set("Host", adminHost)
      .expect(200);
    expect(body.signInUrl).toBe(expected);
  },
);

it("gives upload links on the agent hostname and accepts the upload there", async () => {
  const { application } = await library();
  const { client } = await connect(application);
  const bytes = Buffer.from("# Uploaded");
  const prepared = await call(client, "prepare_upload", {
    title: "Uploaded",
    slug: "uploaded",
    filename: "uploaded.md",
    sizeBytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    idempotencyKey: "one",
  });
  const url = new URL(prepared.uploadUrl);
  expect(url.origin).toBe(agentOrigin);

  const put = () =>
    request(application.app)
      .put(url.pathname)
      .set("Host", agentHost)
      .set("Content-Type", "application/octet-stream");
  await put().send(bytes).expect(401);
  await put()
    .set(header, await assertion())
    .set("Origin", "https://evil.example.com")
    .send(bytes)
    .expect(403);
  const done = await put()
    .set(header, await assertion())
    .send(bytes);
  expect(done.status).toBeLessThan(300);
  const status = await call(client, "get_upload_status", {
    uploadId: prepared.uploadId,
  });
  expect(status.status).toBe("committed");
  expect(status.privateUrl).toBe(`${adminOrigin}/?view=${status.artifactId}`);
});

it("sends a sandbox's upload to the library hostname", async () => {
  const { application } = await library();
  const { client } = await connect(application);
  const bytes = Buffer.from("# From a sandbox");
  const secret = "c3".repeat(32);
  const sha = (data: string | Buffer) =>
    createHash("sha256").update(data).digest("hex");
  const prepared = await call(client, "prepare_upload", {
    title: "Sandbox",
    slug: "sandbox",
    filename: "sandbox.md",
    sizeBytes: bytes.length,
    sha256: sha(bytes),
    idempotencyKey: "one",
    uploadSecretSha256: sha(secret),
  });
  const url = new URL(prepared.uploadUrl);
  expect(url.origin).toBe(adminOrigin);
  await request(application.app)
    .put(url.pathname)
    .set("Host", adminHost)
    .set("Authorization", "Bearer bibup_" + secret)
    .set("Content-Type", "application/octet-stream")
    .send(bytes)
    .expect(201);
  const status = await call(client, "get_upload_status", {
    uploadId: prepared.uploadId,
  });
  expect(status.status).toBe("committed");
});

it.each([
  ["nothing", async () => undefined],
  ["another person", () => assertion({ email: "someone@example.com" })],
  [
    "the browser application's assertion",
    () => assertion({ aud: "library-audience" }),
  ],
  ["an expired assertion", () => assertion({}, { expires: "-1m" })],
  ["a signature from another key", () => assertion({}, { key: otherKey })],
])("refuses %s on the agent hostname", async (_name, value) => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { application } = await library();
  const signed = await value();
  const response = await mcp(
    application.app,
    signed ? { [header]: signed } : {},
  );
  expect(response.status).toBe(401);
});

it("does not take an access token on the agent hostname", async () => {
  const { application } = await library();
  const response = await mcp(application.app, {
    Authorization: "Bearer valid-mcp-token",
  });
  expect(response.status).toBe(401);
});

it("does not take an Access assertion on the library hostname's MCP", async () => {
  const { application } = await library();
  const response = await mcp(
    application.app,
    { [header]: await assertion() },
    adminHost,
  );
  expect(response.status).toBe(401);
});

it("refuses a browser request made for another site", async () => {
  const { application } = await library();
  const response = await mcp(application.app, {
    [header]: await assertion(),
    Origin: "http://content.localhost:3000",
  });
  expect(response.status).toBe(403);
});

it("serves nothing but MCP and uploads, and no session for the library", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { application } = await library();
  const signed = await assertion();
  for (const path of ["/api/session", "/api/artifacts", "/a/x"]) {
    const response = await request(application.app)
      .get(path)
      .set("Host", agentHost)
      .set(header, signed);
    expect(response.status, path).toBe(404);
  }
  await request(application.app)
    .get("/api/session")
    .set("Host", adminHost)
    .set(header, signed)
    .expect(401);
});

it.each([false, true])(
  "offers guest comments only if allowed (%s)",
  async (readFeedback) => {
    const { application } = await library({ readFeedback });
    const { client } = await connect(application);
    const { tools } = await client.listTools();
    expect(tools.some((tool) => tool.name === "read_feedback")).toBe(
      readFeedback,
    );
  },
);

it("leaves the agent hostname unknown when not configured", async () => {
  const { application } = await library({ agents: false });
  const response = await mcp(application.app, {
    [header]: await assertion(),
  });
  expect(response.status).toBe(421);
});

it("lets an OAuth client write comments only when the operator allows it", async () => {
  const closed = await library();
  const { client } = await connect(closed.application);
  const { tools } = await client.listTools();
  expect(tools.map((tool) => tool.name)).not.toContain("add_comment");

  const open = await library({ writeComments: true });
  const writer = await connect(open.application);
  const artifact = await open.createHtml();
  await call(writer.client, "add_comment", { id: artifact.id, body: "Hm" });
  expect(
    open.application.comments.threads(artifact.id).map((c) => c.displayName),
  ).toEqual(["Agent (OAuth)"]);
});
