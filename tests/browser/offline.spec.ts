import type { Page } from "@playwright/test";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  demandSignIn,
  disconnect,
  expect,
  fallSilent,
  login,
  publish,
  reconnect,
  row,
  test,
} from "./fixtures";
import { chapteredEpub, pdf } from "../documents";

/** What iOS sets for a page opened from the Home Screen. */
const install = (page: Page) =>
  page.addInitScript(() =>
    Object.defineProperty(navigator, "standalone", { value: true }),
  );
const ready = (page: Page) =>
  expect(page.getByText("Ready offline", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
const saved = (page: Page, title: string) =>
  page
    .frameLocator(`iframe[title="Preview ${title}"]`)
    .frameLocator('iframe[title="Saved artifact"]');

// Tries what an artifact's script could do to the library around it.
const curious = (
  outside: string,
) => `<!doctype html><html><body><h1>Interactive report</h1><button onclick="location.href = '${outside}'">Leave</button><script>
  const result = document.body.dataset;
  const attempt = (name, run) => { try { run(); result[name] = "allowed"; } catch { result[name] = "blocked"; } };
  result.origin = String(self.origin);
  attempt("parent", () => void parent.document.body);
  attempt("frame", () => void parent.parent.document.body);
  attempt("library", () => void top.document.body);
  attempt("storage", () => localStorage.setItem("a", "b"));
  try {
    const opening = indexedDB.open("bibliotheca");
    opening.onsuccess = () => (result.database = "allowed");
    opening.onerror = () => (result.database = "blocked");
  } catch { result.database = "blocked"; }
  attempt("worker", () => { if (!navigator.serviceWorker) throw 0; void navigator.serviceWorker.controller.scriptURL; });
  fetch("${outside}", { mode: "no-cors" }).then(() => (result.network = "allowed"), () => (result.network = "blocked"));
  new Image().src = "${outside}";
</script></body></html>`;

test("the installed app opens its library and documents without a connection", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  let leaks = 0;
  const outsider = createServer((_request, response) => {
    leaks += 1;
    response.end();
  }).listen(0, "127.0.0.1");
  await once(outsider, "listening");
  const outside = `http://localhost:${(outsider.address() as AddressInfo).port}/`;
  await install(page);
  await login(page);
  await publish(page, {
    title: "Interactive report",
    slug: "interactive",
    name: "interactive.html",
    mimeType: "text/html",
    buffer: Buffer.from(curious(outside)),
  });
  await publish(page, {
    title: "Printed report",
    slug: "printed",
    name: "printed.pdf",
    mimeType: "application/pdf",
    buffer: pdf("A page to read on the train."),
  });
  await publish(page);
  await page.reload();
  await ready(page);

  await disconnect(baseURL!);
  await page.goto("/");
  await expect(page.getByText("Offline", { exact: true })).toBeVisible();
  await expect(row(page, "Field notes")).toBeVisible();
  const logo = page.locator("header img");
  expect(
    await logo.evaluate((image: HTMLImageElement) => image.naturalWidth),
  ).toBeGreaterThan(0);
  await expect(
    page.getByRole("button", { name: "Publish", exact: true }),
  ).toBeDisabled();

  await page
    .getByRole("button", { name: "Preview Interactive report" })
    .click();
  const body = saved(page, "Interactive report")
    .frameLocator("#preview")
    .locator("body");
  await expect(
    body.getByRole("heading", { name: "Interactive report" }),
  ).toBeVisible();
  await expect(body).toHaveAttribute("data-network", "blocked");
  await expect(body).toHaveAttribute("data-database", "blocked");
  expect(await body.evaluate((element) => ({ ...element.dataset }))).toEqual({
    origin: "null",
    parent: "blocked",
    frame: "blocked",
    library: "blocked",
    storage: "blocked",
    database: "blocked",
    worker: "blocked",
    network: "blocked",
  });
  // Leaving is the one way out that a script always has.
  await body.getByRole("button", { name: "Leave" }).click();
  await page.waitForTimeout(500);
  outsider.close();
  expect(leaks).toBe(0);
  await page.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Preview Printed report" }).click();
  await expect(
    saved(page, "Printed report")
      .frameLocator("#preview")
      .getByText("A page to read on the train."),
  ).toBeVisible();

  // An open document stays open when the connection returns.
  await reconnect(baseURL!);
  await page.waitForTimeout(500);
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await ready(page);
  await expect(page.getByText("Offline", { exact: true })).toHaveCount(0);
});

const offline = (page: Page) =>
  expect(page.getByText("Offline", { exact: true })).toBeVisible({
    timeout: 12_000,
  });

test("the saved copy opens when requests get no answer at all", async ({
  page,
  baseURL,
}) => {
  await install(page);
  await login(page);
  await publish(page);
  await page.reload();
  await ready(page);

  const answerAgain = fallSilent(baseURL!);
  await page.goto("/");
  await offline(page);
  await page.getByRole("button", { name: "Preview Field notes" }).click();
  await expect(
    saved(page, "Field notes").frameLocator("#preview").locator("body"),
  ).not.toBeEmpty();
  await page.getByRole("button", { name: "Close" }).click();

  answerAgain();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await ready(page);
});

test("the saved copy opens when the device's database first stays silent", async ({
  page,
  baseURL,
}) => {
  await install(page);
  await login(page);
  await publish(page);
  await page.reload();
  await ready(page);

  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    let silent = true;
    IDBFactory.prototype.open = function (...request) {
      if (!silent) return open.apply(this, request);
      silent = false;
      return {} as IDBOpenDBRequest;
    };
  });
  await disconnect(baseURL!);
  await page.goto("/");
  await offline(page);
  await expect(row(page, "Field notes")).toBeVisible();
});

test("links to a place in a saved document lead there", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await install(page);
  await login(page);
  await publish(page, {
    title: "Book",
    slug: "book",
    name: "book.epub",
    mimeType: "application/epub+zip",
    buffer: chapteredEpub("nav"),
  });
  const text = "<p>More of the same argument.</p>".repeat(60);
  await publish(page, {
    title: "Handbook",
    slug: "handbook",
    name: "handbook.html",
    mimeType: "text/html",
    buffer: Buffer.from(
      `<!doctype html><a href="#end">To the end</a>${text}<h2 id="end">The end</h2>${text}`,
    ),
  });
  await page.reload();
  await ready(page);
  await disconnect(baseURL!);
  await page.goto("/");

  await page.getByRole("button", { name: "Preview Book" }).click();
  const book = saved(page, "Book").frameLocator("#preview");
  const chapter = book.locator("#contents a", { hasText: "The end" });
  const heading = book.getByRole("heading", { name: "Endings" });
  // The second time the address is already that of the chapter.
  for (let time = 0; time < 2; time += 1) {
    await book.getByRole("link", { name: "Contents", exact: true }).click();
    await chapter.click();
    await expect(heading).toBeInViewport();
    await expect(chapter).toBeHidden();
    await expect(chapter).toHaveAttribute("aria-current", "location");
    await book.locator("html").evaluate(() => scrollTo(0, 0));
    await expect(heading).not.toBeInViewport();
  }
  await page.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Preview Handbook" }).click();
  const handbook = saved(page, "Handbook").frameLocator("#preview");
  await handbook.getByRole("link", { name: "To the end" }).click();
  await expect(
    handbook.getByRole("heading", { name: "The end" }),
  ).toBeInViewport();
});

test("a start that cannot succeed says why", async ({ page, baseURL }) => {
  await install(page);
  await login(page);
  await publish(page);
  await page.reload();
  await ready(page);
  await disconnect(baseURL!);

  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const opening = indexedDB.open("bibliotheca");
        opening.onsuccess = () => {
          const clearing = opening.result.transaction("library", "readwrite");
          clearing.objectStore("library").clear();
          clearing.oncomplete = () => {
            opening.result.close();
            resolve();
          };
        };
      }),
  );
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("nothing is saved");

  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => ({}) as IDBOpenDBRequest;
  });
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText(
    "did not open the saved library",
    { timeout: 20_000 },
  );

  await reconnect(baseURL!);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(row(page, "Field notes")).toBeVisible();
});

/** Everything this device holds for the library, wherever it is kept. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const names = (await indexedDB.databases()).map(({ name }) => name);
    if (!names.includes("bibliotheca")) return { documents: 0, library: 0 };
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open("bibliotheca");
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    const count = (name: string) =>
      new Promise<number>((resolve) => {
        const counting = database.transaction(name).objectStore(name).count();
        counting.onsuccess = () => resolve(counting.result);
      });
    const result = {
      documents: await count("documents"),
      library: await count("library"),
    };
    database.close();
    return result;
  });

test("a browser tab keeps nothing on the device", async ({ owner }) => {
  await publish(owner);
  await owner.reload();
  await expect(row(owner)).toBeVisible();
  expect(await stored(owner)).toEqual({ documents: 0, library: 0 });
  expect(
    await owner.evaluate(
      async () => (await navigator.serviceWorker.getRegistrations()).length,
    ),
  ).toBe(0);
});

test("the saved copy follows changes, shows comments and leaves with a sign-out", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  await install(page);
  await login(page);
  await publish(page);
  await publish(page, { title: "Old plan", slug: "old-plan" });
  await ready(page);
  await expect.poll(() => stored(page)).toEqual({ documents: 2, library: 1 });

  // Changed on another device while this one was not looking.
  await page.evaluate(async () => {
    const { csrfToken } = await (await fetch("/api/session")).json();
    const { artifacts } = await (await fetch("/api/artifacts")).json();
    const id = (title: string) =>
      artifacts.find((item: { title: string }) => item.title === title).id;
    const send = (path: string, method: string, body?: BodyInit) =>
      fetch(`/api/artifacts/${path}`, {
        method,
        body,
        headers: {
          "X-CSRF-Token": csrfToken,
          ...(typeof body === "string" && {
            "Content-Type": "application/json",
          }),
        },
      });
    const file = new FormData();
    file.append("file", new File(["# Second draft"], "notes.md"));
    await send(`${id("Field notes")}/replace`, "POST", file);
    await send(
      `${id("Field notes")}/comments`,
      "POST",
      JSON.stringify({ body: "Check the second figure." }),
    );
    await send(id("Old plan"), "DELETE");
  });
  await page.reload();
  await expect.poll(() => stored(page)).toEqual({ documents: 1, library: 1 });
  await ready(page);

  // Losing the connection while the app is open is enough.
  await disconnect(baseURL!);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(page.getByText("Offline", { exact: true })).toBeVisible();
  await expect(row(page, "Old plan")).toHaveCount(0);
  await page.getByRole("button", { name: "Preview Field notes" }).click();
  const copy = saved(page, "Field notes");
  await expect(
    copy.frameLocator("#preview").getByText("Second draft"),
  ).toBeVisible();
  await copy.getByRole("button", { name: "Comments", exact: true }).click();
  await expect(copy.getByText("Check the second figure.")).toBeVisible();
  await expect(copy.locator("#commentForm")).toBeHidden();
  await page.getByRole("button", { name: "Close" }).click();

  await reconnect(baseURL!);
  await page.goto("/");
  await ready(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByLabel("Admin password")).toBeVisible();
  expect(await stored(page)).toEqual({ documents: 0, library: 0 });
});

test("an expired sign-in at the proxy leads to signing in, not to the saved copy", async ({
  page,
  baseURL,
}) => {
  await install(page);
  await login(page);
  await publish(page);
  await ready(page);
  const signIn = demandSignIn(baseURL!);

  // The app was open all along, and looks for news when it is used again.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page).toHaveURL(signIn);
  // It is opened from the Home Screen.
  await page.goto("/").catch(() => {});
  await expect(page).toHaveURL(signIn);
});
