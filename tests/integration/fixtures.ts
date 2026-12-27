import { onTestFinished, expect } from "vitest";
import request from "supertest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AppConfig } from "../../src/server/config.js";
import { createApplication } from "../../src/server/app.js";

export const adminHost = "admin.localhost:3000";
export const contentHost = "content.localhost:3000";
export const adminOrigin = `http://${adminHost}`;
export const contentOrigin = `http://${contentHost}`;

export async function setupApplication(overrides: Partial<AppConfig> = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "artifact-app-"));
  const config: AppConfig = {
    port: 3000,
    dataDirectory: directory,
    adminOrigin: new URL(adminOrigin),
    contentOrigin: new URL(contentOrigin),
    adminPassword: "correct-password",
    mcpBearerToken: "valid-mcp-token",
    encryptionKey: Buffer.alloc(32, 9),
    uploadLimitBytes: 1024 * 1024,
    storageLimitBytes: 4 * 1024 * 1024,
    sessionTtlSeconds: 3600,
    shareSessionTtlSeconds: 3600,
    cookieSecure: false,
    trustProxy: false,
    ...overrides,
  };
  onTestFinished(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });
  const application = await createApplication(config);
  onTestFinished(() => application.close());
  const admin = request.agent(application.app);
  const login = await admin
    .post("/api/login")
    .set("Host", adminHost)
    .set("Origin", adminOrigin)
    .send({ password: "correct-password" });
  expect(login.status).toBe(200);
  const csrfToken = login.body.csrfToken as string;
  async function createHtml(
    title = "Interactive chart",
    slug = "interactive-chart",
    body = "<button id='control'>Run</button><script>control.onclick=()=>control.textContent='Done'</script>",
  ) {
    const response = await admin
      .post("/api/artifacts")
      .set("Host", adminHost)
      .set("Origin", adminOrigin)
      .set("X-CSRF-Token", csrfToken)
      .field("title", title)
      .field("slug", slug)
      .attach("file", Buffer.from(body), {
        filename: `${slug}.html`,
        contentType: "text/html",
      });
    expect(response.status).toBe(201);
    return response.body.artifact as {
      id: string;
      slug: string;
      shared: boolean;
    };
  }

  async function enableShare(id: string, commentsEnabled: boolean) {
    const response = await admin
      .post(`/api/artifacts/${id}/share`)
      .set("Host", adminHost)
      .set("Origin", adminOrigin)
      .set("X-CSRF-Token", csrfToken)
      .send({ commentsEnabled });
    expect(response.status).toBe(201);
    return response.body.share as { url: string; commentsEnabled: boolean };
  }

  async function exchangeShare(url: string) {
    const parsed = new URL(url);
    const token = new URLSearchParams(parsed.hash.slice(1)).get("t");
    expect(token).toBeTruthy();
    const content = request.agent(application.app);
    const response = await content
      .post(`${parsed.pathname}/session`)
      .set("Host", contentHost)
      .set("Origin", contentOrigin)
      .send({ token });
    expect(response.status).toBe(204);
    const meta = await content
      .get(`${parsed.pathname}/meta`)
      .set("Host", contentHost);
    expect(meta.status).toBe(200);
    return {
      content,
      path: parsed.pathname,
      token,
      csrfToken: meta.body.csrfToken as string,
    };
  }

  return {
    config,
    application,
    admin,
    csrfToken,
    createHtml,
    enableShare,
    exchangeShare,
  };
}
