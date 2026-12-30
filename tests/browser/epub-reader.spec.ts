import { test, expect, publish, share } from "./fixtures";
import { chapteredEpub } from "../documents";
import { formats } from "../../src/server/documents/formats";
import { contrast } from "./contrast";

const buffer = chapteredEpub("nav");

test("an EPUB's contents jump to chapters and places in them", async ({
  owner,
  guest,
}) => {
  await publish(owner, { name: "book.epub", mimeType: formats.epub, buffer });
  await guest.goto(await share(owner));
  const reader = guest.frameLocator("#preview");
  const heading = (name: string) => reader.getByRole("heading", { name });
  const figure = reader.getByRole("img", { name: /small/ });
  await expect
    .poll(() => figure.evaluate((e) => (e as HTMLImageElement).naturalWidth))
    .toBe(1);
  // A drawing with no size of its own takes the width of the column.
  const drawing = reader.getByRole("img", { name: "A drawing" });
  await expect
    .poll(async () => (await drawing.boundingBox())!.width)
    .toBeGreaterThan(300);
  // The exponent is raised, so the formula was typeset and not spelled out.
  const low = (await reader.locator("math mi").first().boundingBox())!;
  const raised = (await reader.locator("math mn").boundingBox())!;
  expect(raised.y).toBeLessThan(low.y);
  await expect(heading("Endings")).not.toBeInViewport();

  await reader.getByRole("link", { name: "The end" }).click();
  await expect(heading("Endings")).toBeInViewport();
  // A narrow column is as wide as its word, which stays on one line.
  const lines = await reader
    .getByRole("cell", { name: "Dimension" })
    .evaluate((cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      return range.getClientRects().length;
    });
  expect(lines).toBe(1);
  await reader.getByRole("link", { name: "Turning point" }).click();
  await expect(heading("A later turn")).toBeInViewport();
  // Beside the page on a wide screen, so there is nothing to open.
  await expect(
    reader.getByRole("link", { name: "Contents", exact: true }),
  ).toBeHidden();
});

test("the contents mark the place being read", async ({ owner, guest }) => {
  await publish(owner, { name: "book.epub", mimeType: formats.epub, buffer });
  await guest.goto(await share(owner));
  const reader = guest.frameLocator("#preview");
  const marked = reader.locator("#contents [aria-current]");
  await expect(marked).toHaveText("The start");
  // Scrolling moves the mark, not only pressing an entry.
  await reader
    .getByRole("heading", { name: "A later turn" })
    .evaluate((e) => e.scrollIntoView());
  await expect(marked).toHaveText("Turning point");
  await reader
    .getByRole("heading", { name: "Endings" })
    .evaluate((e) => e.scrollIntoView());
  await expect(marked).toHaveText("The end");
  await reader.getByRole("link", { name: "The start" }).click();
  await expect(marked).toHaveText("The start");
});

for (const colorScheme of ["light", "dark"] as const)
  test(`contents and text are readable in ${colorScheme} mode`, async ({
    owner,
    guest,
  }) => {
    await publish(owner, { name: "book.epub", mimeType: formats.epub, buffer });
    await guest.emulateMedia({ colorScheme });
    await guest.goto(await share(owner));
    const reader = guest.frameLocator("#preview");
    for (const text of [
      reader.getByRole("link", { name: "The end" }),
      reader.locator("#contents [aria-current]"),
      reader.getByRole("heading", { name: "Endings" }),
    ])
      expect(await contrast(text)).toBeGreaterThan(7);
  });

test("on a narrow screen the contents open and close themselves", async ({
  owner,
  guest,
}) => {
  await publish(owner, { name: "book.epub", mimeType: formats.epub, buffer });
  await guest.setViewportSize({ width: 390, height: 700 });
  await guest.goto(await share(owner));
  const reader = guest.frameLocator("#preview");
  const chapter = reader.getByRole("link", { name: "The end" });
  const open = reader.getByRole("link", { name: "Contents", exact: true });
  await expect(chapter).toBeHidden();
  await open.click();
  await chapter.click();
  await expect(chapter).toBeHidden();
  await expect(
    reader.getByRole("heading", { name: "Endings" }),
  ).toBeInViewport();
  // A formula wider than the screen scrolls by itself, not with the page.
  expect(
    await reader
      .locator("body")
      .evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);
  await open.click();
  await reader.getByRole("link", { name: "Close" }).click();
  await expect(chapter).toBeHidden();
});

test.describe("on a single origin", () => {
  test.use({ singleOrigin: true });
  // Books are shown without any script there, and contents still work.
  test("an EPUB's contents work", async ({ owner }) => {
    const item = await publish(owner, {
      name: "book.epub",
      mimeType: formats.epub,
      buffer,
    });
    await item.getByRole("button", { name: /Preview/ }).click();
    const reader = owner
      .frameLocator('iframe[title="Preview Field notes"]')
      .frameLocator("#preview");
    await reader.getByRole("link", { name: "The end" }).click();
    await expect(
      reader.getByRole("heading", { name: "Endings" }),
    ).toBeInViewport();
  });
});
