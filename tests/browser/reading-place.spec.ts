import type { FrameLocator, Page } from "@playwright/test";
import {
  annotate,
  disconnect,
  drop,
  expect,
  login,
  publish,
  reconnect,
  report,
  share,
  test,
} from "./fixtures";
import { bookmarkedPdf, book, unevenPdf } from "../documents";
import { formats } from "../../src/server/documents/formats";

const pages = Array.from({ length: 40 }, (_, i) => `Text of page ${i + 1}`);
const long = {
  name: "long.pdf",
  mimeType: formats.pdf,
  buffer: bookmarkedPdf(pages, [["Findings", 12]]),
};
const paragraph = (number: number) =>
  `Paragraph ${number} ${"goes on for a while and wraps on any screen. ".repeat(6)}`;
const novel = (first = 1) => ({
  name: "novel.epub",
  mimeType: formats.epub,
  buffer: book(Array.from({ length: 200 }, (_, i) => paragraph(first + i))),
});

const shell = (page: Page) =>
  page.frameLocator(`iframe[title="Preview ${report.title}"]`);
const open = (page: Page) =>
  page.getByRole("button", { name: "Preview " + report.title }).click();
const close = (page: Page) =>
  page.getByRole("button", { name: "Close" }).last().click();
/** Reads on until the server has been told of this place, not an earlier one. */
async function told(page: Page, place: string, scroll: () => Promise<unknown>) {
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/reading-place") &&
      response.status() === 204 &&
      response.request().postData()!.includes(place),
  );
  await scroll();
  await saved;
}
const beside = (reader: FrameLocator, number: number) =>
  reader.getByText(new RegExp(`^Paragraph ${number} goes`));
/** Goes there as a reader does, so not by a script alone. */
const readTo = (element: ReturnType<FrameLocator["locator"]>, part = 0) =>
  element.evaluate((e, part) => {
    dispatchEvent(new Event("wheel"));
    const box = e.getBoundingClientRect();
    scrollTo(0, scrollY + box.top + box.height * part);
  }, part);
/** How far below the top of the window an element begins. */
const top = (element: ReturnType<FrameLocator["locator"]>) =>
  element.evaluate((e) => e.getBoundingClientRect().top);

test("a PDF opens where the owner left it, on any screen", async ({
  owner,
}) => {
  await publish(owner, long);
  await open(owner);
  const reader = shell(owner).frameLocator("#preview");
  const number = reader.getByLabel("Page", { exact: true });
  const sheet = reader.locator('[data-page="17"]');
  const above = () =>
    sheet.evaluate((e) => {
      const box = e.getBoundingClientRect();
      const bar = document.querySelector<HTMLElement>("#bar")!.offsetHeight;
      return (bar - box.top) / box.height;
    });
  await expect(number).toHaveValue("1");
  await told(owner, '"at":17,', () => readTo(sheet, 0.5));
  const before = await top(sheet);
  const share = await above();
  await close(owner);
  // Opening it must not move the place, however little, or it creeps along.
  for (let time = 0; time < 3; time++) {
    await open(owner);
    await expect(reader.locator('[data-page="17"] canvas')).toBeVisible();
    await owner.waitForTimeout(700);
    expect(Math.abs((await top(sheet)) - before)).toBeLessThan(2);
    await close(owner);
  }

  await owner.setViewportSize({ width: 390, height: 844 });
  await open(owner);
  // As much of the page is above the view, though the page is smaller.
  await expect.poll(above).toBeCloseTo(share, 1);
});

test("pages of different sizes do not move the place", async ({ owner }) => {
  const heights = pages.map((_, i) => [200, 650, 300, 500][i % 4]);
  await publish(owner, { ...long, buffer: unevenPdf(pages, heights) });
  await open(owner);
  const reader = shell(owner).frameLocator("#preview");
  const sheet = reader.locator('[data-page="18"]');
  // Tall like no other page, so its own size is known by now.
  await expect
    .poll(
      async () =>
        (await reader.locator('[data-page="38"]').boundingBox())!.height,
    )
    .toBeGreaterThan(600);
  await told(owner, '"at":18,', () => readTo(sheet, 0.8));
  const before = await top(sheet);
  await close(owner);
  for (let time = 0; time < 3; time++) {
    await open(owner);
    await expect(sheet.locator("canvas")).toBeVisible();
    await owner.waitForTimeout(700);
    expect(Math.abs((await top(sheet)) - before)).toBeLessThan(2);
    await close(owner);
  }
});

test("a last page taller than the others opens where it was left", async ({
  owner,
}) => {
  const buffer = unevenPdf(["One", "Two", "Three"], [200, 200, 1500]);
  await publish(owner, { ...long, buffer });
  await open(owner);
  const sheet = shell(owner)
    .frameLocator("#preview")
    .locator('[data-page="3"]');
  await expect
    .poll(async () => (await sheet.boundingBox())!.height)
    .toBeGreaterThan(1000);
  await told(owner, '"at":3,', () => readTo(sheet, 0.5));
  const before = await top(sheet);
  await close(owner);
  await open(owner);
  await expect
    .poll(async () => Math.abs((await top(sheet)) - before))
    .toBeLessThan(2);
});

test("an EPUB opens at the paragraph the owner left, also in a new version", async ({
  owner,
}) => {
  await publish(owner, novel());
  await open(owner);
  const reader = shell(owner).frameLocator("#preview");
  await expect(beside(reader, 1)).toBeInViewport();
  await told(owner, "Paragraph120goes", () => readTo(beside(reader, 120)));
  await close(owner);

  await owner.setViewportSize({ width: 390, height: 844 });
  await open(owner);
  await expect(beside(reader, 120)).toBeInViewport();
  expect(Math.abs(await top(beside(reader, 120)))).toBeLessThan(40);
  await close(owner);

  // Ten paragraphs were added in front, so the numbers no longer agree.
  await owner.getByRole("button", { name: "Replace " + report.title }).click();
  const dialog = owner.getByRole("dialog");
  const { name, mimeType, buffer } = novel(-9);
  await dialog
    .locator('input[type="file"]')
    .setInputFiles({ name, mimeType, buffer });
  await dialog
    .getByRole("button", { name: /Replace/ })
    .last()
    .click();
  await expect(dialog).toHaveCount(0);
  await open(owner);
  await expect(beside(reader, 120)).toBeInViewport();
  expect(Math.abs(await top(beside(reader, 120)))).toBeLessThan(40);
});

test("looking at a comment does not lose the place, and guests start at the top", async ({
  owner,
  guest,
}) => {
  await publish(owner, novel());
  await open(owner);
  const reader = shell(owner).frameLocator("#preview");
  await annotate(owner, "Paragraph 30 goes on");
  await told(owner, "Paragraph120goes", () => readTo(beside(reader, 120)));
  let saves = 0;
  owner.on("request", (request) => {
    if (request.url().endsWith("/reading-place")) saves += 1;
  });
  const { view, comment } = await owner.evaluate(async () => {
    const { artifacts } = await (await fetch("/api/artifacts")).json();
    const { comments } = await (
      await fetch(`/api/artifacts/${artifacts[0].id}`)
    ).json();
    return { view: artifacts[0].id, comment: comments[0].id };
  });
  await owner.goto(`/?view=${view}&comment=${comment}`);
  await expect(beside(reader, 30)).toBeInViewport();
  // Longer than a move takes to be saved.
  await owner.waitForTimeout(2200);
  expect(saves).toBe(0);
  await owner.goto("/");
  await open(owner);
  await expect(beside(reader, 120)).toBeInViewport();
  await close(owner);

  await guest.goto(await share(owner));
  const shared = guest.frameLocator("#preview");
  await expect(beside(shared, 1)).toBeInViewport();
  let asked = 0;
  guest.on("request", (request) => {
    if (request.url().endsWith("/reading-place")) asked += 1;
  });
  await readTo(beside(shared, 60));
  await guest.waitForTimeout(1200);
  expect(asked).toBe(0);
});

test("the place read offline is there when the connection is back", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "standalone", { value: true }),
  );
  const ready = () =>
    expect(page.getByText("Ready offline", { exact: true })).toBeVisible({
      timeout: 30_000,
    });
  await login(page);
  await publish(page, novel());
  await ready();
  const online = shell(page).frameLocator("#preview");
  await open(page);
  await told(page, "Paragraph50goes", () => readTo(beside(online, 50)));
  await close(page);
  // Closing the document brings the copy on this device up to date.
  const place = () =>
    page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const opening = indexedDB.open("bibliotheca");
          opening.onsuccess = () => {
            const store = opening.result
              .transaction("library")
              .objectStore("library");
            const [current, keys] = [store.get("current"), store.getAllKeys()];
            keys.onsuccess = () => {
              opening.result.close();
              const { reading } = current.result.artifacts[0];
              resolve(`${reading?.place.text ?? ""} ${keys.result.length}`);
            };
          };
        }),
    );
  await expect.poll(place).toContain("Paragraph50");

  await disconnect(baseURL!);
  await page.goto("/");
  await open(page);
  const saved = shell(page)
    .frameLocator('iframe[title="Saved artifact"]')
    .frameLocator("#preview");
  await expect(beside(saved, 50)).toBeInViewport();
  await readTo(beside(saved, 140));
  // Kept beside the library until the server can be told.
  await expect.poll(place).toMatch(/ 2$/);
  await page.waitForTimeout(700);
  await close(page);
  await open(page);
  await expect(beside(saved, 140)).toBeInViewport();
  await close(page);

  // The server learns of it, but the connection goes before the copy is new.
  await reconnect(baseURL!);
  const undrop = drop(baseURL!, "/api/offline");
  const sent = page.waitForResponse("**/reading-place");
  await page.goto("/");
  await sent;
  await expect(page.getByText("Not ready offline")).toBeVisible();
  await disconnect(baseURL!);
  await page.goto("/");
  await open(page);
  await expect(beside(saved, 140)).toBeInViewport();
  await close(page);
  undrop();

  await reconnect(baseURL!);
  await page.goto("/");
  await ready();
  await expect.poll(place).toMatch(/^Paragraph140.* 1$/);
  await open(page);
  await expect(beside(online, 140)).toBeInViewport();
});

test("only the reader moves the place: not opening, a look or a turned phone", async ({
  owner,
}) => {
  await publish(owner, long);
  await open(owner);
  const reader = shell(owner).frameLocator("#preview");
  await told(owner, '"at":30,', () =>
    readTo(reader.locator('[data-page="30"]')),
  );
  await annotate(owner, "Text of page 30");
  // Until the panel is all there, the document is still being resized.
  await owner.waitForTimeout(400);
  await told(owner, '"at":12,', () =>
    readTo(reader.locator('[data-page="12"]')),
  );
  await close(owner);

  const places: string[] = [];
  owner.on("request", (request) => {
    if (request.url().endsWith("/reading-place"))
      places.push(JSON.parse(request.postData()!).place.at);
  });
  await open(owner);
  await expect(reader.locator('[data-page="12"] canvas')).toBeInViewport();
  await shell(owner)
    .getByRole("button", { name: "Comments", exact: true })
    .click();
  await shell(owner).getByText("Look at Text of page 30").click();
  const looked = reader.locator('[data-page="30"]');
  await expect(looked).toBeInViewport();
  await owner.waitForTimeout(700);
  // A little around the passage still belongs to the look.
  await owner.mouse.move(300, 400);
  await owner.mouse.wheel(0, 60);
  await owner.waitForTimeout(700);
  await owner.setViewportSize({ width: 844, height: 390 });
  await owner.waitForTimeout(1000);
  await owner.setViewportSize({ width: 1280, height: 720 });
  await owner.waitForTimeout(1000);
  expect(places).toEqual([]);

  await owner.mouse.move(300, 400);
  for (let turn = 0; turn < 4; turn++) await owner.mouse.wheel(0, 700);
  await expect.poll(() => Number(places.at(-1))).toBeGreaterThan(30);
});

test("a phone keeps the place read as the connection went, and does not undo a later one", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "standalone", { value: true }),
  );
  const ready = () =>
    expect(page.getByText("Ready offline", { exact: true })).toBeVisible({
      timeout: 30_000,
    });
  const reconnected = async () => {
    await page.context().setOffline(false);
    // The app loads itself anew too, which can get in the way.
    await expect(() => page.goto("/")).toPass();
    await ready();
  };
  const server = () =>
    desktop.evaluate(async () => {
      const { artifacts } = await (await fetch("/api/offline")).json();
      return artifacts[0].reading?.place.text ?? "";
    });
  await login(page);
  await publish(page, novel());
  await ready();
  const desktop = await browser.newPage({ baseURL });
  await login(desktop);
  await open(page);
  const phone = shell(page).frameLocator("#preview");
  await expect(beside(phone, 1)).toBeInViewport();
  await page.context().setOffline(true);
  await readTo(beside(phone, 50));
  await page.waitForTimeout(1000);
  await close(page);
  await reconnected();
  await expect.poll(server).toContain("Paragraph50goes");

  // Read on elsewhere, while the phone has no connection and an older copy.
  await page.context().setOffline(true);
  await page.goto("/");
  await open(desktop);
  const desk = shell(desktop).frameLocator("#preview");
  await expect(beside(desk, 50)).toBeInViewport();
  await told(desktop, "Paragraph150goes", () => readTo(beside(desk, 150)));
  await open(page);
  const saved = shell(page)
    .frameLocator('iframe[title="Saved artifact"]')
    .frameLocator("#preview");
  await expect(beside(saved, 50)).toBeInViewport();
  await page.waitForTimeout(1000);
  await close(page);
  await reconnected();
  expect(await server()).toContain("Paragraph150goes");
  await desktop.close();
});
