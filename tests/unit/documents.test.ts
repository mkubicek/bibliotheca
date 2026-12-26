import { it, expect } from "vitest";
import { viewers } from "../../src/server/documents/index.js";
import { docx, epub } from "../documents.js";
it("reads EPUB spine order without importing executable markup or resource URLs", async () => {
  const html = await viewers.epub.preview(epub);
  expect(html).toMatch(/First &amp; foremost.*Final chapter/);
  expect(html).not.toMatch(/bad|script|onclick|tracker/);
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
