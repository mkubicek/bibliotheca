import type { Page } from "@playwright/test";
import {
  annotate,
  disconnect,
  expect,
  login,
  publish,
  report,
  share,
  test,
} from "./fixtures";
import { bookmarkedPdf, book } from "../documents";
import { formats } from "../../src/server/documents/formats";

const paragraphs = Array.from(
  { length: 120 },
  (_, i) =>
    `Paragraph ${i + 1} goes on ${"for a while and wraps on any screen ".repeat(5)}.`,
);
const quote = (number: number) => ({ quote: `Paragraph ${number} goes on` });
const novel = {
  name: "novel.epub",
  mimeType: formats.epub,
  buffer: book(paragraphs),
};
const pyramid = {
  question: "Does it go on?",
  answer: "It goes on, because nobody stops it.",
  points: [
    { text: "It starts by going on.", sources: [quote(2)] },
    {
      text: "Nobody stops it.",
      sources: [quote(60)],
      points: [
        { text: "Not in the middle.", sources: [quote(61), quote(75)] },
        { text: "Not at the end.", sources: [quote(118)] },
      ],
    },
  ],
};

/** Saves a summary as an agent does, over MCP. */
async function summarise(page: Page, summary: object = pyramid) {
  const answer = await page.evaluate(
    async ({ summary, title }) => {
      const { csrfToken } = await (await fetch("/api/session")).json();
      const { bearerToken } = await (
        await fetch("/api/tokens", {
          method: "POST",
          headers: {
            "X-CSRF-Token": csrfToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ name: "Claude", commentAccess: "write" }),
        })
      ).json();
      const { artifacts } = await (await fetch("/api/artifacts")).json();
      const { id, revision } = artifacts.find(
        (item: { title: string }) => item.title === title,
      );
      const response = await fetch("/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + bearerToken,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "save_summary",
            arguments: { id, revision, model: "opus", ...summary },
          },
        }),
      });
      const [, data] = (await response.text()).split("data: ");
      return JSON.parse(JSON.parse(data).result.content[0].text);
    },
    { summary, title: report.title },
  );
  expect(answer).toMatchObject({ saved: true });
  // Asking for a session above took over the token the open page was using.
  await page.reload();
  return answer.url as string;
}
const shell = (page: Page) =>
  page.frameLocator(`iframe[title="Preview ${report.title}"]`);
const mark = "mark[data-artifact-annotation]";

test("a summary opens from the library and leads to its passages and back", async ({
  owner,
}) => {
  await publish(owner, novel);
  await expect(
    owner.getByRole("button", { name: "Summary of Field notes" }),
  ).toHaveCount(0);
  await summarise(owner);
  await owner.getByRole("button", { name: "Summary of Field notes" }).click();
  const frame = shell(owner);
  const reader = frame.frameLocator("#preview");
  const panel = frame.locator("#summaryPanel");
  await expect(panel.getByText(pyramid.answer)).toBeVisible();
  await expect(panel.getByText("Claude · opus")).toBeVisible();
  await expect(panel.getByText("It starts by going on.")).toBeVisible();
  // The points below the key points wait until they are wanted.
  await expect(panel.getByText("Not in the middle.")).toBeHidden();
  await panel.getByRole("button", { name: "2 supporting points" }).click();
  await expect(panel.getByText("Not in the middle.")).toBeVisible();

  const source = panel.getByRole("button", { name: /Paragraph 75 / });
  await source.click();
  await expect(reader.locator(mark)).toHaveText("Paragraph 75 goes on");
  await expect(reader.locator(mark)).toBeInViewport();
  await expect(source).toHaveAttribute("aria-current", "true");
  // Beside the document on a wide screen, so there is no need to reopen it.
  await expect(panel.getByText(pyramid.answer)).toBeVisible();
  await panel.getByRole("button", { name: /Paragraph 2 / }).click();
  await expect(reader.locator(mark)).toHaveText("Paragraph 2 goes on");
  await expect(reader.locator(mark)).toBeInViewport();

  // The two panels take turns, and the highlight leads back to its point.
  await frame.getByRole("button", { name: "Comments", exact: true }).click();
  await expect(panel).toBeHidden();
  await reader.locator(mark).click();
  await expect(panel).toBeVisible();
  await expect(
    panel.getByRole("button", { name: /Paragraph 2 / }),
  ).toBeInViewport();
  await frame.getByRole("button", { name: "Close summary" }).click();
  await expect(reader.locator(mark)).toHaveCount(0);
  // Closed is closed for the keyboard too.
  await expect(panel.getByText(pyramid.answer)).toBeHidden();
});

test("a reference pressed while the document loads is followed once it is there", async ({
  owner,
}) => {
  await publish(owner, novel);
  const url = await summarise(owner);
  await owner.route("**/preview-content*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await owner.goto(url);
  const frame = shell(owner);
  await frame.getByRole("button", { name: /Paragraph 60 / }).click();
  const highlight = frame.frameLocator("#preview").locator(mark);
  await expect(highlight).toHaveText("Paragraph 60 goes on");
  await expect(highlight).toBeInViewport();
});

test("references show passages on short slides and in a folded section", async ({
  owner,
}) => {
  const slides = Array.from(
    { length: 30 },
    (_, i) => `Slide ${i + 1} is short`,
  );
  const name = (number: number) => `Slide ${number} is short`;
  await publish(owner, {
    name: "deck.pdf",
    mimeType: formats.pdf,
    buffer: bookmarkedPdf(slides, []),
  });
  // Page 1 and these are drawn at once, though many pages lie between them.
  const wanted = [8, 9, 10];
  const url = await summarise(owner, {
    answer: "The slides are short.",
    points: wanted.map((number) => ({
      text: `Number ${number} too.`,
      sources: [{ quote: name(number) }],
    })),
  });
  const frame = shell(owner);
  const reader = frame.frameLocator("#preview");
  for (const number of wanted) {
    await owner.goto(url);
    await expect(reader.locator('[data-page="1"] canvas')).toBeVisible();
    await frame
      .getByRole("button", { name: `Page ${number}`, exact: true })
      .click();
    await expect(reader.locator(mark)).toHaveText(name(number));
  }

  await owner.goto("/");
  await owner.getByRole("button", { name: "Replace Field notes" }).click();
  const dialog = owner.getByRole("dialog");
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "page.html",
    mimeType: "text/html",
    buffer: Buffer.from(
      `<h1>Page</h1>${"<p>Line</p>".repeat(80)}<details><summary>More</summary><p>The finding.</p></details>`,
    ),
  });
  await dialog
    .getByRole("button", { name: /Replace/ })
    .last()
    .click();
  await expect(dialog).toHaveCount(0);
  await owner.goto(
    await summarise(owner, {
      answer: "There is a finding.",
      points: [{ text: "Here.", sources: [{ quote: "The finding." }] }],
    }),
  );
  await frame.getByRole("button", { name: "Page", exact: true }).click();
  await expect(reader.locator(mark)).toBeInViewport();
});

test("a reference in a PDF turns to its page, beside a comment on the same text", async ({
  owner,
}) => {
  const pages = Array.from({ length: 40 }, (_, i) => `Text of page ${i + 1}.`);
  await publish(owner, {
    name: "long.pdf",
    mimeType: formats.pdf,
    buffer: bookmarkedPdf(pages, []),
  });
  await owner.getByRole("button", { name: "Preview Field notes" }).click();
  await annotate(owner, "Text of page 1");
  await owner.getByRole("button", { name: "Close" }).last().click();
  const url = await summarise(owner, {
    answer: "There are many pages.",
    points: [
      // Only what follows tells it from the other pages.
      {
        text: "Page 33 exists.",
        sources: [{ quote: "Text of page", suffix: "33" }],
      },
      {
        text: "So does the first.",
        sources: [{ quote: "Text of page 1." }],
      },
    ],
  });
  await owner.goto(url);
  const frame = shell(owner);
  const reader = frame.frameLocator("#preview");
  await frame.getByRole("button", { name: "Page 33" }).click();
  await expect(
    reader.locator('[data-page="33"]').locator(mark),
  ).toBeInViewport();
  await frame.getByRole("button", { name: "Page 1", exact: true }).click();
  await expect(reader.locator(mark).first()).toBeInViewport();
  // The comment on this text still opens by its highlight.
  await reader.locator(mark).last().click();
  await expect(frame.locator("#commentsPanel")).toBeVisible();
  await expect(frame.locator(".comment.focused")).toContainText("Look at");
});

test("on a phone the summary makes way for the passage, and can be deleted", async ({
  owner,
}) => {
  await publish(owner, novel);
  const url = await summarise(owner);
  await owner.setViewportSize({ width: 390, height: 844 });
  await owner.goto(url);
  const frame = shell(owner);
  const panel = frame.locator("#summaryPanel");
  await expect(panel).toBeInViewport();
  await panel.getByRole("button", { name: "Expand all" }).click();
  await panel.getByRole("button", { name: /Paragraph 118 / }).click();
  await expect(frame.frameLocator("#preview").locator(mark)).toBeInViewport();
  // Closed, it has no width left.
  await expect.poll(async () => (await panel.boundingBox())!.width).toBe(0);

  await frame.getByRole("button", { name: "Summary", exact: true }).click();
  // Where the reader left it, with its points still open.
  await expect(panel.getByText("Not at the end.")).toBeVisible();
  await panel.getByRole("button", { name: "Delete" }).click();
  await panel.getByRole("button", { name: "Delete this summary?" }).click();
  await expect(
    frame.getByRole("button", { name: "Summary", exact: true }),
  ).toBeHidden();
  await owner.goto("/");
  await expect(
    owner.getByRole("button", { name: "Summary of Field notes" }),
  ).toHaveCount(0);
});

test("a new version keeps the references it can, and guests get no summary", async ({
  owner,
  guest,
}) => {
  await publish(owner, novel);
  await summarise(owner);
  await owner.getByRole("button", { name: "Replace " + report.title }).click();
  const dialog = owner.getByRole("dialog");
  await dialog.locator('input[type="file"]').setInputFiles({
    ...novel,
    buffer: book([
      "A new beginning.",
      ...paragraphs.filter((text) => !text.startsWith("Paragraph 2 ")),
    ]),
  });
  await dialog.getByRole("button", { name: "Replace file" }).click();
  await expect(dialog).toHaveCount(0);
  await owner.getByRole("button", { name: "Summary of Field notes" }).click();
  const frame = shell(owner);
  await expect(frame.getByText("Written for version 1.")).toBeVisible();
  await expect(
    frame.getByRole("button", { name: /Paragraph 2 / }),
  ).toBeDisabled();
  await frame.getByRole("button", { name: /Paragraph 60 / }).click();
  await expect(frame.frameLocator("#preview").locator(mark)).toBeInViewport();
  await owner.getByRole("button", { name: "Close" }).last().click();

  await guest.goto(await share(owner));
  await expect(
    guest.frameLocator("#preview").getByText("A new beginning."),
  ).toBeVisible();
  await expect(
    guest.getByRole("button", { name: "Summary", exact: true }),
  ).toBeHidden();
  await expect(guest.getByText(pyramid.answer)).toHaveCount(0);
});

test("the summary can be read without a connection", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "standalone", { value: true }),
  );
  await login(page);
  await publish(page, novel);
  await summarise(page);
  await expect(page.getByText("Ready offline", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await disconnect(baseURL!);
  await page.goto("/");
  await page.getByRole("button", { name: "Summary of Field notes" }).click();
  const saved = shell(page).frameLocator('iframe[title="Saved artifact"]');
  await expect(saved.getByText(pyramid.answer)).toBeVisible();
  await saved.getByRole("button", { name: /Paragraph 60 / }).click();
  await expect(saved.frameLocator("#preview").locator(mark)).toBeInViewport();
  // Deleting needs the server.
  await expect(saved.getByRole("button", { name: "Delete" })).toHaveCount(0);
});
