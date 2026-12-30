import { test, expect, publish, share, pressComment } from "./fixtures";
import { bookmarkedPdf } from "../documents";
import { formats } from "../../src/server/documents/formats";
import { contrast } from "./contrast";

const pages = Array.from({ length: 40 }, (_, i) => `Text of page ${i + 1}`);
const buffer = bookmarkedPdf(pages, [
  ["Introduction", 1],
  ["Findings", 12],
  ["Appendix", 40],
]);

test("a long PDF scrolls, lists its contents and draws what is near", async ({
  owner,
  guest,
}) => {
  await publish(owner, { name: "long.pdf", mimeType: formats.pdf, buffer });
  await guest.goto(await share(owner));
  const reader = guest.frameLocator("#preview");
  const number = reader.getByLabel("Page", { exact: true });
  const text = (page: number) =>
    reader.locator(".textLayer span", {
      hasText: new RegExp(`^Text of page ${page}$`),
    });
  await expect(reader.locator("output")).toHaveText("/ 40");
  await expect(reader.locator(".sheet")).toHaveCount(40);
  await expect(text(1)).toBeInViewport();
  await expect(reader.locator("canvas").nth(20)).toHaveCount(0);

  // Scrolling moves the page number and draws the pages that come into view.
  await reader.locator('[data-page="8"]').scrollIntoViewIfNeeded();
  await expect(text(8)).toBeInViewport();
  await expect(number).toHaveValue("8");

  await reader.getByRole("button", { name: "Findings" }).click();
  await expect(number).toHaveValue("12");
  await expect(text(12)).toBeInViewport();

  await number.fill("33");
  await number.press("Enter");
  await expect(text(33)).toBeInViewport();
  // Pages left far behind are let go again.
  await expect(text(1)).toHaveCount(0);

  await reader.getByRole("button", { name: "Appendix" }).click();
  await expect(text(40)).toBeInViewport();
  await expect(number).toHaveValue("40");

  const sheet = reader.locator('[data-page="40"]');
  const before = (await sheet.boundingBox())!.width;
  await reader.getByRole("button", { name: "Zoom in" }).click();
  await expect
    .poll(async () => (await sheet.boundingBox())!.width)
    .toBeGreaterThan(before * 1.2);
  await expect(text(40)).toBeInViewport();
  await expect(number).toHaveValue("40");

  await reader.getByRole("button", { name: "Contents" }).click();
  await expect(
    reader.getByRole("button", { name: "Findings" }),
  ).not.toBeVisible();
});

test("the contents mark the page being read", async ({ owner, guest }) => {
  // A bookmark for every page, as slide decks have: more than the list shows.
  const slides = bookmarkedPdf(
    pages,
    pages.map((_, i) => [`Slide ${i + 1}`, i + 1]),
  );
  await publish(owner, {
    name: "deck.pdf",
    mimeType: formats.pdf,
    buffer: slides,
  });
  await guest.goto(await share(owner));
  const reader = guest.frameLocator("#preview");
  const marked = reader.locator("#contents [aria-current]");
  const number = reader.getByLabel("Page", { exact: true });
  await expect(marked).toHaveText("Slide 1");
  await reader.locator('[data-page="8"]').evaluate((e) => e.scrollIntoView());
  await expect(number).toHaveValue("8");
  await expect(marked).toHaveText("Slide 8");
  // The list moves along, so the mark stays in sight.
  await number.fill("35");
  await number.press("Enter");
  await expect(marked).toHaveText("Slide 35");
  await expect(marked).toBeInViewport();
  await number.fill("3");
  await number.press("Enter");
  await expect(marked).toHaveText("Slide 3");
  await expect(marked).toBeInViewport();
});

test("the mark follows sections that span several pages", async ({
  owner,
  guest,
}) => {
  await publish(owner, { name: "long.pdf", mimeType: formats.pdf, buffer });
  await guest.goto(await share(owner));
  const reader = guest.frameLocator("#preview");
  const marked = reader.locator("#contents [aria-current]");
  await expect(marked).toHaveText("Introduction");
  await reader.locator('[data-page="20"]').evaluate((e) => e.scrollIntoView());
  await expect(marked).toHaveText("Findings");
  await reader.getByRole("button", { name: "Appendix" }).click();
  await expect(marked).toHaveText("Appendix");
});

for (const colorScheme of ["light", "dark"] as const)
  test(`the reader is readable in ${colorScheme} mode`, async ({
    owner,
    guest,
  }) => {
    await publish(owner, { name: "long.pdf", mimeType: formats.pdf, buffer });
    await guest.emulateMedia({ colorScheme });
    await guest.goto(await share(owner));
    const reader = guest.frameLocator("#preview");
    for (const text of [
      reader.getByRole("button", { name: "Contents" }),
      reader.getByRole("button", { name: "Zoom in" }),
      reader.getByLabel("Page", { exact: true }),
      reader.locator("output"),
      reader.getByRole("button", { name: "Findings" }),
      reader.locator("#contents [aria-current]"),
    ])
      expect(await contrast(text)).toBeGreaterThan(7);
    // The bars follow the theme; the pages stay paper.
    const bar =
      colorScheme === "dark" ? "rgb(34, 35, 40)" : "rgb(255, 255, 255)";
    await expect(reader.locator("#bar")).toHaveCSS("background-color", bar);
    await expect(reader.locator(".sheet").first()).toHaveCSS(
      "background-color",
      "rgb(255, 255, 255)",
    );
  });

test("on a narrow screen the contents make way for the page", async ({
  owner,
  guest,
}) => {
  await publish(owner, { name: "long.pdf", mimeType: formats.pdf, buffer });
  await guest.setViewportSize({ width: 390, height: 844 });
  await guest.goto(await share(owner));
  const reader = guest.frameLocator("#preview");
  const findings = reader.getByRole("button", { name: "Findings" });
  await expect(findings).not.toBeVisible();
  // Several short pages fit on the screen; the first one is where reading is.
  await expect(reader.locator("canvas").first()).toBeVisible();
  // Nudge the view and let two frames pass, so the number is the latest one.
  await reader.locator("body").evaluate(
    () =>
      new Promise((done) => {
        scrollBy(0, 2);
        requestAnimationFrame(() => requestAnimationFrame(done));
      }),
  );
  await expect(reader.getByLabel("Page", { exact: true })).toHaveValue("1");
  await reader.getByRole("button", { name: "Contents" }).click();
  await findings.click();
  await expect(findings).not.toBeVisible();
  await expect(reader.getByLabel("Page", { exact: true })).toHaveValue("12");
  await expect
    .poll(
      async () => (await reader.locator(".sheet").first().boundingBox())!.width,
    )
    .toBeLessThanOrEqual(390);
});

test("a highlight returns when its page is drawn again", async ({ owner }) => {
  const item = await publish(owner, {
    name: "long.pdf",
    mimeType: formats.pdf,
    buffer,
  });
  await item.getByRole("button", { name: /Preview/ }).click();
  const shell = owner.frameLocator('iframe[title="Preview Field notes"]');
  const reader = shell.frameLocator("#preview");
  await reader
    .locator(".textLayer span", { hasText: /^Text of page 2$/ })
    .evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
      element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
  await pressComment(shell);
  await shell.getByPlaceholder("Add an annotation").fill("Keep this");
  await shell.getByRole("button", { name: "Save annotation" }).click();
  const mark = reader.locator("mark");
  await expect(mark).toHaveText("Text of page 2");

  await reader
    .locator("body")
    .evaluate(() => getSelection()!.removeAllRanges());
  await reader.getByRole("button", { name: "Appendix" }).click();
  await expect(mark).toHaveCount(0);
  await reader.getByRole("button", { name: "Introduction" }).click();
  await expect(mark).toHaveText("Text of page 2");
});
