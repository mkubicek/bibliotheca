import { expect, it } from "vitest";
import request from "supertest";
import {
  adminHost,
  adminOrigin,
  contentHost,
  contentOrigin,
  setupApplication,
} from "./fixtures.js";
import { chapteredEpub, pdf } from "../documents.js";
import type { AppConfig } from "../../src/server/config.js";
import { withoutLibraryLinks } from "../../src/server/library-links.js";

const report =
  "<h1>Rent</h1><p>Rent rose by half. It rose &amp; rose.</p><h1>Staff</h1><p>Two people joined.</p><p>It rose.</p><h1>Notes</h1><p>None.</p><h1>Notes</h1><p>Some.</p>";

async function library() {
  const setup = await setupApplication();
  const { admin, csrfToken } = setup;
  const owner = (url: string) =>
    admin
      .post(url)
      .set("Host", adminHost)
      .set("Origin", adminOrigin)
      .set("X-CSRF-Token", csrfToken);
  const { body } = await owner("/api/tokens").send({ name: "Claude" });
  const call = async (name: string, args: object) => {
    const response = await admin
      .post("/mcp")
      .set("Host", adminHost)
      .set("Authorization", "Bearer " + body.bearerToken)
      .set("Accept", "application/json, text/event-stream")
      .send({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      })
      .expect(200);
    return JSON.parse(
      JSON.parse(response.text.split("data: ")[1]).result.content[0].text,
    );
  };
  return { ...setup, owner, call };
}
const goal = (url: string) =>
  Object.fromEntries(new URL(url).searchParams.entries());

it("links to the passages and sections of a document", async () => {
  const { call, createHtml } = await library();
  const { id } = await createHtml("Report", "report", report);
  const { title, links } = await call("link_to_passages", {
    id,
    places: [
      { quote: "It rose  & rose." },
      { section: "staff" },
      { quote: "It rose" },
      { quote: "Rent fell." },
      { section: "Notes" },
      { section: "Travel" },
      {},
      { quote: "None.", section: "Notes" },
    ],
  });
  expect(title).toBe("Report");
  expect(links[0]).toMatchObject({ section: "Rent" });
  expect(new URL(links[0].url).origin).toBe(adminOrigin);
  expect(goal(links[0].url)).toEqual({ view: id, quote: "It rose & rose." });
  expect(goal(links[1].url).quote).toMatch(/Two people joined\./);
  for (const [index, problem] of [
    /more than once/,
    /not in the text/,
    /Several sections/,
    /no section of this name/,
    /quote or the name/,
  ].entries()) {
    expect(links[index + 2].problem).toMatch(problem);
    expect(links[index + 2].url).toBeUndefined();
  }
  // Of the two, the words are the closer place.
  expect(goal(links[7].url).quote).toBe("None.");
});

it("links to the pages of a PDF, even one without text", async () => {
  const { call } = await library();
  const published = await call("publish", {
    title: "Paper",
    slug: "paper",
    filename: "paper.pdf",
    contentBase64: pdf("First", "", "Third").toString("base64"),
  });
  const { links } = await call("link_to_passages", {
    id: published.id,
    places: [{ section: "Page 2" }, { quote: "Third" }],
  });
  expect(goal(links[0].url)).toEqual({ view: published.id, page: "2" });
  expect(links[1].section).toBe("Page 3");
});

it("keeps links into the library for the owner only", async () => {
  const { application, call, createHtml, owner } = await library();
  const { id } = await createHtml("Report", "report", report);
  const { links } = await call("link_to_passages", {
    id,
    places: [{ quote: "Two people joined." }],
  });
  const published = await call("publish", {
    title: "Summary",
    slug: "summary",
    filename: "summary.md",
    content: `[Staff](${links[0].url}) and [more](https://example.org)`,
  });
  const link = `<a href="${links[0].url.replaceAll("&", "&amp;")}">Staff</a>`;

  const opened = new URL(
    (await owner(`/api/artifacts/${published.id}/preview-grant`)).body.url,
  );
  const content = (url: string) =>
    request(application.app)
      .post(url)
      .set("Host", contentHost)
      .set("Origin", contentOrigin)
      .set("Sec-Fetch-Dest", "iframe");
  const session = await content(`${opened.pathname}/session`).send({
    previewGrant: new URLSearchParams(opened.hash.slice(1)).get("preview"),
  });
  expect(session.body.libraryUrl).toBe(adminOrigin);
  const own = await content(`${opened.pathname}/preview-content`)
    .type("form")
    .send({ grant: session.body.previewGrants.embedded });
  expect(own.text).toContain(link);
  expect(own.text).toContain("<span>more</span>");

  const { share } = (
    await owner(`/api/artifacts/${published.id}/share`).send({
      commentsEnabled: false,
    })
  ).body;
  const shared = new URL(share.url);
  const guest = request.agent(application.app);
  await guest
    .post(`${shared.pathname}/session`)
    .set("Host", contentHost)
    .set("Origin", contentOrigin)
    .send({ token: new URLSearchParams(shared.hash.slice(1)).get("t") })
    .expect(204);
  const meta = await guest
    .get(`${shared.pathname}/meta`)
    .set("Host", contentHost);
  expect(meta.body.artifact.title).toBe("Summary");
  expect(JSON.stringify(meta.body)).not.toContain(adminOrigin);
  const theirs = await guest
    .get(`${shared.pathname}/content`)
    .set("Host", contentHost)
    .set("Sec-Fetch-Dest", "iframe")
    .expect(200);
  expect(theirs.text).toContain("<span>Staff</span>");
  expect(theirs.text).not.toContain(adminOrigin);
});

it("takes the address of a link out of every file a guest gets", async () => {
  const { application, owner, enableShare, exchangeShare } = await library();
  const address = `${adminOrigin}/?view=1&quote=Two+people`;
  const file = (link: string) =>
    Buffer.from(
      `<p>Gr\u00fcezi \u{1f44b}</p>\r\n<a href="${link}">Staff</a>\n<a href='${link}'>Two</a> (${link}) ${adminOrigin}`,
    );
  for (const [filename, mimeType] of [
    ["page.html", "text/html"],
    ["page.md", "text/markdown"],
  ]) {
    const { body } = await owner("/api/artifacts")
      .field("title", filename)
      .field("slug", filename.replace(".", "-"))
      .attach("file", file(address), { filename, contentType: mimeType })
      .expect(201);
    const { id } = body.artifact;
    const { url } = await enableShare(id, false);
    const { content, path } = await exchangeShare(url);
    const download = await content
      .get(`${path}/download`)
      .set("Host", contentHost)
      .responseType("blob")
      .expect(200);
    // As long as before: a PDF names the places of its parts by their bytes.
    expect(download.body).toEqual(file("#".padEnd(address.length)));
    const page = await content
      .get(`${path}/content`)
      .set("Host", contentHost)
      .set("Sec-Fetch-Dest", "iframe")
      .expect(200);
    expect(page.text).toContain("Staff");
    expect(page.text).not.toContain("Two+people");
    // The owner's own copy stays what it was.
    const { artifacts } = application;
    expect(
      await artifacts.readArtifactFile(artifacts.getArtifact(id)!),
    ).toEqual(file(address));
  }
  // A ZIP file with other bytes in it could not be opened any more.
  const book = Buffer.concat([chapteredEpub("nav"), Buffer.from(address)]);
  const config = { adminOrigin: new URL(adminOrigin) } as AppConfig;
  expect(withoutLibraryLinks(book, "epub", config)).toBe(book);
});
