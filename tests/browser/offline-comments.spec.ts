import type { FrameLocator, Page } from "@playwright/test";
import {
  disconnect,
  drop,
  expect,
  holdAnswer,
  login,
  pressComment,
  publish,
  reconnect,
  row,
  test,
} from "./fixtures";

const install = (page: Page) =>
  page.addInitScript(() =>
    Object.defineProperty(navigator, "standalone", { value: true }),
  );
const ready = (page: Page) =>
  expect(page.getByText("Ready offline", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
const live = (page: Page) =>
  page.frameLocator('iframe[title="Preview Field notes"]');
const saved = (page: Page) =>
  live(page).frameLocator('iframe[title="Saved artifact"]');
const open = (page: Page) =>
  page.getByRole("button", { name: "Preview Field notes" }).click();
const close = (page: Page) =>
  page.getByRole("button", { name: "Close" }).last().click();
const unsent = (shell: FrameLocator | Page) => shell.getByText("Not sent yet");

async function select(shell: FrameLocator, text: string) {
  await shell
    .frameLocator("#preview")
    .getByText(text)
    .evaluate((element) => {
      getSelection()!.selectAllChildren(element);
    });
  await pressComment(shell);
}
async function annotate(shell: FrameLocator, text: string, note: string) {
  await select(shell, text);
  await shell.getByPlaceholder("Add an annotation").fill(note);
  await shell.getByRole("button", { name: "Save annotation" }).click();
  await expect(shell.locator(".comment", { hasText: note })).toBeVisible();
}
/** All the server has, asked for past the page. */
const onServer = (page: Page) =>
  page.evaluate(async () => {
    const { artifacts } = await (await fetch("/api/offline")).json();
    return artifacts[0].threads.map((each: { body: string }) => each.body);
  });
/** How many comments wait on this device. */
const waiting = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const opening = indexedDB.open("bibliotheca");
        opening.onsuccess = () => {
          const library = opening.result
            .transaction("library")
            .objectStore("library");
          const keys = library.getAllKeys();
          keys.onsuccess = () => {
            opening.result.close();
            resolve(
              keys.result.filter((key) => String(key).startsWith("comment:"))
                .length,
            );
          };
        };
      }),
  );

async function start(page: Page) {
  await install(page);
  await login(page);
  await publish(page, {
    buffer: Buffer.from("The first claim\n\nThe second claim"),
  });
  await page.reload();
  await ready(page);
}

test("comments written without a connection are kept and sent later", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  await start(page);
  await open(page);
  await annotate(live(page), "The first claim", "Written online");
  await close(page);
  await page.reload();
  await ready(page);

  await disconnect(baseURL!);
  await page.goto("/");
  await open(page);
  const copy = saved(page);
  await annotate(copy, "The second claim", "Written on the train");
  await expect(unsent(copy)).toHaveCount(1);
  await expect(
    copy.frameLocator("#preview").locator("mark", { hasText: "second" }),
  ).toBeVisible();
  const first = copy.locator(".comment", { hasText: "Written online" });
  await first.getByRole("button", { name: "Reply" }).click();
  await first.locator("textarea").fill("Answered on the train");
  await first.getByRole("button", { name: "Send reply" }).click();
  await expect(unsent(copy)).toHaveCount(2);
  // Only what can be kept is offered.
  await expect(copy.getByRole("button", { name: "Resolve" })).toHaveCount(0);
  await expect(copy.getByRole("button", { name: "Delete" })).toHaveCount(0);
  await close(page);

  await row(page, "Field notes")
    .getByRole("button", { name: /Comments/ })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Owner comment").fill("On the whole");
  await dialog.getByRole("button", { name: "Post as owner" }).click();
  await expect(dialog.getByText("On the whole")).toBeVisible();
  await expect(unsent(page)).toHaveCount(2);
  await close(page);

  // The phone may end the app before there is a connection.
  await page.goto("/");
  await open(page);
  await saved(page)
    .getByRole("button", { name: "Comments", exact: true })
    .click();
  await expect(unsent(saved(page))).toHaveCount(3);
  await close(page);

  await reconnect(baseURL!);
  await page.goto("/");
  await ready(page);
  await expect.poll(() => waiting(page)).toBe(0);
  expect((await onServer(page)).sort()).toEqual([
    "Answered on the train",
    "On the whole",
    "Written on the train",
    "Written online",
  ]);
  await open(page);
  await live(page)
    .getByRole("button", { name: "Comments", exact: true })
    .click();
  await expect(live(page).locator(".comment")).toHaveCount(4);
  await expect(unsent(live(page))).toHaveCount(0);
});

test("a comment survives losing the connection while reading, and is saved once", async ({
  page,
}) => {
  await start(page);
  // The server saves it, but its answer never arrives. Set up
  // before opening: a frame that is just starting can escape it.
  await page.route("**/owner-annotations", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await open(page);
  await annotate(live(page), "The first claim", "In the tunnel");
  await expect(unsent(live(page))).toHaveCount(1);
  expect(await waiting(page)).toBe(1);
  expect(await onServer(page)).toEqual(["In the tunnel"]);

  await close(page);
  await expect.poll(() => waiting(page)).toBe(0);
  expect(await onServer(page)).toEqual(["In the tunnel"]);
});

test("an unsent comment outlasts an expired sign-in, and goes with its document", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  await start(page);
  await disconnect(baseURL!);
  await page.goto("/");
  await open(page);
  await annotate(saved(page), "The first claim", "Still here");
  await close(page);

  await reconnect(baseURL!);
  await page.evaluate(() => fetch("/api/logout", { method: "POST" }));
  await page.context().clearCookies();
  await page.goto("/");
  await expect(page.getByLabel("Admin password")).toBeVisible();
  expect(await waiting(page)).toBe(1);
  // Not taken this time, so it stays for the next.
  const id = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const opening = indexedDB.open("bibliotheca");
        opening.onsuccess = () => {
          const reading = opening.result
            .transaction("library")
            .objectStore("library")
            .get("current");
          reading.onsuccess = () => {
            opening.result.close();
            resolve(reading.result.artifacts[0].artifact.id);
          };
        };
      }),
  );
  const restore = drop(baseURL!, `/api/artifacts/${id}/comments`);
  await login(page);
  await ready(page);
  expect(await waiting(page)).toBe(1);
  // Deleted elsewhere: there is nothing left to comment on.
  await page.evaluate(async (id) => {
    const { csrfToken } = await (await fetch("/api/session")).json();
    await fetch(`/api/artifacts/${id}`, {
      method: "DELETE",
      headers: { "X-CSRF-Token": csrfToken },
    });
  }, id);
  restore();
  await page.goto("/");
  await expect.poll(() => waiting(page)).toBe(0);
});

test("a browser tab says that a comment was not saved and leaves the text", async ({
  owner,
}) => {
  await publish(owner, { buffer: Buffer.from("The first claim") });
  await owner.route("**/owner-annotations", (route) => route.abort());
  await open(owner);
  const shell = live(owner);
  await select(shell, "The first claim");
  const text = shell.getByPlaceholder("Add an annotation");
  await text.fill("Do not lose me");
  const save = shell.getByRole("button", { name: "Save annotation" });
  await save.click();
  await expect(shell.getByRole("alert")).toContainText("Not saved");
  await expect(text).toHaveValue("Do not lose me");
  await owner.unroute("**/owner-annotations");
  await save.click();
  await expect(shell.locator(".comment")).toHaveCount(1);
  await expect(unsent(shell)).toHaveCount(0);
  await expect(shell.getByRole("alert")).toHaveCount(0);
});

test("a reply kept while the copy is updated is not taken for an orphan", async ({
  page,
  baseURL,
}) => {
  await start(page);
  const { made, release } = holdAnswer(baseURL!, "/api/offline");
  const update = () =>
    page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await update();
  await made;

  // Newer than the list that is on its way, which knows nothing of it.
  await open(page);
  const shell = live(page);
  await annotate(shell, "The first claim", "A new thread");
  await page.route("**/owner-threads", (route) => route.abort());
  await shell.getByRole("button", { name: "Reply" }).click();
  await shell.locator(".thread-reply textarea").fill("Kept meanwhile");
  await shell.getByRole("button", { name: "Send reply" }).click();
  await expect(unsent(shell)).toHaveCount(1);
  release();
  await expect(async () => {
    await update();
    expect(await onServer(page)).toEqual(["A new thread", "Kept meanwhile"]);
  }).toPass({ timeout: 15_000 });
});
