import { test, expect, publish, share, pressComment } from "./fixtures";
import type { FrameLocator, Page } from "@playwright/test";

const filler = "Filler paragraph.\n\n".repeat(60);
const notes = Buffer.from(
  "The claim at the top\n\n" + filler + "The claim at the bottom",
);

async function open(owner: Page) {
  const item = await publish(owner, {
    name: "notes.md",
    mimeType: "text/markdown",
    buffer: notes,
  });
  await item.getByRole("button", { name: /Preview/ }).click();
  const shell = owner.frameLocator('iframe[title="Preview Field notes"]');
  return { item, shell, doc: shell.frameLocator("#preview") };
}
/** Selects as a long press does: no mouse or key event follows. */
async function select(doc: FrameLocator, text: string) {
  await doc.getByText(text).evaluate((element) => {
    element.scrollIntoView({ block: "center" });
    const range = document.createRange();
    range.selectNodeContents(element);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
}
async function annotate(shell: FrameLocator, text: string, note: string) {
  const doc = shell.frameLocator("#preview");
  await select(doc, text);
  await pressComment(shell);
  await shell.getByPlaceholder("Add an annotation").fill(note);
  await shell
    .getByPlaceholder("Add an annotation")
    .press("ControlOrMeta+Enter");
  await expect(shell.locator(".comment", { hasText: note })).toBeAttached();
}

test("selecting text changes nothing until Comment is pressed", async ({
  owner,
}) => {
  const { shell, doc } = await open(owner);
  const panel = shell.locator("#commentsPanel");
  await select(doc, "The claim at the top");
  const offer = doc.getByRole("button", { name: "Comment", exact: true });
  await expect(offer).toBeInViewport();
  await expect(panel).toHaveAttribute("aria-hidden", "true");

  await pressComment(shell);
  await expect(panel).toHaveAttribute("aria-hidden", "false");
  await expect(shell.locator("#selectedQuote")).toHaveText(
    "The claim at the top",
  );
  await expect(offer).toBeHidden();
  await shell.getByPlaceholder("Add an annotation").press("Escape");
  await expect(shell.locator("#annotationForm")).toBeHidden();
});

test("a highlight and its comment lead to each other", async ({ owner }) => {
  const { shell, doc } = await open(owner);
  await annotate(shell, "The claim at the top", "First note");
  await annotate(shell, "The claim at the bottom", "Second note");
  await shell.getByRole("button", { name: "Close comments" }).click();

  const panel = shell.locator("#commentsPanel");
  await doc.locator("mark", { hasText: "bottom" }).click();
  await expect(panel).toHaveAttribute("aria-hidden", "false");
  await expect(shell.locator(".comment.focused")).toContainText("Second note");

  const top = doc.locator("mark", { hasText: "top" });
  await expect(top).not.toBeInViewport();
  await shell.getByText("First note").click();
  await expect(top).toBeInViewport();
  // And again, after having scrolled away from it.
  await doc.locator("mark", { hasText: "bottom" }).scrollIntoViewIfNeeded();
  await shell.getByText("First note").click();
  await expect(top).toBeInViewport();
});

test("a comment's link can be copied where it is read", async ({
  owner,
  baseURL,
}) => {
  await owner.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const { shell } = await open(owner);
  await annotate(shell, "The claim at the top", "Check this");
  await shell.getByRole("button", { name: "Copy link" }).click();
  await expect(shell.getByRole("button", { name: "Copied" })).toBeVisible();
  const link = await owner.evaluate(() => navigator.clipboard.readText());
  expect(link.startsWith(baseURL + "/?view=")).toBe(true);
  expect(link).toMatch(/&comment=[0-9a-f-]{36}$/);
  await owner.goto(link);
  await expect(
    owner
      .frameLocator('iframe[title="Preview Field notes"]')
      .locator(".comment.focused"),
  ).toContainText("Check this");
});

test("a guest follows highlights but is offered no comment button or link", async ({
  owner,
  guest,
}) => {
  const { item, shell } = await open(owner);
  await annotate(shell, "The claim at the top", "Visible to guests");
  await owner.getByRole("button", { name: "Close", exact: true }).click();
  await expect(item).toBeVisible();
  await guest.goto(await share(owner));
  const doc = guest.frameLocator("#preview");
  await doc.locator("mark").click();
  await expect(guest.locator(".comment.focused")).toContainText(
    "Visible to guests",
  );
  await expect(guest.getByRole("button", { name: "Copy link" })).toHaveCount(0);
  await select(doc, "The claim at the bottom");
  await guest.waitForTimeout(600);
  await expect(
    doc.getByRole("button", { name: "Comment", exact: true }),
  ).toHaveCount(0);
});

test("an artifact's own styles cannot hide the comment button", async ({
  owner,
}) => {
  const item = await publish(owner, {
    name: "page.html",
    mimeType: "text/html",
    buffer: Buffer.from(
      "<!doctype html><style>bibliotheca-comment,button{display:none!important}body{position:relative;top:40px}</style><p>Styled claim</p>",
    ),
  });
  await item.getByRole("button", { name: /Preview/ }).click();
  const shell = owner.frameLocator('iframe[title="Preview Field notes"]');
  const doc = shell.frameLocator("#preview");
  await select(doc, "Styled claim");
  await expect(
    doc.getByRole("button", { name: "Comment", exact: true }),
  ).toBeInViewport();
});
