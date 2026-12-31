import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { AppConfig } from "../../src/server/config.js";
import { createApplication } from "../../src/server/app.js";

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

let directory: string;
let application: Awaited<ReturnType<typeof createApplication>>;
let port: number;
let adminOrigin: string;
let serverOrigin: string;

beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), "artifact-mcp-"));
  port = await freePort();
  adminOrigin = `https://admin.localhost:${port}`;
  serverOrigin = `http://admin.localhost:${port}`;
  const config: AppConfig = {
    port,
    dataDirectory: directory,
    adminOrigin: new URL(adminOrigin),
    contentOrigin: new URL(`https://content.localhost:${port}`),
    adminPassword: "password",
    mcpBearerToken: "valid-mcp-token",
    encryptionKey: Buffer.alloc(32, 3),
    uploadLimitBytes: 1024 * 1024,
    storageLimitBytes: 4 * 1024 * 1024,
    sessionTtlSeconds: 3600,
    shareSessionTtlSeconds: 3600,
    cookieSecure: false,
    trustProxy: false,
  };
  application = await createApplication(config);
  const server = application.app.listen(port, "127.0.0.1");
  application.setServer(server);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
});

afterEach(async () => {
  await application.close();
  await fs.rm(directory, { recursive: true, force: true });
});

function responseJson(result: Awaited<ReturnType<Client["callTool"]>>) {
  if (!Array.isArray(result.content)) throw Error("Expected MCP content");
  const block = result.content.find((entry) => entry.type === "text");
  if (typeof block?.text !== "string") throw Error("Expected MCP text");
  return JSON.parse(block.text) as Record<string, unknown>;
}

async function connectClient(token = "valid-mcp-token") {
  const client = new Client({ name: "bibliotheca-test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", serverOrigin), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  return client;
}
describe("MCP Streamable HTTP", () => {
  it("supports list, get, and private publish through the standard SDK client", async () => {
    const client = await connectClient();
    try {
      const tools = await client.listTools();
      expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
        "create_folder",
        "get",
        "get_metadata",
        "get_summary",
        "get_upload_status",
        "link_to_passages",
        "list",
        "list_comments",
        "list_folders",
        "move",
        "move_folder",
        "prepare_replace",
        "prepare_upload",
        "publish",
        "read_document",
        "rename",
        "replace",
      ]);

      const published = responseJson(
        await client.callTool({
          name: "publish",
          arguments: {
            title: "Published by agent",
            slug: "published-by-agent",
            filename: "agent.md",
            contentBase64: Buffer.from(
              "# Agent content\nprivate by default",
            ).toString("base64"),
          },
        }),
      );
      expect(published.private).toBe(true);
      expect(published.adminUrl).toBe(`${adminOrigin}/?view=${published.id}`);

      const listed = responseJson(
        await client.callTool({
          name: "list",
          arguments: { search: "Agent content" },
        }),
      );
      const listedArtifacts = listed.artifacts as Array<{
        id: string;
        shared: boolean;
      }>;
      expect(listedArtifacts).toHaveLength(1);
      expect(listedArtifacts[0]).toMatchObject({
        id: published.id,
        shared: false,
      });

      const fetched = responseJson(
        await client.callTool({ name: "get", arguments: { id: published.id } }),
      );
      expect(fetched.text).toContain("private by default");
      expect((fetched.artifact as { shared: boolean }).shared).toBe(false);
    } finally {
      await client.close();
    }
  });

  it("renames and replaces a published file while keeping revision one retrievable", async () => {
    const client = await connectClient();
    try {
      const call = async (name: string, args: Record<string, unknown>) => {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError).not.toBe(true);
        return responseJson(result);
      };
      const { id } = await call("publish", {
        title: "First",
        slug: "first",
        filename: "draft.md",
        contentBase64: Buffer.from("# Draft").toString("base64"),
      });
      const renamed = await call("rename", {
        id,
        title: "Final",
        slug: "final",
      });
      expect(renamed.artifact).toMatchObject({
        id,
        title: "Final",
        slug: "final",
      });
      const body = Buffer.from("# Published");
      const replacement = await call("prepare_replace", {
        id,
        filename: "report.md",
        sizeBytes: body.length,
        sha256: createHash("sha256").update(body).digest("hex"),
        idempotencyKey: "replace-test",
      });
      const url = new URL(String(replacement.uploadUrl));
      expect(url.origin).toBe(adminOrigin);
      url.protocol = "http:";
      const upload = await fetch(url, {
        method: "PUT",
        body,
        headers: {
          Authorization: "Bearer valid-mcp-token",
          "Content-Type": "application/octet-stream",
        },
      });
      expect(upload.status).toBe(201);
      expect(await call("get", { id })).toMatchObject({
        text: "# Published",
        artifact: { slug: "final", revision: 2 },
      });
      expect(await call("get", { id, revision: 1 })).toMatchObject({
        text: "# Draft",
        artifact: { revision: 1 },
      });
    } finally {
      await client.close();
    }
  });

  it("publishes and revises HTML and Markdown sent as plain text", async () => {
    const client = await connectClient();
    try {
      const call = async (name: string, args: Record<string, unknown>) => {
        const response = await client.callTool({ name, arguments: args });
        const body = responseJson(response);
        return { ...body, failed: response.isError === true } as Record<
          string,
          unknown
        >;
      };
      const sha = (text: string) =>
        createHash("sha256").update(text).digest("hex");
      const draft = "# Zürich – draft\r\n\n  indented 🎈\n";
      const note = { title: "Note", slug: "note", filename: "note.md" };
      for (const [args, code] of [
        [{ content: draft, sha256: sha("other") }, "checksum_mismatch"],
        [{ content: draft, contentBase64: "IyBB" }, "invalid_content"],
        [{}, "invalid_content"],
        [{ content: draft, filename: "note.pdf" }, "invalid_content"],
      ] as const)
        expect(await call("publish", { ...note, ...args })).toMatchObject({
          failed: true,
          error: { code },
        });
      expect(await call("list", {})).toMatchObject({ artifacts: [] });

      const published = await call("publish", {
        ...note,
        content: draft,
        sha256: sha(draft),
      });
      expect(published).toMatchObject({ revision: 1, sha256: sha(draft) });
      const id = String(published.id);
      expect(await call("get", { id })).toMatchObject({ text: draft });

      const revise = { id, content: "# Final" };
      expect(
        await call("replace", { ...revise, expectedRevision: 2 }),
      ).toMatchObject({ error: { code: "stale_revision" } });
      expect(
        await call("replace", { ...revise, expectedRevision: 1 }),
      ).toMatchObject({ failed: false, revision: 2, sha256: sha("# Final") });
      expect(
        await call("replace", { ...revise, expectedRevision: 1 }),
      ).toMatchObject({ error: { code: "stale_revision" } });
      expect(await call("get", { id, revision: 1 })).toMatchObject({
        text: draft,
      });

      application.sharing.enableShare(id, false);
      const seen = "# Seen by guests";
      for (const [name, args] of [
        ["replace", { content: seen, expectedRevision: 2, allowShared: true }],
        [
          "prepare_replace",
          {
            filename: "note.md",
            sizeBytes: seen.length,
            sha256: sha(seen),
            idempotencyKey: "shared",
          },
        ],
        ["rename", { title: "Seen by guests" }],
      ] as const)
        expect(await call(name, { id, ...args })).toMatchObject({
          error: { code: "artifact_shared" },
        });
      expect(await call("get", { id })).toMatchObject({
        text: "# Final",
        artifact: { title: "Note", revision: 2 },
      });
      application.sharing.revokeShare(id);
      expect(
        await call("replace", { id, content: "# New", expectedRevision: 2 }),
      ).toMatchObject({ failed: false, revision: 3 });
    } finally {
      await client.close();
    }
  });

  it("takes an upload signed with its own secret and nothing else", async () => {
    const client = await connectClient();
    try {
      const call = async (name: string, args: Record<string, unknown>) =>
        responseJson(await client.callTool({ name, arguments: args })) as {
          uploadId: string;
          uploadUrl: string;
          artifactId: string;
          error?: { code: string };
        };
      const sha = (data: string | Buffer) =>
        createHash("sha256").update(data).digest("hex");
      const secret = "a1".repeat(32);
      const other = "b2".repeat(32);
      const bytes = Buffer.from("# Sent by a sandbox");
      const file = {
        filename: "note.md",
        sizeBytes: bytes.length,
        sha256: sha(bytes),
      };
      const prepared = await call("prepare_upload", {
        ...file,
        title: "Note",
        slug: "note",
        idempotencyKey: "one",
        uploadSecretSha256: sha(secret),
      });
      const send = (url: string, key: string, body = bytes) => {
        const target = new URL(url);
        expect(target.origin).toBe(adminOrigin);
        target.protocol = "http:";
        return fetch(target, {
          method: "PUT",
          body,
          headers: {
            Authorization: "Bearer " + key,
            "Content-Type": "application/octet-stream",
          },
        });
      };
      expect((await send(prepared.uploadUrl, "bibup_" + other)).status).toBe(
        401,
      );
      expect((await send(prepared.uploadUrl, secret)).status).toBe(401);
      await expect(connectClient("bibup_" + secret)).rejects.toThrow();
      expect((await send(prepared.uploadUrl, "bibup_" + secret)).status).toBe(
        201,
      );
      const { artifactId } = await call("get_upload_status", {
        uploadId: prepared.uploadId,
      });

      const next = Buffer.from("# Revised");
      const revision = {
        id: artifactId,
        filename: "note.md",
        sizeBytes: next.length,
        sha256: sha(next),
        uploadSecretSha256: sha(other),
      };
      expect(
        await call("prepare_replace", {
          ...revision,
          idempotencyKey: "no-revision",
        }),
      ).toMatchObject({ error: { code: "expected_revision_required" } });
      const replacement = await call("prepare_replace", {
        ...revision,
        expectedRevision: 1,
        idempotencyKey: "two",
      });
      // One upload's secret opens no other.
      expect(
        (await send(replacement.uploadUrl, "bibup_" + secret, next)).status,
      ).toBe(401);
      // A guest link made while the bytes were on their way still counts.
      application.sharing.enableShare(artifactId, false);
      expect(
        (await send(replacement.uploadUrl, "bibup_" + other, next)).status,
      ).toBe(409);
      expect(await call("get_metadata", { id: artifactId })).toMatchObject({
        revision: 1,
        sha256: sha(bytes),
      });
      application.sharing.revokeShare(artifactId);
      expect(
        (await send(replacement.uploadUrl, "bibup_" + other, next)).status,
      ).toBe(201);
      expect(await call("get_metadata", { id: artifactId })).toMatchObject({
        revision: 2,
        sha256: sha(next),
      });
    } finally {
      await client.close();
    }
  });

  it("ends a secret upload when its time or its token is gone", async () => {
    const client = await connectClient();
    try {
      const secret = "d4".repeat(32);
      const bytes = Buffer.from("# Late");
      const sha = (data: string | Buffer) =>
        createHash("sha256").update(data).digest("hex");
      const prepare = async (slug: string) =>
        responseJson(
          await client.callTool({
            name: "prepare_upload",
            arguments: {
              title: slug,
              slug,
              filename: "late.md",
              sizeBytes: bytes.length,
              sha256: sha(bytes),
              idempotencyKey: slug,
              uploadSecretSha256: sha(secret),
            },
          }),
        ) as { uploadId: string };
      const headers = {
        Host: new URL(adminOrigin).host,
        Authorization: "Bearer bibup_" + secret,
        "Content-Type": "application/octet-stream",
        "Content-Length": String(bytes.length),
      };

      // Started in time, finished after it ran out.
      const slow = await prepare("slow");
      const status = await new Promise<number>((resolve, reject) => {
        const pending = http.request(
          {
            port,
            host: "127.0.0.1",
            method: "PUT",
            path: "/uploads/" + slow.uploadId,
            headers,
          },
          (response) => {
            response.resume();
            resolve(response.statusCode!);
          },
        );
        pending.on("error", reject);
        pending.write(bytes.subarray(0, 2));
        setTimeout(() => {
          application.database
            .prepare(
              "UPDATE executor_uploads SET expires_at = '2000-01-01' WHERE id = ?",
            )
            .run(slow.uploadId);
          pending.end(bytes.subarray(2));
        }, 200);
      });
      expect(status).toBeGreaterThanOrEqual(400);

      const revoked = await prepare("revoked");
      application.database.prepare("DELETE FROM access_tokens").run();
      const refused = await fetch(
        `${serverOrigin}/uploads/${revoked.uploadId}`,
        { method: "PUT", body: bytes, headers },
      );
      expect(refused.status).toBe(401);
      expect(await refused.json()).toMatchObject({
        error: { code: "invalid_upload_credential" },
      });
      expect(application.artifacts.listArtifacts({})).toHaveLength(0);
    } finally {
      await client.close();
    }
  });

  it("prepares idempotent executor uploads, verifies bytes, and exposes metadata", async () => {
    const client = await connectClient();
    try {
      const header = Buffer.from("# Skiff tutorial\nexecutor-local bytes\n");
      const contents = Buffer.concat([
        header,
        Buffer.alloc(69_120 - header.length, 0x61),
      ]);
      expect(contents).toHaveLength(69_120);
      const sha256 = createHash("sha256").update(contents).digest("hex");
      const preparationArguments = {
        title: "Skiff tutorial",
        slug: "skiff-tutorial",
        filename: "skiff.md",
        sizeBytes: contents.length,
        sha256,
        idempotencyKey: "executor-job-42",
      };
      const prepared = responseJson(
        await client.callTool({
          name: "prepare_upload",
          arguments: preparationArguments,
        }),
      ) as {
        uploadId: string;
        status: string;
        uploadUrl: string;
        expiresAt: string;
        method: string;
        headers: Record<string, string>;
      };
      expect(prepared.status).toBe("pending");
      const lifetime = Date.parse(prepared.expiresAt) - Date.now();
      expect(lifetime).toBeGreaterThan(59 * 60 * 1000);
      expect(lifetime).toBeLessThanOrEqual(60 * 60 * 1000);
      expect(prepared.method).toBe("PUT");
      expect(prepared.headers).toEqual({
        "Content-Type": "application/octet-stream",
      });
      const credentialUrl = new URL(prepared.uploadUrl);
      expect(credentialUrl.protocol).toBe("https:");
      expect(credentialUrl.username).toBe("");
      expect(credentialUrl.password).toBe("");

      const recoveredPending = responseJson(
        await client.callTool({
          name: "prepare_upload",
          arguments: preparationArguments,
        }),
      );
      expect(recoveredPending).toMatchObject({
        uploadId: prepared.uploadId,
        uploadUrl: prepared.uploadUrl,
        status: "pending",
      });

      const conflicting = responseJson(
        await client.callTool({
          name: "prepare_upload",
          arguments: { ...preparationArguments, title: "Different title" },
        }),
      );
      expect(conflicting.error).toMatchObject({
        code: "idempotency_conflict",
      });

      const authorization = "Bearer valid-mcp-token";
      credentialUrl.protocol = "http:";
      const other = application.sessions.addToken("other");
      const denied = await fetch(credentialUrl, {
        method: "PUT",
        headers: {
          Authorization: "Bearer " + other.bearerToken,
          "Content-Type": "application/octet-stream",
        },
        body: contents,
      });
      expect(denied.status).toBe(404);
      const upload = await fetch(credentialUrl, {
        method: "PUT",
        headers: {
          Authorization: authorization,
          "Content-Type": "application/octet-stream",
          "Content-Length": String(contents.length),
        },
        body: contents,
      });
      expect(upload.status).toBe(201);
      const committed = (await upload.json()) as {
        artifactId: string;
        privateUrl: string;
        sizeBytes: number;
        sha256: string;
      };
      expect(committed).toMatchObject({
        privateUrl: `${adminOrigin}/?view=${committed.artifactId}`,
        sizeBytes: contents.length,
        sha256,
      });

      const stored = application.artifacts.getArtifact(committed.artifactId)!;
      expect(await application.artifacts.readArtifactFile(stored)).toEqual(
        contents,
      );
      expect(stored.shared).toBe(false);

      const metadata = responseJson(
        await client.callTool({
          name: "get_metadata",
          arguments: { id: committed.artifactId },
        }),
      );
      expect(metadata).toMatchObject({
        id: committed.artifactId,
        slug: "skiff-tutorial",
        visibility: "private",
        privateUrl: committed.privateUrl,
        sizeBytes: contents.length,
        sha256,
      });
      expect(metadata).not.toHaveProperty("contentBase64");
      expect(metadata).not.toHaveProperty("text");

      const status = responseJson(
        await client.callTool({
          name: "get_upload_status",
          arguments: { uploadId: prepared.uploadId },
        }),
      );
      expect(status).toMatchObject({
        uploadId: prepared.uploadId,
        status: "committed",
        artifactId: committed.artifactId,
        sha256,
      });
      expect(status).not.toHaveProperty("uploadUrl");

      const recoveredCommitted = responseJson(
        await client.callTool({
          name: "prepare_upload",
          arguments: preparationArguments,
        }),
      );
      expect(recoveredCommitted).toMatchObject({
        uploadId: prepared.uploadId,
        status: "committed",
        artifactId: committed.artifactId,
      });
      expect(recoveredCommitted).not.toHaveProperty("uploadUrl");

      const reuse = await fetch(credentialUrl, {
        method: "PUT",
        headers: {
          Authorization: authorization,
          "Content-Type": "application/octet-stream",
          "Content-Length": String(contents.length),
        },
        body: contents,
      });
      expect(reuse.status).toBe(409);
    } finally {
      await client.close();
    }
  });

  it("does not commit uploads with mismatched bytes or unauthorized folders", async () => {
    const client = await connectClient();
    try {
      const expected = Buffer.from("expected");
      const sha256 = createHash("sha256").update(expected).digest("hex");
      const prepared = responseJson(
        await client.callTool({
          name: "prepare_upload",
          arguments: {
            title: "Mismatch",
            slug: "mismatch",
            filename: "mismatch.md",
            sizeBytes: expected.length,
            sha256,
            idempotencyKey: "mismatch-1",
          },
        }),
      ) as { uploadId: string; uploadUrl: string };
      const credentialUrl = new URL(prepared.uploadUrl);
      const authorization = "Bearer valid-mcp-token";
      credentialUrl.protocol = "http:";
      const mismatch = await fetch(credentialUrl, {
        method: "PUT",
        headers: {
          Authorization: authorization,
          "Content-Type": "application/octet-stream",
          "Content-Length": String(expected.length),
        },
        body: Buffer.from("differed"),
      });
      expect(mismatch.status).toBe(422);
      expect(application.artifacts.getArtifactBySlug("mismatch")).toBeNull();
      const status = responseJson(
        await client.callTool({
          name: "get_upload_status",
          arguments: { uploadId: prepared.uploadId },
        }),
      );
      expect(status).toMatchObject({ status: "pending" });

      const unauthorizedFolder = responseJson(
        await client.callTool({
          name: "prepare_upload",
          arguments: {
            title: "Unauthorized folder",
            slug: "unauthorized-folder",
            filename: "folder.md",
            folderId: "00000000-0000-4000-8000-000000000000",
            sizeBytes: expected.length,
            sha256,
            idempotencyKey: "folder-1",
          },
        }),
      );
      expect(unauthorizedFolder.error).toMatchObject({
        code: "folder_not_found",
      });
    } finally {
      await client.close();
    }
  });

  it("rejects missing or invalid bearer credentials and invalid origins", async () => {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      },
    });
    const missing = await fetch(`${serverOrigin}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    expect(missing.status).toBe(401);
    const invalid = await fetch(`${serverOrigin}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer invalid",
      },
      body,
    });
    expect(invalid.status).toBe(401);
    const wrongOrigin = await fetch(`${serverOrigin}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer valid-mcp-token",
        Origin: "https://attacker.example",
      },
      body,
    });
    expect(wrongOrigin.status).toBe(403);
    const nullOrigin = await fetch(`${serverOrigin}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer valid-mcp-token",
        Origin: "null",
      },
      body,
    });
    expect(nullOrigin.status).toBe(403);

    const login = await fetch(`${serverOrigin}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: adminOrigin },
      body: JSON.stringify({ password: "password" }),
    });
    expect(login.status).toBe(200);
    const browserSessionOnly = await fetch(`${serverOrigin}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: login.headers.get("set-cookie") ?? "",
      },
      body,
    });
    expect(browserSessionOnly.status).toBe(401);
  });
});
it("navigates and moves by path, and exposes only guest feedback with explicit consent", async () => {
  const client = await connectClient();
  const secret = application.sessions.addToken("Reviewer", undefined, "guest");
  const reviewer = await connectClient(secret.bearerToken);
  try {
    async function call(name: string, args: Record<string, unknown>) {
      const response = await client.callTool({ name, arguments: args });
      expect(response.isError).not.toBe(true);
      return responseJson(response);
    }
    await call("create_folder", { path: "/Research" });
    await call("create_folder", { path: "/Research/ML" });
    const { id } = await call("publish", {
      folder: "/Research/ML",
      title: "Note",
      filename: "note.md",
      slug: "note",
      contentBase64: Buffer.from("Report").toString("base64"),
    });
    expect(
      (await call("list_folders", { path: "/Research" })).folders,
    ).toMatchObject([{ path: "/Research/ML" }]);
    expect(
      (await call("list", { folder: "/Research/ML" })).artifacts,
    ).toMatchObject([{ id }]);
    await call("move_folder", { path: "/Research/ML", parent: "/" });
    await call("move", { id, folder: "/" });
    expect((await call("list_folders", { path: "/" })).artifacts).toMatchObject(
      [{ id }],
    );
    application.comments.add(String(id), "owner", "Owner", "Internal");
    application.comments.add(String(id), "guest", "Alex", "Please revise");
    const input = { name: "read_feedback", arguments: { id } };
    expect((await client.callTool(input)).isError).toBe(true);
    expect(responseJson(await reviewer.callTool(input)).comments).toMatchObject(
      [{ body: "Please revise" }],
    );
    expect(application.artifacts.getArtifact(String(id))?.unread).toBe(1);
    application.sessions.revokeToken(secret.id);
    await expect(reviewer.callTool(input)).rejects.toThrow();
  } finally {
    await client.close();
    await reviewer.close();
  }
});

it("scopes comment review to the token and artifact without clearing owner unread counts", async () => {
  const create = (slug: string) =>
    application.artifacts.createArtifact({
      title: slug,
      slug,
      file: { originalName: "note.md", contents: Buffer.from("Chart") },
    });
  const { id } = await create("report");
  const other = await create("other");
  const { comments, sessions } = application;
  const note = comments.add(id, "owner", "Owner", "Verify", {
    quote: "Chart",
    prefix: "",
    suffix: "",
  });
  const guest = comments.add(id, "guest", "Alex", "Update this");
  const shownToGuests = comments.list(id);
  const issue = (level: "none" | "read" | "write" | "manage") =>
    connectClient(sessions.issueToken(level, level).bearerToken);
  const none = await issue("none"),
    reader = await issue("read"),
    writer = await issue("write"),
    manager = await issue("manage");
  try {
    type ToolCall = { name: string; arguments: Record<string, unknown> };
    const read = async (client: Client, args = {}) => {
      const { comments: found } = responseJson(
        await client.callTool({
          name: "list_comments",
          arguments: { id, ...args },
        }),
      );
      return (found as { body: string }[]).map((comment) => comment.body);
    };
    const reply = (threadId: string, artifact = id, body = "Updated") => ({
      name: "reply_to_comment",
      arguments: { id: artifact, threadId, body },
    });
    const resolve = (threadId: string, artifact = id, resolved = true) => ({
      name: "resolve_comment",
      arguments: { id: artifact, threadId, resolved },
    });
    const refused = async (client: Client, call: ToolCall) =>
      (await client.callTool(call)).isError;

    expect(await read(none)).toEqual(["Verify"]);
    expect(await read(writer)).toEqual(["Verify"]);
    expect(await read(reader)).toEqual(["Verify", "Update this"]);
    for (const tool of [reply, resolve]) {
      for (const client of [none, reader])
        expect(await refused(client, tool(note.id))).toBe(true);
      // Not told apart from a comment that does not exist.
      expect(await refused(writer, tool(guest.id))).toBe(true);
      expect(await refused(manager, tool(guest.id, other.id))).toBe(true);
      expect(await refused(writer, tool(note.id))).toBeFalsy();
    }
    expect(await refused(manager, reply(guest.id, id, " "))).toBe(true);
    expect(await refused(manager, reply(guest.id))).toBeFalsy();
    expect(await read(manager, { resolved: true })).toEqual([
      "Verify",
      "Updated",
    ]);
    expect(await read(manager, { resolved: false })).toEqual([
      "Update this",
      "Updated",
    ]);
    await manager.callTool(resolve(note.id, id, false));
    expect(await read(manager, { resolved: true })).toEqual([]);

    expect(comments.list(id)).toEqual(shownToGuests);
    expect(application.artifacts.getArtifact(id)?.unread).toBe(1);
  } finally {
    await Promise.all(
      [none, reader, writer, manager].map((client) => client.close()),
    );
  }
});
