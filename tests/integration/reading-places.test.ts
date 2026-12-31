import { it, expect } from "vitest";
import request from "supertest";
import {
  adminHost,
  adminOrigin,
  contentHost,
  contentOrigin,
  setupApplication,
} from "./fixtures.js";

const at = (page: number, readAt: string) => ({
  place: { at: page, part: 0.5 },
  readAt,
});

it("remembers the owner's latest place and never tells a guest", async () => {
  const setup = await setupApplication();
  const { application, admin, csrfToken, createHtml, enableShare } = setup;
  const { id } = await createHtml();
  const open = async () => {
    const { body } = await admin
      .post(`/api/artifacts/${id}/preview-grant`)
      .set("Host", adminHost)
      .set("Origin", adminOrigin)
      .set("X-CSRF-Token", csrfToken);
    const url = new URL(body.url);
    const session = await request(application.app)
      .post(`${url.pathname}/session`)
      .set("Host", contentHost)
      .set("Origin", contentOrigin)
      .send({ previewGrant: url.hash.slice("#preview=".length) });
    return { path: url.pathname, ...session.body };
  };
  const first = await open();
  expect(first.reading).toBeNull();
  const save = (body: object, path = first.path) =>
    request(application.app)
      .post(`${path}/reading-place`)
      .set("Host", contentHost)
      .set("Origin", contentOrigin)
      .send(body);
  const grant = first.previewGrants.annotation;
  const here = at(12, "2026-12-01T10:00:00.000Z");
  expect((await save({ grant, ...here })).status).toBe(204);
  expect((await open()).reading).toEqual(here);

  // A phone sends what it read earlier, then what it read later.
  const send = (body: object, artifact = id) =>
    admin
      .put(`/api/artifacts/${artifact}/reading-place`)
      .set("Host", adminHost)
      .set("Origin", adminOrigin)
      .set("X-CSRF-Token", csrfToken)
      .send(body);
  expect((await send(at(3, "2026-11-30T10:00:00.000Z"))).status).toBe(204);
  expect((await open()).reading).toEqual(here);
  const later = at(40, "2026-12-02T10:00:00.000Z");
  await send(later);
  const library = await admin.get("/api/offline").set("Host", adminHost);
  expect(library.body.artifacts[0].reading).toEqual(later);
  // A clock that is ahead must not block every later place.
  await send(at(41, "2999-01-01T00:00:00.000Z"));
  await new Promise((resolve) => setTimeout(resolve, 5));
  await send(at(42, new Date().toISOString()));
  expect((await open()).reading.place.at).toBe(42);

  expect((await send(later, crypto.randomUUID())).status).toBe(404);
  expect((await send({ ...later, place: { at: 0, part: 2 } })).status).toBe(
    400,
  );
  expect((await save({ grant: "x".repeat(43), ...here })).status).toBe(404);

  const share = await enableShare(id, true);
  const { content, path } = await setup.exchangeShare(share.url);
  const meta = await content.get(`${path}/meta`).set("Host", contentHost);
  expect(meta.status).toBe(200);
  expect(meta.body).not.toHaveProperty("reading");
  expect(JSON.stringify(meta.body)).not.toContain('"part"');
});
