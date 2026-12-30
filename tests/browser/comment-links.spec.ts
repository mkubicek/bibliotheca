import { test, expect, publish, pressComment } from "./fixtures";
import { pdf } from "../documents";
import type { Page } from "@playwright/test";

async function annotate(owner: Page, text: string) {
  const shell = owner.frameLocator('iframe[title="Preview Field notes"]');
  await shell
    .frameLocator("#preview")
    .getByText(text)
    .evaluate((element) => {
      // A reader selects what is on screen.
      element.scrollIntoView({ block: "center" });
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
  await pressComment(shell);
  await shell.getByPlaceholder("Add an annotation").fill("Look at " + text);
  await shell.getByRole("button", { name: "Save annotation" }).click();
  await expect(shell.getByText("Look at " + text)).toBeVisible();
}

async function copiedLink(owner: Page) {
  await owner.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await owner.getByRole("button", { name: /Comments for/ }).click();
  await owner.getByRole("button", { name: "Copy link to comment" }).click();
  const link = await owner.evaluate(() => navigator.clipboard.readText());
  await owner.getByRole("button", { name: "Close" }).click();
  return link;
}

test("a comment link opens the artifact at that comment", async ({ owner }) => {
  const item = await publish(owner, {
    name: "notes.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(
      "Top\n\n" + "filler\n\n".repeat(80) + "The claim at the bottom",
    ),
  });
  await item.getByRole("button", { name: /Preview/ }).click();
  await annotate(owner, "The claim at the bottom");
  await owner.getByRole("button", { name: "Close" }).last().click();

  const link = await copiedLink(owner);
  expect(link).toMatch(/\/\?view=[0-9a-f-]{36}&comment=[0-9a-f-]{36}$/);
  await owner.goto(link);
  const shell = owner.frameLocator('iframe[title="Preview Field notes"]');
  await expect(shell.locator(".comment.focused")).toContainText("Look at");
  await expect(shell.frameLocator("#preview").locator("mark")).toBeInViewport();
});

test("a comment link turns a PDF to the right page", async ({
  owner,
  guest,
}) => {
  const item = await publish(owner, {
    name: "report.pdf",
    mimeType: "application/pdf",
    buffer: pdf("Page one", "Page two", "The third page claim"),
  });
  await item.getByRole("button", { name: /Preview/ }).click();
  const reader = owner
    .frameLocator('iframe[title="Preview Field notes"]')
    .frameLocator("#preview");
  await reader.getByRole("button", { name: "Next" }).click();
  await reader.getByRole("button", { name: "Next" }).click();
  await annotate(owner, "The third page claim");
  await owner.getByRole("button", { name: "Close" }).last().click();

  const link = await copiedLink(owner);
  await owner.goto(link);
  await expect(reader.getByLabel("Page", { exact: true })).toHaveValue("3");
  await expect(reader.locator("mark")).toBeVisible();

  // The link leads into the library: without its sign-in it shows nothing.
  await guest.goto(link);
  await expect(guest.getByLabel("Admin password")).toBeVisible();
});
