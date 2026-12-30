import { it, expect } from "vitest";
import { viewers } from "../../src/server/documents/index.js";
import { chapteredEpub, docx, epub, pdf } from "../documents.js";
it("reads EPUB spine order without importing executable markup or resource URLs", async () => {
  const html = await viewers.epub.preview(epub);
  expect(html).toMatch(/First &amp; foremost.*Final chapter/);
  expect(html).not.toMatch(/bad|onclick|tracker/);
  // The one script is the reader's own, outside the book's text.
  expect(html.match(/<script/g)).toHaveLength(1);
  expect(html.slice(0, html.indexOf("</main>"))).not.toContain("script");
  // The picture-only cover adds no blank page, only the two chapters do.
  expect(html.match(/<hr>/g)).toHaveLength(1);
});
it("extracts Word body text and rejects mismatched, malformed or truncated archives", async () => {
  expect(await viewers.docx.preview(docx)).toContain(
    "<p>Selectable annotation text</p>",
  );
  expect(await viewers.epub.validate(docx)).toBe(false);
  expect(await viewers.docx.validate(epub)).toBe(false);
  expect(await viewers.docx.validate(docx.subarray(0, 40))).toBe(false);
  expect(await viewers.pdf.validate(epub)).toBe(false);
});
it("gives the text a reader can select, for every document format", async () => {
  expect(await viewers.docx.text(docx)).toBe("Selectable annotation text\n");
  expect(await viewers.epub.text(epub)).toMatch(
    /First & foremost[^<]*Final chapter/,
  );
  expect(await viewers.pdf.text(pdf("Page one", "Page two"))).toBe(
    "Page one\nPage two",
  );
  expect(await viewers.pdf.text(Buffer.from("%PDF-1.4 broken %%EOF"))).toBe("");
});

it.each(["nav", "ncx"] as const)(
  "lists an EPUB's chapters from its %s contents",
  async (form) => {
    const html = await viewers.epub.preview(chapteredEpub(form));
    const links = [
      ...html.matchAll(/<li class="d(\d)"><a href="#(\w+)">(.*?)<\/a>/g),
    ];
    expect(links.map(([, depth, , title]) => depth + " " + title)).toEqual([
      "1 The start",
      "2 Turning point",
      "1 The end",
    ]);
    // Each leads to a place that exists, the second inside a chapter.
    for (const [, , anchor] of links) expect(html).toContain(`id="${anchor}"`);
    expect(links[1][2]).toMatch(/^a\d+$/);
  },
);

it("lists chapter headings when an EPUB names no contents", async () => {
  const html = await viewers.epub.preview(chapteredEpub("none"));
  expect(html).toContain('<a href="#s2">Beginnings</a>');
  expect(html).toContain('<a href="#s3">Endings</a>');
});

it("shows an EPUB's own pictures and nothing from outside it", async () => {
  const book = chapteredEpub("nav");
  const html = await viewers.epub.preview(book);
  // The cover, the figure and the drawing; not the remote address or the page
  // that calls itself a picture. A drawing is only ever an image, so what it
  // holds never becomes part of the page.
  expect(html.match(/<img [^>]*src="data:image\/png;base64,/g)).toHaveLength(2);
  expect(
    html.match(/<img [^>]*src="data:image\/svg\+xml;base64,/g),
  ).toHaveLength(1);
  expect(html.match(/<img /g)).toHaveLength(3);
  expect(html).toContain('alt="A &quot;small&quot; figure &gt; here"');
  expect(html).not.toMatch(/example\.org|onload/);
  // Pictures and contents are not part of the text that comments quote.
  const text = await viewers.epub.text(book);
  expect(text).not.toMatch(/data:image|small|Turning point/);
  expect(text).toMatch(/^\s*Beginnings/);
});

it("keeps a formula typesettable and leaves out its source", async () => {
  const book = chapteredEpub("nav");
  const html = await viewers.epub.preview(book);
  expect(html).toContain(
    '<math display="block"><semantics><msup><mi>x</mi><mn>2</mn></msup></semantics></math>',
  );
  expect(html).not.toMatch(/x\^\{2\}|onclick/);
  expect(await viewers.epub.text(book)).toContain("Where x2 grows.");
});
