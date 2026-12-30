import { it, expect } from "vitest";
import { viewers } from "../../src/server/documents/index.js";
import { docx, epub, pdf } from "../documents.js";
it("reads EPUB spine order without importing executable markup or resource URLs", async () => {
  const html = await viewers.epub.preview(epub);
  expect(html).toMatch(/First &amp; foremost.*Final chapter/);
  expect(html).not.toMatch(/bad|script|onclick|tracker/);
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
