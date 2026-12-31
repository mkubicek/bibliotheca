import type { Locator, Page } from "@playwright/test";
import { expect, publish, report, test } from "./fixtures";
import { book, bookmarkedPdf } from "../documents";
import { formats } from "../../src/server/documents/formats";

const upright = { width: 393, height: 852 };
// For a moment in between, an iPhone is about as high as it is wide.
const midway = { width: 852, height: 860 };
const sideways = { width: 852, height: 393 };
// Every word is there once, so that one names a line.
const paragraphs = Array.from({ length: 150 }, (_, p) =>
  Array.from({ length: 60 }, (_, w) => `word${p}x${w}`).join(" "),
);
const documents = {
  epub: [formats.epub, book(paragraphs)],
  md: ["text/markdown", Buffer.from(paragraphs.join("\n\n"))],
  html: [
    "text/html",
    Buffer.from(
      `<!doctype html><header style="position:sticky;top:0;background:#fff">Title</header><p>${paragraphs.join("<p>")}`,
    ),
  ],
  pdf: [
    formats.pdf,
    bookmarkedPdf(
      Array.from({ length: 40 }, (_, i) => `Page ${i + 1}`),
      [],
    ),
  ],
} as const;

/** The words of the first line that can be read in full, or the share of the PDF read. */
const topLine = (body: Locator) =>
  body.evaluate(() => {
    const bar = document.querySelector<HTMLElement>("#bar, header");
    const from = bar?.offsetHeight ?? 0;
    for (const sheet of document.querySelectorAll<HTMLElement>("[data-page]")) {
      const { top, bottom, height } = sheet.getBoundingClientRect();
      if (bottom > from)
        return [`${sheet.dataset.page} ${((from - top) / height).toFixed(1)}`];
    }
    const line: string[] = [];
    let height: number | undefined;
    const range = document.createRange();
    for (const block of document.querySelectorAll("p")) {
      if (block.getBoundingClientRect().bottom <= from) continue;
      const text = block.firstChild as Text;
      for (const { index, 0: word } of text.data.matchAll(/word\S+/g)) {
        range.setStart(text, index);
        range.setEnd(text, index + word.length);
        const { top } = range.getBoundingClientRect();
        if (top < from - 2) continue;
        height ??= top;
        if (top > height + 2) return line;
        line.push(word);
      }
      if (line.length) return line;
    }
    return line;
  });

for (const kind of Object.keys(documents))
  test(`turning the phone keeps the top line of ${kind}`, async ({ owner }) => {
    const body = await openUpright(owner, kind as keyof typeof documents);
    await body.evaluate(() => {
      // While an iPhone turns, it moves by twice what this asks for.
      const by = window.scrollBy.bind(window) as (...to: unknown[]) => void;
      window.scrollBy = (...to: unknown[]) => {
        by(...to);
        by(...to);
      };
      const { dataset } = document.body;
      dataset.narrowest = String(innerWidth);
      addEventListener("resize", () => {
        if (innerWidth < Number(dataset.narrowest))
          dataset.narrowest = String(innerWidth);
      });
      scrollTo(0, document.body.scrollHeight * 0.43);
    });
    await owner.waitForTimeout(500);
    const before = await topLine(body);
    for (let time = 0; time < 2; time++) {
      await owner.setViewportSize(midway);
      await owner.waitForTimeout(100);
      await owner.setViewportSize(sideways);
      await owner.waitForTimeout(500);
      expect(await topLine(body)).toContain(before[0]);
      await owner.setViewportSize(upright);
      await owner.waitForTimeout(500);
      expect(await topLine(body)).toEqual(before);
    }
    await expect(body).toHaveAttribute("data-narrowest", "393");
  });

/** Opens it upright and returns its text. */
async function openUpright(owner: Page, kind: keyof typeof documents) {
  const [mimeType, buffer] = documents[kind];
  await owner.setViewportSize(upright);
  await publish(owner, { name: "long." + kind, mimeType, buffer });
  await owner.getByRole("button", { name: "Preview " + report.title }).click();
  const body = owner
    .frameLocator(`iframe[title="Preview ${report.title}"]`)
    .frameLocator("#preview")
    .locator("body");
  await expect
    .poll(() => body.evaluate(() => document.body.scrollHeight))
    .toBeGreaterThan(5000);
  return body;
}

test("turning the phone keeps the top line near the end", async ({ owner }) => {
  const body = await openUpright(owner, "md");
  await body.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await owner.waitForTimeout(500);
  const before = await topLine(body);
  // Too little text is left to fill this, but enough to fill the next.
  await owner.setViewportSize(midway);
  await owner.waitForTimeout(100);
  await owner.setViewportSize(sideways);
  await owner.waitForTimeout(500);
  expect(await topLine(body)).toContain(before[0]);
});

test("a page jumped to near the end is still there after a turn", async ({
  owner,
}) => {
  const body = await openUpright(owner, "pdf");
  const number = body.getByLabel("Page", { exact: true });
  await number.fill("40");
  await number.press("Enter");
  const page = body.locator('[data-page="40"]');
  await expect(page.locator("canvas")).toBeInViewport();
  await owner.setViewportSize(midway);
  await owner.waitForTimeout(100);
  await owner.setViewportSize(sideways);
  await expect(page.locator("canvas")).toBeInViewport();
  await expect(number).toHaveValue("40");
});
