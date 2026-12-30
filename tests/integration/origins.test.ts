import { it, expect } from "vitest";
import request from "supertest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AppConfig } from "../../src/server/config.js";
import { createApplication } from "../../src/server/app.js";
import {
  setupApplication,
  adminHost,
  contentHost,
  adminOrigin,
  contentOrigin,
} from "./fixtures.js";
it("rejects unknown hosts and keeps admin, MCP, and content routes separated", async () => {
  const { application } = await setupApplication();
  expect(
    (
      await request(application.app)
        .get("/healthz")
        .set("Host", "unknown.localhost")
    ).status,
  ).toBe(421);
  expect(
    (
      await request(application.app)
        .get("/healthz")
        .set("Host", adminHost)
        .set("X-Forwarded-Host", contentHost)
    ).status,
  ).toBe(421);
  expect(
    (
      await request(application.app)
        .get("/api/session")
        .set("Host", contentHost)
    ).status,
  ).toBe(404);
  expect(
    (
      await request(application.app)
        .post("/mcp")
        .set("Host", contentHost)
        .send({})
    ).status,
  ).toBe(404);
  expect(
    (await request(application.app).get("/a/example").set("Host", adminHost))
      .status,
  ).toBe(404);
  expect(
    (await request(application.app).get("/healthz").set("Host", adminHost))
      .status,
  ).toBe(200);
  expect(
    (await request(application.app).get("/healthz").set("Host", contentHost))
      .status,
  ).toBe(200);
});

it("enforces host-only secure cookies and requires iframe metadata on HTTPS", async () => {
  const secureDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "artifact-secure-cookies-"),
  );
  const secureConfig: AppConfig = {
    port: 443,
    dataDirectory: secureDirectory,
    adminOrigin: new URL("https://admin.example.test"),
    contentOrigin: new URL("https://content.example.test"),
    adminPassword: "secure-password",
    mcpBearerToken: "secure-mcp-token",
    encryptionKey: Buffer.alloc(32, 4),
    uploadLimitBytes: 1024 * 1024,
    storageLimitBytes: 4 * 1024 * 1024,
    sessionTtlSeconds: 3600,
    shareSessionTtlSeconds: 3600,
    cookieSecure: true,
    trustProxy: false,
  };
  const secureApplication = await createApplication(secureConfig);
  try {
    const login = await request(secureApplication.app)
      .post("/api/login")
      .set("Host", "admin.example.test")
      .set("Origin", "https://admin.example.test")
      .send({ password: "secure-password" });
    expect(login.status).toBe(200);
    const adminCookie = login.headers["set-cookie"]?.[0] as string;
    expect(adminCookie).toMatch(/^__Host-admin=/);
    expect(adminCookie).toContain("Path=/");
    expect(adminCookie).toContain("HttpOnly");
    expect(adminCookie).toContain("Secure");
    expect(adminCookie).toContain("SameSite=Strict");
    expect(adminCookie).not.toMatch(/Domain=/i);

    const artifact = await secureApplication.artifacts.createArtifact({
      title: "Secure share",
      slug: "secure-share",
      file: {
        originalName: "secure.html",
        contents: Buffer.from("<p>secure</p>"),
      },
    });
    const share = secureApplication.sharing.enableShare(artifact.id, false);
    const shareToken = new URLSearchParams(
      new URL(share.url).hash.slice(1),
    ).get("t");
    const exchange = await request(secureApplication.app)
      .post("/a/secure-share/session")
      .set("Host", "content.example.test")
      .set("Origin", "https://content.example.test")
      .send({ token: shareToken });
    expect(exchange.status).toBe(204);
    const contentCookie = exchange.headers["set-cookie"]?.[0] as string;
    expect(contentCookie).toMatch(/^__Host-content=/);
    expect(contentCookie).toContain("Path=/");
    expect(contentCookie).toContain("HttpOnly");
    expect(contentCookie).toContain("Secure");
    expect(contentCookie).toContain("SameSite=Strict");
    expect(contentCookie).not.toMatch(/Domain=/i);

    await request(secureApplication.app)
      .post("/a/secure-share/preview-content")
      .set("Host", "content.example.test")
      .set("Origin", "null")
      .type("form")
      .send({ grant: "a".repeat(43) })
      .expect(400)
      .expect(({ body }) =>
        expect(body.error.code).toBe("invalid_preview_target"),
      );

    const adminCookieOnContent = await request(secureApplication.app)
      .get("/a/secure-share/meta")
      .set("Host", "content.example.test")
      .set("Cookie", adminCookie.split(";", 1)[0]);
    expect(adminCookieOnContent.status).toBe(404);
  } finally {
    await secureApplication.close();
    await fs.rm(secureDirectory, { recursive: true, force: true });
  }
});

it("accepts configured HTTPS and matching HTTP origins when secure cookies are disabled", async () => {
  const mixedDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "bibliotheca-mixed-origins-"),
  );
  const mixedConfig: AppConfig = {
    port: 3000,
    dataDirectory: mixedDirectory,
    adminOrigin: new URL("https://admin.example.test"),
    contentOrigin: new URL("https://content.example.test"),
    adminPassword: "mixed-password",
    mcpBearerToken: "mixed-mcp-token",
    encryptionKey: Buffer.alloc(32, 5),
    uploadLimitBytes: 1024 * 1024,
    storageLimitBytes: 4 * 1024 * 1024,
    sessionTtlSeconds: 3600,
    shareSessionTtlSeconds: 3600,
    cookieSecure: false,
    trustProxy: false,
  };
  const mixedApplication = await createApplication(mixedConfig);
  try {
    for (const origin of [
      "https://admin.example.test",
      "http://admin.example.test",
    ]) {
      const login = await request(mixedApplication.app)
        .post("/api/login")
        .set("Host", "admin.example.test")
        .set("Origin", origin)
        .send({ password: "mixed-password" });
      expect(login.status).toBe(200);
      const cookie = login.headers["set-cookie"]?.[0] as string;
      expect(cookie).toMatch(/^bibliotheca_admin=/);
      expect(cookie).not.toContain("Secure");
    }

    const denied = await request(mixedApplication.app)
      .post("/api/login")
      .set("Host", "admin.example.test")
      .set("Origin", "http://attacker.example.test")
      .send({ password: "mixed-password" });
    expect(denied.status).toBe(403);

    const adminPage = await request(mixedApplication.app)
      .get("/")
      .set("Host", "admin.example.test");
    expect(adminPage.headers["content-security-policy"]).toContain(
      "frame-src https://content.example.test http://content.example.test",
    );
  } finally {
    await mixedApplication.close();
    await fs.rm(mixedDirectory, { recursive: true, force: true });
  }
});

it("requires exact Origin and CSRF validation for browser writes", async () => {
  const { application, admin, csrfToken } = await setupApplication();
  const noOrigin = await request(application.app)
    .post("/api/login")
    .set("Host", adminHost)
    .send({ password: "correct-password" });
  expect(noOrigin.status).toBe(403);

  const missingCsrf = await admin
    .post("/api/folders")
    .set("Host", adminHost)
    .set("Origin", adminOrigin)
    .send({ name: "Denied" });
  expect(missingCsrf.status).toBe(403);

  const wrongOrigin = await admin
    .post("/api/folders")
    .set("Host", adminHost)
    .set("Origin", contentOrigin)
    .set("X-CSRF-Token", csrfToken)
    .send({ name: "Denied" });
  expect(wrongOrigin.status).toBe(403);

  const multipleFiles = await admin
    .post("/api/artifacts")
    .set("Host", adminHost)
    .set("Origin", adminOrigin)
    .set("X-CSRF-Token", csrfToken)
    .field("title", "Multiple")
    .field("slug", "multiple")
    .attach("file", Buffer.from("<p>one</p>"), "one.html")
    .attach("file", Buffer.from("<p>two</p>"), "two.html");
  expect(multipleFiles.status).toBe(400);
});
