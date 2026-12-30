import { test, expect, publish, share, pressComment } from "./fixtures";

test("an owner can annotate selected text and a guest sees the saved highlight", async ({
  owner,
  guest,
}) => {
  const item = await publish(owner, {
    buffer: Buffer.from("Selectable annotation text"),
  });
  const url = await share(owner);
  await item.getByRole("button", { name: /Preview/ }).click();
  const trustedShell = owner.frameLocator(
    'iframe[title="Preview Field notes"]',
  );
  const rawFrame = trustedShell.frameLocator("#preview");
  await rawFrame.locator("p").evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await pressComment(trustedShell);
  await trustedShell
    .getByPlaceholder("Add an annotation")
    .fill("Selection annotation");
  await trustedShell.getByRole("button", { name: "Save annotation" }).click();
  await expect(
    trustedShell.getByText("Selection annotation", { exact: true }),
  ).toBeVisible();
  await expect(
    rawFrame.locator("mark[data-artifact-annotation]"),
  ).toContainText("Selectable annotation text");

  const directPage = owner.context().waitForEvent("page");
  await trustedShell.getByRole("link", { name: "Open directly" }).click();
  const direct = await directPage;
  await expect(
    direct.frameLocator("#preview").locator("mark[data-artifact-annotation]"),
  ).toHaveText("Selectable annotation text");
  await direct.close();
  await owner.getByRole("button", { name: "Close", exact: true }).click();
  await item.getByRole("button", { name: /Rename/ }).click();
  await owner.getByLabel("Title", { exact: true }).fill("Edited title");
  await owner.getByText("Save changes").click();
  await expect(owner.getByText("Edited title", { exact: true })).toBeVisible();
  await guest.goto(url);
  await expect(
    guest.frameLocator("#preview").locator("mark[data-artifact-annotation]"),
  ).toHaveText("Selectable annotation text");
  await guest.getByRole("button", { name: /Comments/ }).click();
  await expect(
    guest.getByText("Selection annotation", { exact: true }),
  ).toBeVisible();
});
