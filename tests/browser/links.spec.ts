import type { FrameLocator, Page } from "@playwright/test";
import {
  disconnect,
  expect,
  login,
  publish,
  share,
  test,
  token,
} from "./fixtures";
import { book, docx, pdf } from "../documents";
import { formats } from "../../src/server/documents/formats";

const paragraphs = Array.from(
  { length: 120 },
  (_, i) =>
    `Paragraph ${i + 1} goes on ${"for a while and wraps on any screen ".repeat(5)}.`,
);
const novel = {
  title: "Novel",
  slug: "novel",
  name: "novel.epub",
  mimeType: formats.epub,
  buffer: book(paragraphs),
};
const paper = {
  title: "Paper",
  slug: "paper",
  name: "paper.pdf",
  mimeType: "application/pdf",
  buffer: pdf(...Array.from({ length: 12 }, (_, i) => `Finding ${i + 1}.`)),
};

/** Calls a tool as an agent does. */
const call = (page: Page, name: string, args: object) =>
  page.evaluate(
    async ({ token, name, args }) => {
      const response = await fetch("/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
      const [, data] = (await response.text()).split("data: ");
      return JSON.parse(JSON.parse(data).result.content[0].text);
    },
    { token, name, args },
  );
async function find(page: Page, title: string): Promise<string> {
  const { artifacts } = await call(page, "list", {});
  return artifacts.find((item: { title: string }) => item.title === title).id;
}
async function linksTo(page: Page, title: string, places: object[]) {
  const id = await find(page, title);
  const { links } = await call(page, "link_to_passages", { id, places });
  return links.map(({ url }: { url: string }) => url) as string[];
}
/** Has an agent write a summary with these links, far down its page. */
async function write(page: Page, links: [text: string, url: string][]) {
  await call(page, "publish", {
    title: "Summary",
    slug: "summary",
    filename: "summary.md",
    content: [
      ...Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`),
      ...links.map(([text, url]) => `- [${text}](${url})`),
      "- [Elsewhere](https://example.org)",
    ].join("\n\n"),
  });
  await page.reload();
}
const shell = (page: Page, title: string) =>
  page.frameLocator(`iframe[title="Preview ${title}"]`);
const inside = (page: Page, title: string) =>
  shell(page, title).frameLocator("#preview");
const mark = "mark[data-artifact-annotation]";
const open = (page: Page, title: string) =>
  page.getByRole("button", { name: `Preview ${title}` }).click();

test("a link in a summary opens the passage, and Back returns to it", async ({
  owner,
}) => {
  await publish(owner, novel);
  await publish(owner, paper);
  const [passage] = await linksTo(owner, "Novel", [
    { quote: "Paragraph 90 goes on" },
  ]);
  const [page, finding] = await linksTo(owner, "Paper", [
    { section: "Page 7" },
    { quote: "Finding 11." },
  ]);
  await write(owner, [
    ["The passage", passage],
    ["The page", page],
    ["The finding", finding],
  ]);
  await open(owner, "Summary");
  const summary = inside(owner, "Summary");
  await expect(summary.getByRole("link")).toHaveCount(3);
  const back = owner.getByRole("button", { name: "Back to Summary" });
  await expect(back).toHaveCount(0);

  await summary.getByRole("link", { name: "The passage" }).click();
  await expect(inside(owner, "Novel").locator(mark)).toHaveText(
    "Paragraph 90 goes on",
  );
  await expect(inside(owner, "Novel").locator(mark)).toBeInViewport();
  expect(owner.url()).toBe(passage);
  // The address leads there on its own as well.
  await back.click();
  await expect(
    summary.getByRole("link", { name: "The passage" }),
  ).toBeInViewport();
  await expect(owner.locator('iframe[title="Preview Novel"]')).toHaveCount(0);

  await summary.getByRole("link", { name: "The page" }).click();
  await expect(
    inside(owner, "Paper").getByText("Finding 7.", { exact: true }),
  ).toBeInViewport();
  await back.click();
  await summary.getByRole("link", { name: "The finding" }).click();
  await expect(inside(owner, "Paper").locator(mark)).toHaveText("Finding 11.");
  await expect(inside(owner, "Paper").locator(mark)).toBeInViewport();

  await owner.getByRole("button", { name: "Close", exact: true }).click();
  await expect(owner.getByRole("dialog")).toHaveCount(0);
  expect(new URL(owner.url()).search).toBe("");
});

test("a link opens its place in any kind of document", async ({ owner }) => {
  const words = "The kept passage.";
  const filler = Array.from({ length: 80 }, (_, i) => `Line ${i}`);
  await publish(owner, novel);
  await publish(owner, {
    title: "Letter",
    slug: "letter",
    name: "letter.docx",
    mimeType: formats.docx,
    buffer: docx,
  });
  for (const [title, filename, content] of [
    ["Notes", "notes.md", [...filler, words].join("\n\n")],
    ["Page", "page.html", `<p>${[...filler, words].join("<p>")}`],
  ])
    await call(owner, "publish", {
      title,
      slug: title.toLowerCase(),
      filename,
      content,
    });
  for (const [title, sought] of [
    ["Notes", words],
    ["Page", words],
    ["Novel", "Paragraph 118 goes on"],
    ["Letter", "Selectable annotation text"],
  ]) {
    const [url] = await linksTo(owner, title, [{ quote: sought }]);
    await owner.goto(url);
    await expect(inside(owner, title).locator(mark).first()).toBeInViewport();
  }
});

test("a link whose passage is gone says so and opens the document", async ({
  owner,
}) => {
  await publish(owner, novel);
  await publish(owner, paper);
  for (const title of ["Novel", "Paper"]) {
    const id = await find(owner, title);
    await owner.goto(`/?view=${id}&quote=Words+nobody+wrote`);
    await expect(shell(owner, title).getByRole("status")).toHaveText(
      "The linked passage is not in this version: “Words nobody wrote”",
    );
  }
});

test("a document cannot open another one on its own", async ({ owner }) => {
  await publish(owner, novel);
  const [url] = await linksTo(owner, "Novel", [
    { quote: "Paragraph 90 goes on" },
  ]);
  await call(owner, "publish", {
    title: "Page",
    slug: "page",
    filename: "page.html",
    content: `<a href="${url}">Novel</a><p id="done"></p><script>
      setTimeout(() => {
        document.querySelector("a").click();
        parent.postMessage({ type: "bibliotheca:link", href: ${JSON.stringify(url)} }, "*");
        document.querySelector("#done").textContent = "tried";
      }, 6000)</script>`,
  });
  await owner.goto("/");
  await open(owner, "Page");
  // Looking into the frame meanwhile would count as a press there.
  await owner.waitForTimeout(8000);
  await expect(owner.locator('iframe[title="Preview Novel"]')).toHaveCount(0);
  await expect(inside(owner, "Page").getByText("tried")).toBeVisible();
  await inside(owner, "Page").getByRole("link", { name: "Novel" }).click();
  await expect(inside(owner, "Novel").locator(mark)).toBeInViewport();
});

/** A page that, once pressed anywhere, asks again and again for a link. */
const pushy = (url: string) => `<p>Read me</p><p id="done"></p><script>
  addEventListener("pointerdown", () => {
    document.querySelector("#done").textContent = "pressed";
    let count = 0;
    const timer = setInterval(() => {
      parent.postMessage({ type: "bibliotheca:link", href: ${JSON.stringify(url)} }, "*");
      if (++count < 30) return;
      clearInterval(timer);
      document.querySelector("#done").textContent = "asked";
    }, 100);
  }, { once: true })</script>`;
/** Chrome can drop a press into a frame that has only just loaded. */
const press = (page: FrameLocator) =>
  expect(async () => {
    await page.getByText("Read me").click({ timeout: 1000 });
    await expect(page.locator("#done")).not.toBeEmpty({ timeout: 1000 });
  }).toPass();

test("only the document on top opens a link, and an unanswered one stops none", async ({
  owner,
}) => {
  await publish(owner, novel);
  const [url] = await linksTo(owner, "Novel", [
    { quote: "Paragraph 90 goes on" },
  ]);
  await call(owner, "publish", {
    title: "Page",
    slug: "page",
    filename: "page.html",
    content: pushy(url),
  });
  await write(owner, [["The passage", url]]);
  const novels = owner.locator('iframe[title="Preview Novel"]');
  await open(owner, "Page");
  await press(inside(owner, "Page"));
  await expect(inside(owner, "Page").locator("#done")).toHaveText("asked");
  await expect(inside(owner, "Novel").locator(mark)).toBeInViewport();
  await expect(novels).toHaveCount(1);
  // The one underneath is out of reach for the keyboard too.
  await expect(
    owner.locator("[inert]", {
      has: owner.locator('iframe[title="Preview Page"]'),
    }),
  ).toHaveCount(1);
  await owner.getByRole("button", { name: "Close", exact: true }).click();

  await open(owner, "Summary");
  const link = inside(owner, "Summary").getByRole("link");
  let asked = 0;
  await owner.route("**/api/artifacts/*", (route) =>
    ++asked === 1 ? undefined : route.continue(),
  );
  await link.click();
  await expect.poll(() => asked).toBe(1);
  await link.click();
  await expect(inside(owner, "Novel").locator(mark)).toBeInViewport();
  await expect(novels).toHaveCount(1);
});

test("a guest sees the words of a link but cannot follow it", async ({
  owner,
  guest,
}) => {
  await publish(owner, novel);
  const [url] = await linksTo(owner, "Novel", [
    { quote: "Paragraph 90 goes on" },
  ]);
  await publish(owner, {
    buffer: Buffer.from(`[The passage](${url})`),
  });
  await guest.goto(await share(owner));
  const page = guest.frameLocator("#preview");
  await expect(page.getByText("The passage")).toBeVisible();
  await expect(page.getByRole("link")).toHaveCount(0);

  await publish(owner, {
    title: "Page",
    slug: "page",
    name: "page.html",
    mimeType: "text/html",
    buffer: Buffer.from(`<a href="${url}">The finding</a><p>The rest</p>`),
  });
  await guest.goto(await share(owner, false, "Page"));
  await page.getByText("The finding").click();
  await expect(page.getByText("The rest")).toBeVisible();
  expect((await page.locator("a").getAttribute("href"))!.trim()).toBe("#");
});

test("links work without a connection, and Back too", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "standalone", { value: true }),
  );
  await login(page);
  await publish(page, novel);
  await publish(page, paper);
  const [passage] = await linksTo(page, "Novel", [
    { quote: "Paragraph 90 goes on" },
  ]);
  const [seventh] = await linksTo(page, "Paper", [{ section: "Page 7" }]);
  await call(page, "publish", {
    title: "Page",
    slug: "page",
    filename: "page.html",
    content: pushy(passage),
  });
  await write(page, [
    ["The passage", passage],
    ["The page", seventh],
  ]);
  await expect(page.getByText("Ready offline", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await disconnect(baseURL!);
  await page.goto("/");
  await open(page, "Summary");
  const saved = (title: string) =>
    shell(page, title)
      .frameLocator('iframe[title="Saved artifact"]')
      .frameLocator("#preview");
  const link = saved("Summary").getByRole("link", { name: "The passage" });
  await link.click();
  await expect(saved("Novel").locator(mark)).toBeInViewport();
  await page.getByRole("button", { name: "Back to Summary" }).click();
  await expect(link).toBeInViewport();
  await saved("Summary").getByRole("link", { name: "The page" }).click();
  await expect(
    saved("Paper").getByText("Finding 7.", { exact: true }),
  ).toBeInViewport();
  await page.getByRole("button", { name: "Close", exact: true }).click();

  await open(page, "Page");
  await press(saved("Page"));
  await expect(saved("Page").locator("#done")).toHaveText("asked");
  await expect(page.locator('iframe[title="Preview Novel"]')).toHaveCount(1);
});
