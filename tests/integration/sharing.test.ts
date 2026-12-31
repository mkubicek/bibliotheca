import { it, expect } from "vitest";
import request from "supertest";
import {
  setupApplication,
  adminHost,
  contentHost,
  adminOrigin,
  contentOrigin,
} from "./fixtures.js";
it("uses token fragments, denies bare slugs, preserves links on replacement, and revokes active sessions", async () => {
  const {
    application,
    admin,
    csrfToken,
    createHtml,
    enableShare,
    exchangeShare,
  } = await setupApplication();
  const artifact = await createHtml();
  expect(artifact.shared).toBe(false);
  const share = await enableShare(artifact.id, false);
  expect(share.url).toMatch(
    /^http:\/\/content\.localhost:3000\/a\/interactive-chart#t=/,
  );
  expect(share.url).not.toContain("?t=");

  const fresh = request.agent(application.app);
  const shell = await fresh
    .get("/a/interactive-chart")
    .set("Host", contentHost);
  expect(shell.status).toBe(200);
  expect(shell.text).not.toContain("Interactive chart");
  expect(
    (await fresh.get("/a/interactive-chart/meta").set("Host", contentHost))
      .status,
  ).toBe(404);

  const { content, path: sharePath } = await exchangeShare(share.url);
  const meta = await content.get(`${sharePath}/meta`).set("Host", contentHost);
  expect(meta.status).toBe(200);
  expect(meta.body.artifact.title).toBe("Interactive chart");
  expect(meta.body.artifact).not.toHaveProperty("folderId");
  expect(meta.body.artifact).not.toHaveProperty("folderName");

  const rejectedRawDocument = await content
    .get(`${sharePath}/content`)
    .set("Host", contentHost)
    .set("Sec-Fetch-Dest", "document");
  expect(rejectedRawDocument.status).toBe(302);
  expect(rejectedRawDocument.headers.location).toBe(sharePath);

  const raw = await content
    .get(`${sharePath}/content`)
    .set("Host", contentHost)
    .set("Sec-Fetch-Dest", "iframe");
  expect(raw.status).toBe(200);
  expect(raw.headers["referrer-policy"]).toBe("no-referrer");
  expect(raw.headers["x-content-type-options"]).toBe("nosniff");
  expect(raw.headers["content-security-policy"]).toContain(
    "sandbox allow-scripts",
  );
  expect(raw.headers["connection-allowlist"]).toBe("()");
  expect(raw.headers["content-security-policy"]).toContain(
    "connect-src 'none'",
  );
  expect(raw.headers["content-security-policy"]).toContain(
    "form-action 'none'",
  );
  expect(raw.headers["content-security-policy"]).toContain("frame-src 'none'");
  expect(raw.headers["content-security-policy"]).not.toContain(
    "allow-same-origin",
  );

  const replacement = await admin
    .post(`/api/artifacts/${artifact.id}/replace`)
    .set("Host", adminHost)
    .set("Origin", adminOrigin)
    .set("X-CSRF-Token", csrfToken)
    .attach("file", Buffer.from("<p>Replacement content</p>"), {
      filename: "replacement.html",
      contentType: "text/html",
    });
  expect(replacement.status).toBe(200);
  expect(
    (
      await content
        .get(`${sharePath}/content`)
        .set("Host", contentHost)
        .set("Sec-Fetch-Dest", "iframe")
    ).text,
  ).toContain("Replacement content");

  const stable = await admin
    .patch(`/api/artifacts/${artifact.id}/share`)
    .set("Host", adminHost)
    .set("Origin", adminOrigin)
    .set("X-CSRF-Token", csrfToken)
    .send({ commentsEnabled: false });
  expect(stable.body.share.url).toBe(share.url);

  expect(
    (
      await admin
        .delete(`/api/artifacts/${artifact.id}/share`)
        .set("Host", adminHost)
        .set("Origin", adminOrigin)
        .set("X-CSRF-Token", csrfToken)
    ).status,
  ).toBe(204);
  expect(
    (await content.get(`${sharePath}/meta`).set("Host", contentHost)).status,
  ).toBe(404);
  const oldToken = new URLSearchParams(new URL(share.url).hash.slice(1)).get(
    "t",
  );
  const oldLinkExchange = await request(application.app)
    .post(`${sharePath}/session`)
    .set("Host", contentHost)
    .set("Origin", contentOrigin)
    .send({ token: oldToken });
  expect(oldLinkExchange.status).toBe(404);
});
it("expired links cannot establish or reuse sessions and re-sharing rotates the token", async () => {
  const { application, createHtml, exchangeShare, admin, csrfToken } =
    await setupApplication();
  const { id } = await createHtml();
  const save = (expiresAt: string) =>
    admin
      .post("/api/artifacts/" + id + "/share")
      .set("Host", adminHost)
      .set("Origin", adminOrigin)
      .set("X-CSRF-Token", csrfToken)
      .send({ expiresAt, commentsEnabled: true });
  await save("2000-01-01T00:00:00Z").expect(400);
  const {
    body: { share },
  } = await save("2099-01-01T00:00:00Z").expect(201);
  const { path, content } = await exchangeShare(share.url);
  await content
    .get(path + "/meta")
    .set("Host", contentHost)
    .expect(200);
  application.database
    .prepare("UPDATE shares SET expires_at=? WHERE artifact_id=?")
    .run("2000-01-01T00:00:00.000Z", id);
  expect(application.artifacts.getArtifact(id)?.shared).toBe(false);
  expect(application.sharing.getShareDetails(id)).toBeNull();
  await content
    .get(path + "/meta")
    .set("Host", contentHost)
    .expect(404);
  const fresh = request.agent(application.app);
  await fresh
    .post(path + "/session")
    .set("Host", contentHost)
    .set("Origin", contentOrigin)
    .send({ token: new URL(share.url).hash.slice(3) })
    .expect(404);
  const replacement = await save("2099-01-01T00:00:00Z");
  expect(replacement.body.share.url).not.toBe(share.url);
  await content
    .get(path + "/meta")
    .set("Host", contentHost)
    .expect(404);
});
it("gives a new link 14 days unless told otherwise", async () => {
  const { application, createHtml } = await setupApplication();
  const { id } = await createHtml();
  const days = (expiresAt: string | null) =>
    (Date.parse(expiresAt!) - Date.now()) / 86_400_000;
  const share = (expiresAt?: string | null) =>
    application.sharing.enableShare(id, false, expiresAt).expiresAt;

  expect(days(share())).toBeCloseTo(14, 2);
  // Changing something else keeps the date; "never" has to be asked for.
  expect(share("2099-01-01T00:00:00.000Z")).toBe("2099-01-01T00:00:00.000Z");
  expect(share()).toBe("2099-01-01T00:00:00.000Z");
  expect(share(null)).toBeNull();
  expect(share()).toBeNull();

  application.sharing.revokeShare(id);
  expect(days(share())).toBeCloseTo(14, 2);
  application.sharing.revokeShare(id);
  expect(share(null)).toBeNull();
});
