import { it, expect } from "vitest";
import request from "supertest";
import {
  setupApplication,
  adminHost,
  adminOrigin,
  contentHost,
  contentOrigin,
} from "./fixtures.js";

/** Two signed-in browsers, one artifact and a private reply on it. */
async function library() {
  const setup = await setupApplication();
  const { app, comments, sessions } = setup.application;
  const artifact = await setup.createHtml("Plan", "plan", "<p>Ship Friday</p>");
  const thread = comments.add(artifact.id, "owner", "Owner", "Is it firm?");
  comments.reply(artifact.id, thread.id, { type: "owner" }, "Privately: no");

  async function signIn() {
    const browser = request.agent(app);
    const login = await browser
      .post("/api/login")
      .set("Host", adminHost)
      .set("Origin", adminOrigin)
      .send({ password: "correct-password" })
      .expect(200);
    const change = (path: string) =>
      browser
        .post(path)
        .set("Host", adminHost)
        .set("Origin", adminOrigin)
        .set("X-CSRF-Token", login.body.csrfToken);
    return { browser, change };
  }
  type Library = Awaited<ReturnType<typeof signIn>>;

  async function grant(library: Library) {
    const response = await library
      .change(`/api/artifacts/${artifact.id}/preview-grant`)
      .expect(201);
    const url = new URL(response.body.url);
    return {
      path: url.pathname,
      preview: new URLSearchParams(url.hash.slice(1)).get("preview")!,
    };
  }

  const onContent = (test: request.Test) =>
    test.set("Host", contentHost).set("Origin", contentOrigin);

  function exchange(path: string, preview: string) {
    const frame = request.agent(app);
    return {
      frame,
      answer: onContent(frame.post(`${path}/session`)).send({
        previewGrant: preview,
      }),
    };
  }

  /** A preview that is open in that browser. */
  async function open(library: Library) {
    const { path, preview } = await grant(library);
    const { frame, answer } = exchange(path, preview);
    const { previewGrants } = (await answer.expect(200)).body;
    return {
      grants: previewGrants,
      read: () => frame.get(`${path}/meta`).set("Host", contentHost),
      reply: () =>
        onContent(frame.post(`${path}/owner-threads`)).send({
          grant: previewGrants.annotation,
          action: "reply",
          threadId: thread.id,
          body: "Still me",
        }),
      annotate: () =>
        onContent(frame.post(`${path}/owner-annotations`)).send({
          grant: previewGrants.annotation,
          body: "New note",
          annotation: { quote: "Ship Friday", prefix: "", suffix: "" },
        }),
      download: () =>
        onContent(frame.post(`${path}/preview-download`))
          .type("form")
          .send({ grant: previewGrants.download }),
      reopen: () => exchange(path, previewGrants.direct).answer,
    };
  }

  return { ...setup, sessions, signIn, open, grant, exchange };
}

async function expectClosed(
  preview: Awaited<ReturnType<Awaited<ReturnType<typeof library>>["open"]>>,
) {
  expect((await preview.read()).status).toBe(404);
  expect((await preview.reply()).status).toBe(404);
  expect((await preview.annotate()).status).toBe(404);
  expect((await preview.download()).status).toBe(404);
  expect((await preview.reopen()).status).toBe(404);
}

it("ends a preview's owner rights when its library session signs out", async () => {
  const { signIn, open } = await library();
  const laptop = await signIn();
  const preview = await open(laptop);
  await preview.read().expect(200);
  await laptop.change("/api/logout").expect(204);
  await expectClosed(preview);
});

it("leaves previews of other library sessions open", async () => {
  const { signIn, open } = await library();
  const laptop = await signIn();
  const phone = await signIn();
  const preview = await open(phone);
  await open(laptop);
  await laptop.change("/api/logout").expect(204);
  await preview.read().expect(200);
  await preview.reply().expect(200);
});

it("voids a preview link that was not opened before signing out", async () => {
  const { signIn, grant, exchange } = await library();
  const laptop = await signIn();
  const { path, preview } = await grant(laptop);
  await laptop.change("/api/logout").expect(204);
  expect((await exchange(path, preview).answer).status).toBe(404);
});

it("ends a preview with the expiry of its library session", async () => {
  const { application, signIn, open } = await library();
  const preview = await open(await signIn());
  application.database.exec(
    "UPDATE admin_sessions SET expires_at = '2000-01-01T00:00:00.000Z'",
  );
  application.sessions.deleteExpired();
  await expectClosed(preview);
});
