import { expect, it } from "vitest";
import request from "supertest";
import {
  adminHost,
  adminOrigin,
  contentHost,
  contentOrigin,
  setupApplication,
} from "./fixtures.js";

const report =
  "<h1>Rent</h1><p>Rent rose by half.</p><h1>Staff</h1><p>Two people joined.</p><p>One left.</p>";
const pyramid = {
  question: "Why did costs rise?",
  answer: "Costs doubled because rent and staff grew.",
  points: [
    {
      text: "Rent grew by half.",
      sources: [{ quote: "Rent rose by half." }],
    },
    {
      text: "The team grew.",
      sources: [{ quote: "Two people joined." }],
      points: [{ text: "One person left.", sources: [{ quote: "One left." }] }],
    },
  ],
};

async function library() {
  const setup = await setupApplication();
  const { admin, csrfToken } = setup;
  const artifact = await setup.createHtml("Report", "report", report);
  const owner = (method: "get" | "post", url: string) =>
    admin[method](url)
      .set("Host", adminHost)
      .set("Origin", adminOrigin)
      .set("X-CSRF-Token", csrfToken);
  const token = async (commentAccess: string) =>
    (
      await owner("post", "/api/tokens")
        .send({ name: "Claude", commentAccess })
        .expect(201)
    ).body.bearerToken as string;
  const rpc = async (bearer: string, method: string, params: object) => {
    const response = await admin
      .post("/mcp")
      .set("Host", adminHost)
      .set("Authorization", "Bearer " + bearer)
      .set("Accept", "application/json, text/event-stream")
      .send({ jsonrpc: "2.0", id: 1, method, params })
      .expect(200);
    return JSON.parse(response.text.split("data: ")[1]);
  };
  const writer = await token("write");
  const call = async (name: string, args: object, bearer = writer) => {
    const { result } = await rpc(bearer, "tools/call", {
      name,
      arguments: { id: artifact.id, ...args },
    });
    return JSON.parse(result.content[0].text);
  };
  const save = (args = {}) =>
    call("save_summary", { revision: 1, ...pyramid, ...args });
  const replace = (html: string) =>
    call("replace", {
      content: html,
      expectedRevision: setup.application.artifacts.getArtifact(artifact.id)!
        .revision,
    });
  /** What the preview is sent when the owner opens the artifact. */
  const open = async () => {
    const { body } = await owner(
      "post",
      `/api/artifacts/${artifact.id}/preview-grant`,
    );
    const url = new URL(body.url);
    const session = await request(setup.application.app)
      .post(`${url.pathname}/session`)
      .set("Host", contentHost)
      .set("Origin", contentOrigin)
      .send({ previewGrant: url.hash.slice("#preview=".length) });
    return { path: url.pathname, ...session.body };
  };
  return { ...setup, artifact, owner, token, rpc, call, save, replace, open };
}

it("tells an agent which part of a long document each chapter is in", async () => {
  const setup = await library();
  await setup.replace(
    Array.from(
      { length: 12 },
      (_, i) =>
        `<h1>Chapter ${i + 1}</h1><p>${`Sentence of chapter ${i + 1}. `.repeat(400)}</p>`,
    ).join(""),
  );
  const first = await setup.call("read_document", {});
  expect(first.parts).toBeGreaterThan(2);
  expect(JSON.stringify(first).length).toBeLessThan(50_000);
  const { part } = first.contents.find(({ starts }: { starts: string[] }) =>
    starts.includes("Chapter 9"),
  );
  const there = await setup.call("read_document", { part });
  expect(there.contents).toBeUndefined();
  expect(
    there.sections.some(
      ({ section, text }: { section: string; text: string }) =>
        section === "Chapter 9" && text.includes("Sentence of chapter 9."),
    ),
  ).toBe(true);
});

it("gives an agent the text by section and keeps what it concludes", async () => {
  const setup = await library();
  expect(await setup.call("get_summary", {})).toEqual({
    summary: null,
    currentRevision: 1,
  });
  expect(await setup.call("read_document", {})).toEqual({
    title: "Report",
    revision: 1,
    part: 1,
    parts: 1,
    sections: [
      { section: "Rent", text: "Rent Rent rose by half." },
      { section: "Staff", text: "Staff Two people joined. One left." },
    ],
  });
  expect((await setup.call("read_document", { part: 2 })).error.code).toBe(
    "part_not_found",
  );

  const saved = await setup.save({ model: "claude-opus-5-6" });
  expect(saved).toEqual({
    saved: true,
    replaced: false,
    url: `${adminOrigin}/?view=${setup.artifact.id}&summary=1`,
  });
  const { summary } = await setup.call("get_summary", {});
  expect(summary).toMatchObject({
    question: pyramid.question,
    answer: pyramid.answer,
    revision: 1,
    author: "Claude · claude-opus-5-6",
  });
  expect(summary.points[1]).toEqual({
    text: "The team grew.",
    sources: [
      { section: "Staff", quote: "Two people joined.", detached: false },
    ],
    points: [
      {
        text: "One person left.",
        sources: [{ section: "Staff", quote: "One left.", detached: false }],
      },
    ],
  });

  // The next one takes its place, sources included.
  const again = await setup.save({ points: pyramid.points.slice(0, 1) });
  expect(again.replaced).toBe(true);
  const shown = (await setup.open()).summary;
  expect(shown.points).toHaveLength(1);
  expect(Object.keys(shown.sources)).toEqual(shown.points[0].sources);
});

it("saves nothing unless every quote is in the document", async () => {
  const setup = await library();
  const { error } = await setup.save({
    points: [
      { text: "Rent fell.", sources: [{ quote: "Rent fell by half." }] },
      {
        text: "Fine.",
        sources: [{ quote: "Two people joined." }],
        points: [
          { text: "Unclear.", sources: [{ quote: "o" }] },
          { text: "Both.", sources: [{ quote: "half. Staff" }] },
        ],
      },
    ],
  });
  expect(error.code).toBe("quotes_not_placed");
  expect(
    error.quotes.map((q: { point: string; problem: string }) => [
      q.point,
      q.problem.split(".")[0],
    ]),
  ).toEqual([
    ["1", "This is not in the text"],
    ["2.1", "This occurs more than once"],
    ["2.2", "This runs across two sections or pages"],
  ]);
  expect((await setup.save({ revision: 2 })).error.code).toBe(
    "revision_conflict",
  );
  expect((await setup.call("get_summary", {})).summary).toBeNull();
});

it("follows its passages into a new version and says what is gone", async () => {
  const setup = await library();
  await setup.save();
  await setup.replace(
    "<h1>Foreword</h1><p>Read this first.</p>" +
      report
        .replace("<h1>Staff</h1>", "<h1>People</h1>")
        .replace("One left.", "Nobody left."),
  );
  const { summary, currentRevision } = await setup.call("get_summary", {});
  expect([summary.revision, currentRevision]).toEqual([1, 2]);
  expect(summary.points[0].sources[0]).toEqual({
    section: "Rent",
    quote: "Rent rose by half.",
    detached: false,
  });
  expect(summary.points[1].sources[0].section).toBe("People");
  expect(summary.points[1].points[0].sources[0].detached).toBe(true);
});

it("keeps a summary only for the version and as long as the artifact it is of", async () => {
  const { application, artifact, save, replace } = await library();
  const { artifacts, summaries, places, database } = application;
  await save();
  places.save(artifact.id, {
    place: { at: 2, part: 0 },
    readAt: new Date().toISOString(),
  });
  // Read before a new version arrived, and saved after it.
  const read = artifacts.getArtifact(artifact.id)!;
  await replace(report + "<p>New.</p>");
  const late = () =>
    summaries.save(
      read,
      [{ title: "Rent", text: "Rent fell." }],
      {
        answer: "Late",
        points: [{ text: "Late", sources: [{ quote: "Rent fell." }] }],
      },
      { name: "Claude" },
    );
  expect(late).toThrow(/changed meanwhile/);
  expect(summaries.get(read)?.answer).toBe(pyramid.answer);

  await artifacts.deleteArtifact(artifact.id);
  for (const table of ["summaries", "summary_sources", "reading_places"])
    expect(database.prepare(`SELECT * FROM ${table}`).all()).toEqual([]);
});

it("shows a summary to the owner and never to a guest", async () => {
  const setup = await library();
  await setup.save();
  const marker = "Costs doubled because";
  const listed = await setup.owner("get", "/api/artifacts");
  expect(listed.body.artifacts[0].summarized).toBe(true);
  const kept = await setup.owner("get", "/api/offline");
  expect(kept.body.artifacts[0].summary.answer).toContain(marker);

  const { url } = await setup.enableShare(setup.artifact.id, true);
  const { content, path } = await setup.exchangeShare(url);
  for (const page of ["/meta", "/content", ""]) {
    const response = await content
      .get(path + page)
      .set("Host", contentHost)
      .set("Sec-Fetch-Dest", page === "/content" ? "iframe" : "document");
    expect(response.status).toBe(200);
    expect(response.text).not.toContain(marker);
    if (page === "/meta") expect(response.body).not.toHaveProperty("summary");
  }

  const { previewGrants, summary } = await setup.open();
  expect(summary.answer).toContain(marker);
  const remove = (grant: string, createdAt = summary.createdAt) =>
    request(setup.application.app)
      .post(`${path}/owner-summary`)
      .set("Host", contentHost)
      .set("Origin", contentOrigin)
      .send({ action: "delete", grant, createdAt });
  await remove("x".repeat(43)).expect(404);
  // An agent saved another one while the owner still saw this one.
  const { annotation } = previewGrants;
  await remove(annotation, "2020-01-01T00:00:00.000Z").expect(409);
  expect((await setup.open()).summary).not.toBeNull();
  await remove(previewGrants.annotation).expect(204);
  expect((await setup.open()).summary).toBeNull();
});

it("lets only a token that may write save one, and says what each tool does", async () => {
  const setup = await library();
  const tools = async (bearer: string) =>
    (await setup.rpc(bearer, "tools/list", {})).result.tools as {
      name: string;
      annotations: object;
      inputSchema: object;
    }[];
  const reader = await setup.token("read");
  const names = (await tools(reader)).map(({ name }) => name);
  expect(names).toEqual(
    expect.arrayContaining(["read_document", "get_summary"]),
  );
  expect(names).not.toContain("save_summary");

  const save = (await tools(await setup.token("manage"))).find(
    ({ name }) => name === "save_summary",
  )!;
  expect(save.annotations).toEqual({
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  });
  // Several clients cannot follow a schema that refers to itself.
  expect(JSON.stringify(save.inputSchema)).not.toContain("$ref");
});
