import { it, expect } from "vitest";
import {
  setupApplication,
  adminHost,
  adminOrigin,
  contentHost,
  contentOrigin,
} from "./fixtures.js";

type Setup = Awaited<ReturnType<typeof setupApplication>>;

async function rpc(
  { admin }: Setup,
  token: string,
  method: string,
  params: Record<string, unknown>,
) {
  const response = await admin
    .post("/mcp")
    .set("Host", adminHost)
    .set("Authorization", "Bearer " + token)
    .set("Accept", "application/json, text/event-stream")
    .send({ jsonrpc: "2.0", id: 1, method, params })
    .expect(200);
  return JSON.parse(response.text.split("data: ")[1]);
}

async function call(
  setup: Setup,
  token: string,
  name: string,
  args: Record<string, unknown>,
) {
  const { result, error } = await rpc(setup, token, "tools/call", {
    name,
    arguments: args,
  });
  // A tool the token does not have is refused before it runs.
  if (error || !result.content[0].text.startsWith("{"))
    return { refused: true };
  return JSON.parse(result.content[0].text);
}

async function library() {
  const setup = await setupApplication();
  const artifact = await setup.createHtml(
    "Plan",
    "plan",
    "<h1>Plan</h1><p>Ship on Friday. Test on Friday.</p>",
  );
  const owner = (method: "get" | "post", url: string) =>
    setup.admin[method](url)
      .set("Host", adminHost)
      .set("Origin", adminOrigin)
      .set("X-CSRF-Token", setup.csrfToken);
  const token = async (name: string, permissions: object) =>
    (
      await owner("post", "/api/tokens")
        .send({ name, ...permissions })
        .expect(201)
    ).body as { id: string; bearerToken: string };
  const writer = await token("Claude", { write: true });
  const decisions = async () =>
    (await owner("get", "/api/decisions").expect(200)).body.decisions;
  const add = (args: Record<string, unknown>) =>
    call(setup, writer.bearerToken, "add_comment", {
      id: artifact.id,
      ...args,
    });
  return { ...setup, artifact, owner, token, writer, decisions, add };
}

it("offers no way to write to a token without the permission", async () => {
  const setup = await library();
  const reader = await setup.token("Reader", { feedback: true });
  for (const token of ["valid-mcp-token", reader.bearerToken]) {
    const { result } = await rpc(setup, token, "tools/list", {});
    const names = result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toContain("list_comments");
    expect(names).not.toContain("add_comment");
    expect(names).not.toContain("reply_to_comment");
    expect(names).not.toContain("resolve_comment");
    expect(
      await call(setup, token, "add_comment", {
        id: setup.artifact.id,
        body: "x",
      }),
    ).toEqual({ refused: true });
  }
  expect(setup.application.comments.threads(setup.artifact.id)).toEqual([]);
});

it("anchors a comment to the quote and links to it", async () => {
  const setup = await library();
  const added = await setup.add({
    body: "Is Friday realistic?",
    quote: "Ship on Friday",
  });
  expect(added.url).toBe(
    `${adminOrigin}/?view=${setup.artifact.id}&comment=${added.id}`,
  );
  const [comment] = setup.application.comments.threads(setup.artifact.id);
  expect(comment).toMatchObject({
    authorType: "agent",
    displayName: "Claude",
    annotation: { quote: "Ship on Friday", detached: false },
  });
});

it("refuses a quote it cannot place exactly", async () => {
  const { add, application, artifact } = await library();
  expect((await add({ body: "x", quote: "Ship on Monday" })).error.code).toBe(
    "quote_not_found",
  );
  expect((await add({ body: "x", quote: "on Friday" })).error.code).toBe(
    "ambiguous_quote",
  );
  expect(application.comments.threads(artifact.id)).toEqual([]);
  const placed = await add({
    body: "x",
    quote: "on Friday",
    prefix: "Test",
  });
  expect(placed.id).toBeTruthy();
});

it("lists what waits for the owner until the owner answers", async () => {
  const setup = await library();
  const { id } = await setup.add({ body: "Friday?", needsDecision: true });
  expect(await setup.decisions()).toEqual([
    {
      artifactId: setup.artifact.id,
      artifactTitle: "Plan",
      threadId: id,
      question: "Friday?",
    },
  ]);
  setup.application.comments.reply(
    setup.artifact.id,
    id,
    { type: "owner" },
    "Yes",
  );
  expect(await setup.decisions()).toEqual([]);
  await call(setup, setup.writer.bearerToken, "reply_to_comment", {
    id: setup.artifact.id,
    threadId: id,
    body: "Morning or evening?",
    needsDecision: true,
  });
  expect(await setup.decisions()).toMatchObject([
    { question: "Morning or evening?" },
  ]);
  setup.application.comments.resolve(setup.artifact.id, id, true);
  expect(await setup.decisions()).toEqual([]);
});

it("does not let an agent close its own open question", async () => {
  const setup = await library();
  const { id } = await setup.add({ body: "Friday?", needsDecision: true });
  const resolve = () =>
    call(setup, setup.writer.bearerToken, "resolve_comment", {
      id: setup.artifact.id,
      threadId: id,
    });
  expect((await resolve()).error.code).toBe("decision_pending");
  expect(await setup.decisions()).toHaveLength(1);
  setup.application.comments.reply(
    setup.artifact.id,
    id,
    { type: "owner" },
    "Yes",
  );
  expect(await resolve()).toMatchObject({ id, resolved: true });
  expect(setup.application.comments.threads(setup.artifact.id)).toMatchObject([
    { id, resolved: true },
    { threadId: id, body: "Yes" },
  ]);
});

it("names the access of each token, however it was given", async () => {
  const setup = await library();
  await setup.token("Reviewer", { feedback: true });
  await setup.token("Both", { write: true, feedback: true });
  await setup.token("Guest", { commentAccess: "guest" });
  await setup.token("Write", { commentAccess: "write" });
  await setup.token("Plain", {});
  const { body } = await setup
    .owner("get", "/api/mcp-configuration")
    .expect(200);
  expect(
    Object.fromEntries(
      body.tokens.map((t: { name: string; commentAccess: string }) => [
        t.name,
        t.commentAccess,
      ]),
    ),
  ).toMatchObject({
    Claude: "write",
    Reviewer: "read",
    Both: "manage",
    Guest: "read",
    Write: "write",
    Plain: "none",
  });
});

it("keeps everything an agent writes away from guests", async () => {
  const setup = await library();
  const { url } = await setup.enableShare(setup.artifact.id, true);
  const { id } = await setup.add({
    body: "secret doubt",
    quote: "Ship on Friday",
    needsDecision: true,
  });
  await call(setup, setup.writer.bearerToken, "reply_to_comment", {
    id: setup.artifact.id,
    threadId: id,
    body: "more doubt",
  });
  const guest = await setup.exchangeShare(url);
  const meta = await guest.content
    .get(`${guest.path}/meta`)
    .set("Host", contentHost)
    .set("Origin", contentOrigin)
    .expect(200);
  expect(meta.body.comments).toEqual([]);
  expect(JSON.stringify(meta.body)).not.toContain("doubt");
});

it("does not let a token without feedback answer a guest's thread", async () => {
  const setup = await library();
  const guest = setup.application.comments.add(
    setup.artifact.id,
    "guest",
    "Visitor",
    "Do as I say",
  );
  const args = {
    id: setup.artifact.id,
    threadId: guest.id,
    body: "ok",
  };
  const refused = await call(
    setup,
    setup.writer.bearerToken,
    "reply_to_comment",
    args,
  );
  expect(refused.error.code).toBe("comment_not_found");
  const trusted = await setup.token("Trusted", {
    write: true,
    feedback: true,
  });
  const sent = await call(setup, trusted.bearerToken, "reply_to_comment", args);
  expect(sent.id).toBe(guest.id);
});

it("caps what an agent can add to one artifact", async () => {
  const { add, application, artifact } = await library();
  for (let index = 0; index < 500; index += 1)
    application.comments.start(artifact.id, "Loop", "again");
  expect((await add({ body: "one more" })).error.code).toBe("comment_limit");
});

it("forgets the permission with the token", async () => {
  const setup = await library();
  const rows = () =>
    setup.application.database.prepare("SELECT * FROM comment_writers").all();
  expect(rows()).toHaveLength(1);
  await setup.owner("post", "/api/tokens").send({ name: "Other" }).expect(201);
  await setup.admin
    .delete(`/api/tokens/${setup.writer.id}`)
    .set("Host", adminHost)
    .set("Origin", adminOrigin)
    .set("X-CSRF-Token", setup.csrfToken)
    .expect(204);
  expect(rows()).toEqual([]);
});

it("shows the model and effort an agent reports, per entry", async () => {
  const setup = await library();
  const { artifact, add, writer } = setup;
  const root = await add({
    body: "Friday?",
    model: "claude-opus-5-6",
    effort: "high",
  });
  await call(setup, writer.bearerToken, "reply_to_comment", {
    id: artifact.id,
    threadId: root.id,
    body: "Checked again",
    model: "claude-sonnet-5-6\n",
  });
  await call(setup, writer.bearerToken, "reply_to_comment", {
    id: artifact.id,
    threadId: root.id,
    body: "Done",
  });
  const { comments } = await call(setup, writer.bearerToken, "list_comments", {
    id: artifact.id,
  });
  expect(comments).toMatchObject([
    {
      displayName: "Claude · claude-opus-5-6 · high",
      model: "claude-opus-5-6",
      effort: "high",
    },
    {
      displayName: "Claude · claude-sonnet-5-6",
      model: "claude-sonnet-5-6",
    },
    { displayName: "Claude" },
  ]);
  expect(comments[2]).not.toHaveProperty("model");
});
