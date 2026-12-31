import { it, expect } from "vitest";
import request from "supertest";
import {
  adminHost,
  adminOrigin,
  contentHost,
  contentOrigin,
  setupApplication,
} from "./fixtures.js";

it("gives only the owner what the installed app saves", async () => {
  const { application, admin, csrfToken, createHtml } =
    await setupApplication();
  const { id } = await createHtml("Chart", "chart", "<p>Figures</p>");
  await admin
    .post(`/api/artifacts/${id}/comments`)
    .set("Host", adminHost)
    .set("Origin", adminOrigin)
    .set("X-CSRF-Token", csrfToken)
    .send({ body: "Check this" });
  application.comments.start(id, "Agent", "A private note");
  const get = (path: string) => admin.get(path).set("Host", adminHost);

  const library = (await get("/api/offline")).body;
  expect(library.frameUrl).toBe(`${contentOrigin}/offline/`);
  expect(library.artifacts).toHaveLength(1);
  const [{ artifact, comments, threads }] = library.artifacts;
  expect(artifact).toMatchObject({ id, title: "Chart" });
  expect(comments).toHaveLength(1);
  expect(threads.map((thread: { body: string }) => thread.body)).toEqual([
    "Check this",
    "A private note",
  ]);

  const path = `/api/artifacts/${id}/document`;
  const document = await get(path);
  // Never a page on the library's own origin.
  expect(document.type).toBe("application/json");
  expect(document.body.html).toContain("<p>Figures</p>");
  expect(document.body.html).toContain("bibliotheca:selection");
  const { hash } = document.body;
  expect((await get(`${path}?have=${hash}`)).body).toEqual({ hash });
  expect((await get(`${path}?have=other`)).body.html).toBeTruthy();
  expect((await get("/api/artifacts/unknown/document")).status).toBe(404);

  for (const url of ["/api/offline", path]) {
    const guest = await request(application.app)
      .get(url)
      .set("Host", adminHost);
    expect(guest.status).toBe(401);
    const content = await admin.get(url).set("Host", contentHost);
    expect(content.status).toBe(404);
  }
});

it("saves an image as a page of its own", async () => {
  const { admin, csrfToken } = await setupApplication();
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  const created = await admin
    .post("/api/artifacts")
    .set("Host", adminHost)
    .set("Origin", adminOrigin)
    .set("X-CSRF-Token", csrfToken)
    .field("title", "Dot")
    .field("slug", "dot")
    .attach("file", png, { filename: "dot.png", contentType: "image/png" });
  const { body } = await admin
    .get(`/api/artifacts/${created.body.artifact.id}/document`)
    .set("Host", adminHost);
  expect(body.html).toContain(
    `src="data:image/png;base64,${png.toString("base64")}"`,
  );
});

it("shows saved documents on the content origin only, and lets them reach nothing", async () => {
  const { application } = await setupApplication();
  const get = (path: string, host = contentHost) =>
    request(application.app).get(path).set("Host", host);
  const frame = await get("/offline/");
  expect(frame.status).toBe(200);
  const policy = frame.headers["content-security-policy"];
  for (const rule of [
    "default-src 'none'",
    "connect-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    `frame-ancestors ${adminOrigin}`,
  ])
    expect(policy.split("; ")).toContain(rule);
  expect(frame.text).toContain(`["${adminOrigin}"].includes(event.origin)`);
  const worker = await get("/offline/worker.js");
  expect(worker.type).toMatch(/javascript/);
  expect(worker.headers["cache-control"]).toBe("no-store");
});

it("saves nothing where artifacts have no origin of their own", async () => {
  const { admin } = await setupApplication({
    contentOrigin: new URL(adminOrigin),
  });
  const { body } = await admin.get("/api/offline").set("Host", adminHost);
  expect(body.frameUrl).toBeNull();
});

it("takes what was written without a connection, once and on its own revision", async () => {
  const { application, admin, csrfToken, createHtml } =
    await setupApplication();
  const { id } = await createHtml("Plan", "plan", "<p>We ship on Friday.</p>");
  const post = (path: string) =>
    admin
      .post(`/api/artifacts/${id}/${path}`)
      .set("Host", adminHost)
      .set("Origin", adminOrigin)
      .set("X-CSRF-Token", csrfToken);
  const replace = (html: string) =>
    post("replace").attach("file", Buffer.from(html), "plan.html").expect(200);
  const version = application.artifacts.getArtifact(id)!.updatedAt;
  await new Promise((resolve) => setTimeout(resolve, 5));
  await replace("<p>Good news.</p><p>We ship on Friday.</p>");

  const passage = (quote: string) => ({
    id: crypto.randomUUID(),
    body: `About ${quote}`,
    version,
    annotation: { quote, prefix: "", suffix: "" },
  });
  const found = passage("ship on Friday");
  // The answer to the first was lost, so the phone sends it again.
  await post("comments").send(found).expect(201);
  await post("comments").send(found).expect(201);
  // Never in the document: it must not look as if it belonged to this revision.
  const lost = passage("ship on Monday");
  await post("comments").send(lost).expect(201);
  const reply = {
    id: crypto.randomUUID(),
    threadId: found.id,
    body: "It holds",
  };
  await post("comments").send(reply).expect(204);
  await post("comments").send(reply).expect(204);

  const threads = application.comments.threads(id);
  expect(threads.map((each) => each.id).sort()).toEqual(
    [found.id, lost.id, reply.id].sort(),
  );
  const annotation = (id: string) =>
    threads.find((each) => each.id === id)!.annotation!;
  expect(annotation(found.id)).toMatchObject({ detached: false });
  expect(annotation(found.id).prefix).toContain("Good news");
  expect(annotation(lost.id).detached).toBe(true);
  // A reply stays between the owner and their agents.
  expect(application.comments.list(id)).toHaveLength(2);

  await post("comments")
    .send({ ...reply, id: crypto.randomUUID(), threadId: crypto.randomUUID() })
    .expect(404);
});
