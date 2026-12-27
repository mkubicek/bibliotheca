import { it, expect } from "vitest";
import request from "supertest";
import {
  setupApplication,
  adminHost,
  adminOrigin,
  contentHost,
  contentOrigin,
} from "./fixtures.js";

async function library() {
  const setup = await setupApplication();
  const artifact = await setup.createHtml("Plan", "plan", "<p>Ship Friday</p>");
  const { url } = await setup.enableShare(artifact.id, true);
  const comments = setup.application.comments;
  const owner = comments.add(artifact.id, "owner", "Owner", "Is it firm?", {
    quote: "Ship Friday",
    prefix: "",
    suffix: "",
  });

  // What the preview does: a one-time grant opens an owner session there.
  async function preview() {
    const grant = await setup.admin
      .post(`/api/artifacts/${artifact.id}/preview-grant`)
      .set("Host", adminHost)
      .set("Origin", adminOrigin)
      .set("X-CSRF-Token", setup.csrfToken)
      .expect(201);
    const link = new URL(grant.body.url);
    const browser = request.agent(setup.application.app);
    const session = await browser
      .post(`${link.pathname}/session`)
      .set("Host", contentHost)
      .set("Origin", contentOrigin)
      .send({
        previewGrant: new URLSearchParams(link.hash.slice(1)).get("preview"),
      })
      .expect(200);
    const act = (body: Record<string, unknown>) =>
      browser
        .post(`${link.pathname}/owner-threads`)
        .set("Host", contentHost)
        .set("Origin", contentOrigin)
        .send({ grant: session.body.previewGrants.annotation, ...body });
    const meta = () =>
      browser.get(`${link.pathname}/meta`).set("Host", contentHost);
    return { browser, session, act, meta, path: link.pathname };
  }

  async function guestSees() {
    const guest = await setup.exchangeShare(url);
    const meta = await guest.content
      .get(`${guest.path}/meta`)
      .set("Host", contentHost)
      .expect(200);
    return { guest, bodies: meta.body.comments.map((c: Body) => c.body) };
  }

  return { ...setup, artifact, comments, owner, preview, guestSees, url };
}
type Body = { body: string };

it("lets the owner reply, resolve and reopen from the preview", async () => {
  const { preview, owner } = await library();
  const { act, meta } = await preview();
  const replied = await act({
    action: "reply",
    threadId: owner.id,
    body: "Yes, firm",
  }).expect(200);
  expect(replied.body.comments).toMatchObject([
    { id: owner.id, threadId: owner.id, resolved: false },
    { threadId: owner.id, body: "Yes, firm", authorType: "owner" },
  ]);
  await act({ action: "resolve", threadId: owner.id, resolved: true }).expect(
    200,
  );
  const after = await meta().expect(200);
  expect(after.body.comments[0].resolved).toBe(true);
  const reopened = await act({
    action: "resolve",
    threadId: owner.id,
    resolved: false,
  }).expect(200);
  expect(reopened.body.comments[0].resolved).toBe(false);
  const reply = reopened.body.comments[1];
  const deleted = await act({ action: "delete", entryId: reply.id }).expect(
    200,
  );
  expect(deleted.body.comments).toHaveLength(1);
});

it("never shows a guest a reply or an agent's note", async () => {
  const { preview, guestSees, owner, comments, artifact } = await library();
  const { act } = await preview();
  await act({
    action: "reply",
    threadId: owner.id,
    body: "private reply",
  }).expect(200);
  comments.start(artifact.id, "Agent", "private note", {
    quote: "Friday",
    prefix: "",
    suffix: "",
  });
  comments.reply(artifact.id, owner.id, { type: "agent" }, "agent reply");
  const { bodies } = await guestSees();
  // The owner's own comment stays visible, as before.
  expect(bodies).toEqual(["Is it firm?"]);
});

it("gives guests no way to act on a thread", async () => {
  const { preview, guestSees, owner } = await library();
  const { guest } = await guestSees();
  const { session } = await preview();
  const attempt = (grant: string, path = guest.path) =>
    guest.content
      .post(`${path}/owner-threads`)
      .set("Host", contentHost)
      .set("Origin", contentOrigin)
      .send({ grant, action: "reply", threadId: owner.id, body: "x" });
  await attempt("not-a-real-grant-but-long-enough").expect(404);
  // Even a real grant is refused from another site.
  await attempt(session.body.previewGrants.annotation)
    .set("Origin", "https://evil.example.com")
    .expect(403);
});

it("removes replies with the comment that began the thread", async () => {
  const { comments, owner, artifact, application } = await library();
  comments.reply(artifact.id, owner.id, { type: "owner" }, "reply");
  comments.delete(owner.id);
  expect(comments.threads(artifact.id)).toEqual([]);
  expect(
    application.database.prepare("SELECT * FROM thread_entries").all(),
  ).toEqual([]);
});

it("refuses a thread of another artifact", async () => {
  const { comments, owner, createHtml } = await library();
  const other = await createHtml("Other", "other");
  expect(() =>
    comments.reply(other.id, owner.id, { type: "owner" }, "x"),
  ).toThrow("Comment not found");
  expect(() => comments.deleteEntry(other.id, owner.id)).toThrow(
    "Comment not found",
  );
});

it("moves an agent's note to a new revision with its text", async () => {
  const { comments, artifact, admin, csrfToken } = await library();
  comments.start(artifact.id, "Agent", "check", {
    quote: "Ship Friday",
    prefix: "",
    suffix: "",
  });
  await admin
    .post(`/api/artifacts/${artifact.id}/replace`)
    .set("Host", adminHost)
    .set("Origin", adminOrigin)
    .set("X-CSRF-Token", csrfToken)
    .attach("file", Buffer.from("<h1>Plan</h1><p>Ship Friday</p>"), {
      filename: "plan.html",
    })
    .expect(200);
  const note = comments.threads(artifact.id).find((c) => c.body === "check")!;
  expect(note.annotation?.detached).toBe(false);
});

it("leaves a guest's thread out for a token without the feedback permission", async () => {
  const { comments, artifact, admin, owner } = await library();
  const guest = comments.add(artifact.id, "guest", "Visitor", "guest words");
  comments.reply(artifact.id, guest.id, { type: "owner" }, "about the guest");
  comments.reply(artifact.id, owner.id, { type: "owner" }, "about mine");
  const response = await admin
    .post("/mcp")
    .set("Host", adminHost)
    .set("Authorization", "Bearer valid-mcp-token")
    .set("Accept", "application/json, text/event-stream")
    .send({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "list_comments", arguments: {} },
    })
    .expect(200);
  const { result } = JSON.parse(response.text.split("data: ")[1]);
  const { comments: seen } = JSON.parse(result.content[0].text);
  expect(seen.map((c: Body) => c.body)).toEqual(["Is it firm?", "about mine"]);
});

it("tells the library what deleting a comment would take with it", async () => {
  const { admin, artifact, comments, owner } = await library();
  const listed = async () =>
    (await admin.get(`/api/artifacts/${artifact.id}`).set("Host", adminHost))
      .body.comments;
  expect(await listed()).toMatchObject([{ id: owner.id, replies: 0 }]);
  comments.reply(artifact.id, owner.id, { type: "owner" }, "Privately: no");
  comments.reply(artifact.id, owner.id, { type: "owner" }, "Ask on Monday");
  expect(await listed()).toMatchObject([{ id: owner.id, replies: 2 }]);
});

it("says when deleting a comment would drop an agent's question", async () => {
  const { admin, artifact, comments, owner } = await library();
  comments.reply(
    artifact.id,
    owner.id,
    { type: "agent", name: "Agent" },
    "Should I move it?",
    true,
  );
  const { body } = await admin
    .get(`/api/artifacts/${artifact.id}`)
    .set("Host", adminHost);
  expect(body.comments).toMatchObject([{ replies: 1, needsDecision: true }]);
});
