import { expect, it } from "vitest";
import { viewers } from "../../src/server/documents/index.js";
import { readableText } from "../../src/server/anchoring.js";
import {
  contentsOf,
  inParts,
  passageFinder,
  readSections,
} from "../../src/server/passages.js";
import { chapteredEpub, docx, pdf } from "../documents.js";

const squeeze = (value: string) => value.replace(/\s+/g, "");
const read = (
  fileType: "html" | "markdown" | "png",
  source: string,
  sha256 = source,
) => readSections({ fileType, sha256 }, async () => Buffer.from(source));

it("divides each format as its preview names it", async () => {
  const titles = async (sections: Promise<{ title: string }[]>) =>
    (await sections).map(({ title }) => title);
  expect(await titles(viewers.pdf.sections(pdf("One", "Two")))).toEqual([
    "Page 1",
    "Page 2",
  ]);
  for (const form of ["nav", "ncx"] as const)
    expect(await titles(viewers.epub.sections(chapteredEpub(form)))).toEqual([
      "The start",
      "Turning point",
      "The end",
    ]);
  expect(await titles(viewers.docx.sections(docx))).toEqual([""]);
  expect(
    await titles(read("markdown", "Before\n\n# One\n\ntext\n\n## *Two*\n\nx")),
  ).toEqual(["", "One", "Two"]);
  const page =
    "<title>Not shown</title><script>'<h2>not one</h2>'</script><h1 class='a'>One &amp; all</h1><p>x</p>";
  expect(await titles(read("html", page))).toEqual(["One & all"]);
  expect(await read("png", "x")).toEqual([]);
});

it("keeps all of the text, which comments are placed in too", async () => {
  const book = chapteredEpub("nav");
  const files = [
    ["epub", book],
    ["pdf", pdf("One", "Two")],
    ["html", Buffer.from("<title>T</title><p>a</p><h1>b</h1><p>c &mdash; d")],
    ["markdown", Buffer.from("a\n\n# b\n\n- c\n- d\n\n```\ne <f>\n```")],
  ] as const;
  for (const [fileType, bytes] of files) {
    const sections = await readSections(
      { fileType, sha256: fileType + "whole" },
      async () => bytes,
    );
    const text = sections.map((section) => section.text).join("\n");
    expect(squeeze(text)).toBe(squeeze(await readableText(fileType, bytes)));
  }
  // An agent reads paragraphs, not one run of words.
  const [start] = await viewers.epub.sections(book);
  expect(start.text).toMatch(/^Beginnings\nMore of the same/);
});

it("hands out a long text in parts without losing or repeating any", () => {
  const sentence = "Every sentence of this chapter is much like the last. ";
  const sections = [
    { title: "Short", text: "A few words." },
    { title: "Long", text: sentence.repeat(300) },
    { title: "Wall", text: "x".repeat(2500) },
    { title: "End", text: "The end." },
  ];
  const parts = inParts(sections, 1000);
  for (const part of parts)
    expect(
      part.reduce((sum, { text }) => sum + text.length, 0),
    ).toBeLessThanOrEqual(1000);
  const joined = parts.flat().map(({ text }) => text);
  expect(squeeze(joined.join(""))).toBe(
    squeeze(sections.map(({ text }) => text).join("")),
  );
  // Cut after a sentence, where there is one.
  expect(parts[0].at(-1)!.text).toMatch(/last\.\s*$/);
  expect(parts[0][0]).toEqual({ title: "Short", text: "A few words." });
  expect(parts[1][0]).toMatchObject({ title: "Long", continued: true });
  expect(inParts([])).toEqual([]);
});

it("lists where sections start, in less detail when there are many", () => {
  const book = Array.from({ length: 40 }, (_, chapter) => [
    { title: `Chapter ${chapter}`, depth: 1, text: "Opening. ".repeat(20) },
    ...Array.from({ length: 9 }, (_, i) => ({
      title: `Passage ${chapter}.${i} with a title of some length`,
      depth: 2,
      text: "More on it. ".repeat(20),
    })),
  ]).flat();
  const parts = inParts(book, 10_000);
  const all = contentsOf(parts, 100_000);
  expect(all.flatMap(({ starts }) => starts)).toEqual(
    book.map(({ title }) => title),
  );
  // A section is listed where it starts, not where it goes on.
  for (const { part, starts } of all)
    expect(
      parts[part - 1]
        .filter(({ continued }) => !continued)
        .map(({ title }) => title),
    ).toEqual(starts);

  const main = contentsOf(parts, 2_000);
  expect(main.flatMap(({ starts }) => starts)).toEqual(
    Array.from({ length: 40 }, (_, chapter) => `Chapter ${chapter}`),
  );
  const pages = inParts(
    Array.from({ length: 3000 }, (_, i) => ({
      title: `Page ${i + 1}`,
      text: "A full page. ".repeat(30),
    })),
  );
  const ranges = contentsOf(pages);
  expect(ranges).toHaveLength(pages.length);
  expect(ranges[0].starts[0]).toMatch(/^Page 1 … Page \d+$/);
  for (const [contents, limit] of [
    [main, 2_000],
    [ranges, 9_000],
  ] as const)
    expect(JSON.stringify(contents).length).toBeLessThanOrEqual(limit);
});

it("names the section of a quote and refuses one it cannot place", () => {
  const find = passageFinder([
    { title: "Page 1", text: "Rent rose. Costs doubled" },
    { title: "Page 2", text: "in a year. Rent rose." },
  ]);
  expect(find({ quote: "Costs  doubled" })).toMatchObject({
    label: "Page 1",
    quote: "Costs doubled",
  });
  expect(find({ quote: "in a year" })).toMatchObject({ label: "Page 2" });
  expect(find({ quote: "Rent rose." })).toBe("ambiguous");
  expect(find({ quote: "Rent rose.", prefix: "a year. " })).toMatchObject({
    label: "Page 2",
  });
  expect(find({ quote: "Costs doubled in a year" })).toBe("split");
  expect(find({ quote: "Rent fell" })).toBe("missing");
});
