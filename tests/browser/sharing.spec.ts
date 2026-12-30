import { test, expect, publish, share } from "./fixtures";
const denied = "This share link is invalid, expired, or revoked.";

test("the copied link grants guest access but the bare slug does not", async ({
  owner,
  guest,
  baseURL,
}) => {
  await owner
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: baseURL,
    });
  const item = await publish(owner);
  const url = await share(owner);
  expect(url).toMatch(/\/a\/field-notes#t=/);
  await item.getByRole("button", { name: /Share Field/ }).click();
  await owner.getByRole("button", { name: "Copy share link" }).click();
  await expect
    .poll(() => owner.evaluate(() => navigator.clipboard.readText()))
    .toBe(url);
  await guest.goto(url.split("#")[0]);
  await expect(guest.getByText(denied)).toBeVisible();
  await guest.goto("about:blank");
  await guest.goto(url);
  await expect(
    guest.getByRole("heading", { name: "Field notes" }),
  ).toBeVisible();
  await expect(guest).toHaveURL(/\/a\/field-notes$/);
  const opened = guest.waitForEvent("popup");
  await guest.getByRole("link", { name: "Open directly" }).click();
  const direct = await opened;
  await expect(
    direct.getByRole("heading", { name: "Field notes" }),
  ).toBeVisible();
  await expect(
    direct
      .frameLocator("#preview")
      .getByRole("heading", { name: "First draft" }),
  ).toBeVisible();
  await expect(direct).toHaveURL(/\/a\/field-notes$/);
});

test("opening the share dialog focuses no field, so no picker opens by itself", async ({
  owner,
}) => {
  const item = await publish(owner);
  const open = item.getByRole("button", { name: /Share Field/ });
  const dialog = owner.getByRole("dialog");
  await open.click();
  await expect(dialog).toBeFocused();
  await owner.keyboard.press("Escape");
  await share(owner);
  await open.click();
  await expect(dialog).toBeFocused();
});

test("a share link opens in one page load, with nothing in between", async ({
  owner,
  guest,
}) => {
  await publish(owner);
  const url = await share(owner);
  let pages = 0;
  guest.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === guest.mainFrame())
      pages++;
  });
  // Text that shows even for a moment is noted before the script can replace it.
  await guest.addInitScript(() => {
    new MutationObserver(() => {
      const status = document.querySelector("#status");
      if (status?.textContent) document.title = "interim screen shown";
    }).observe(document, { childList: true, subtree: true });
  });
  await guest.goto(url);
  await expect(
    guest
      .frameLocator("#preview")
      .getByRole("heading", { name: "First draft" }),
  ).toBeVisible();
  await expect(guest).toHaveTitle("Field notes · Bibliotheca");
  expect(pages).toBe(1);
});

test("revocation closes active sessions and invalidates the old link even after re-sharing", async ({
  owner,
  guest,
}) => {
  const item = await publish(owner);
  const url = await share(owner, true);
  await guest.goto(url);
  await expect(
    guest.frameLocator("#preview").getByText("First draft"),
  ).toBeVisible();
  await item.getByRole("button", { name: /Share Field/ }).click();
  const dialog = owner.getByRole("dialog");
  await dialog.getByRole("button", { name: "Revoke" }).click();
  await owner.getByRole("button", { name: "Revoke link" }).click();
  await expect(dialog.getByText("This artifact is private.")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(item.getByText("Private")).toBeVisible();
  const result = await guest.evaluate(async () => {
    const meta = await fetch(location.pathname + "/meta");
    const write = await fetch(location.pathname + "/comments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "Guest", body: "Denied" }),
    });
    return [meta.status, write.status, (await write.json()).error.code];
  });
  expect(result).toEqual([404, 404, "not_found"]);
  await guest.reload();
  await expect(guest.getByText(denied)).toBeVisible();
  const next = await share(owner);
  expect(next).not.toBe(url);
  const stale = await guest.context().newPage();
  await stale.goto(url);
  await expect(stale.getByText(denied)).toBeVisible();
  await guest.goto("about:blank");
  await guest.goto(next);
  await expect(
    guest.frameLocator("#preview").getByText("First draft"),
  ).toBeVisible();
});
test("private links require owner login and open even when root has no files", async ({
  owner,
  guest,
  baseURL,
}) => {
  await owner
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: baseURL,
    });
  const item = await publish(owner);
  await item.getByRole("button", { name: /Copy private/ }).click();
  await expect(owner.getByText("Private link copied")).toBeVisible();
  const url = await owner.evaluate(() => navigator.clipboard.readText());
  expect(url).toMatch(/\/?\?view=[a-f0-9-]+$/);
  await guest.goto(url);
  await expect(guest.getByLabel("Admin password")).toBeVisible();
  await owner.getByRole("button", { name: "Folders" }).click();
  await owner.getByPlaceholder("New folder name").fill("Hidden");
  await owner.getByText("Create", { exact: true }).click();
  await expect(
    owner.getByRole("dialog").getByText("Hidden", { exact: true }),
  ).toBeVisible();
  await owner.getByRole("button", { name: "Close" }).click();
  await item
    .getByLabel("Folder for Field notes")
    .selectOption({ label: "/Hidden" });
  await expect(item).toHaveCount(0);
  await owner.goto(url);
  await expect(
    owner
      .frameLocator('iframe[title="Preview Field notes"]')
      .frameLocator("#preview")
      .getByRole("heading"),
  ).toHaveText("First draft");
});
test("shared view includes expiry and removes revoked links", async ({
  owner,
}) => {
  const item = await publish(owner);
  await publish(owner, { title: "Other", slug: "other" });
  await item.getByRole("button", { name: /Share Field/ }).click();
  const dialog = owner.getByRole("dialog");
  await expect(dialog.getByText("Create share link")).toBeEnabled();
  // New links end after two weeks unless changed.
  await expect(dialog.getByLabel("Link expires")).toHaveValue("14");
  await dialog.getByLabel("Link expires").selectOption("date");
  await dialog.getByLabel(/Expiry date/).fill("2099-12-25T12:00");
  await dialog.getByText("Create share link").click();
  await expect(dialog.locator("input[readonly]")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await owner.getByRole("button", { name: "All shared" }).click();
  await expect(owner.getByText("Other", { exact: true })).toHaveCount(0);
  await expect(item).toContainText("2099");
  await item.getByRole("button", { name: /Share Field/ }).click();
  await dialog.getByText("Revoke", { exact: true }).click();
  await owner.getByText("Revoke link", { exact: true }).click();
  await expect(dialog.getByText("This artifact is private.")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(item).toHaveCount(0);
});
