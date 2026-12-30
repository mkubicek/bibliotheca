import { test, expect, publish, share, pressComment } from "./fixtures";
import { epub, docx, pdf } from "../documents";
import { formats } from "../../src/server/documents/formats";
for (const [type, buffer] of [
  ["docx", docx],
  ["epub", epub],
] as const) {
  test(
    type + " supports anchored review and guest highlights",
    async ({ owner, guest }) => {
      const item = await publish(owner, {
        name: "book." + type,
        mimeType: formats[type],
        buffer,
      });
      const url = await share(owner);
      await item.getByRole("button", { name: /Preview/ }).click();
      const shell = owner.frameLocator('iframe[title="Preview Field notes"]');
      const p = shell.frameLocator("#preview").locator("p").first();
      await p.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const selection = getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      });
      await pressComment(shell);
      await shell.getByPlaceholder("Add an annotation").fill("Check reference");
      await shell.getByRole("button", { name: "Save annotation" }).click();
      await expect(p.locator("mark")).toBeVisible();
      await guest.goto(url);
      await expect(guest.frameLocator("#preview").locator("mark")).toHaveText(
        type === "docx" ? "Selectable annotation text" : "First & foremost",
      );
    },
  );
}

for (const [type, buffer] of [
  ["docx", docx],
  ["epub", epub],
] as const) {
  // The frames around a book are white, so it has to paint its own page.
  test(
    type + " is readable in dark mode and follows the theme",
    async ({ owner }) => {
      await owner.emulateMedia({ colorScheme: "dark" });
      const item = await publish(owner, {
        name: "book." + type,
        mimeType: formats[type],
        buffer,
      });
      const page = owner
        .frameLocator('iframe[title="Preview Field notes"]')
        .frameLocator("#preview")
        .locator("html");
      await item.getByRole("button", { name: /Preview/ }).click();
      await expect(page).toHaveCSS("background-color", "rgb(25, 26, 30)");
      await expect(page).toHaveCSS("color", "rgb(238, 238, 238)");

      await owner.evaluate(() =>
        localStorage.setItem("bibliotheca.theme", "light"),
      );
      // The library reopens the preview that was showing.
      await owner.reload();
      await expect(page).toHaveCSS("background-color", "rgb(255, 255, 255)");
      await expect(page).toHaveCSS("color", "rgb(23, 23, 23)");
    },
  );
}

test("pdf text can be annotated, and the highlight follows its page", async ({
  owner,
  guest,
}) => {
  const item = await publish(owner, {
    name: "report.pdf",
    mimeType: formats.pdf,
    buffer: pdf("Revenue grew twelve percent", "Costs grew as well"),
  });
  const url = await share(owner);
  await item.getByRole("button", { name: /Preview/ }).click();
  const shell = owner.frameLocator('iframe[title="Preview Field notes"]');
  const reader = shell.frameLocator("#preview");
  await reader.getByRole("button", { name: "Next" }).click();
  const line = reader.locator(".textLayer span", { hasText: "Costs grew" });
  await line.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await pressComment(shell);
  await shell.getByPlaceholder("Add an annotation").fill("Which costs?");
  await shell.getByRole("button", { name: "Save annotation" }).click();
  await expect(reader.locator("mark")).toHaveText("Costs grew as well");

  await guest.goto(url);
  const shared = guest.frameLocator("#preview");
  await expect(shared.locator("output")).toHaveText("1 / 2");
  await expect(shared.locator(".textLayer")).toContainText("Revenue grew");
  await expect(shared.locator("mark")).toHaveCount(0);
  await shared.getByRole("button", { name: "Next" }).click();
  await expect(shared.locator("mark")).toHaveText("Costs grew as well");

  // A narrower frame redraws the page to fit, highlight included.
  await guest.setViewportSize({ width: 360, height: 640 });
  await expect
    .poll(async () => (await shared.locator("#sheet").boundingBox())!.width)
    .toBeLessThanOrEqual(360);
  await expect(shared.locator("output")).toHaveText("2 / 2");
  await expect(shared.locator("mark")).toHaveText("Costs grew as well");
});

test("a quote is found across different line breaks", async ({
  owner,
  guest,
}) => {
  const item = await publish(owner, {
    name: "notes.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("First paragraph ends here.\n\nSecond one starts."),
  });
  const url = await share(owner);
  await item.getByRole("button", { name: /Preview/ }).click();
  const shell = owner.frameLocator('iframe[title="Preview Field notes"]');
  await shell
    .frameLocator("#preview")
    .locator("body")
    .evaluate((body) => {
      const [first, second] = Array.from(body.querySelectorAll("p"));
      const range = document.createRange();
      range.setStart(first.firstChild!, 0);
      range.setEnd(second.firstChild!, "Second".length);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      body.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
  await pressComment(shell);
  await shell.getByPlaceholder("Add an annotation").fill("Across blocks");
  await shell.getByRole("button", { name: "Save annotation" }).click();
  await guest.goto(url);
  await expect(guest.frameLocator("#preview").locator("mark")).not.toHaveCount(
    0,
  );
});

test.describe("on a single origin", () => {
  test.use({ singleOrigin: true });
  test("pdf text can still be annotated", async ({ owner }) => {
    const item = await publish(owner, {
      name: "report.pdf",
      mimeType: formats.pdf,
      buffer: pdf("Revenue grew twelve percent"),
    });
    await item.getByRole("button", { name: /Preview/ }).click();
    const shell = owner.frameLocator('iframe[title="Preview Field notes"]');
    const reader = shell.frameLocator("#preview");
    await reader
      .locator(".textLayer span", { hasText: "Revenue" })
      .evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const selection = getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      });
    await pressComment(shell);
    await shell.getByPlaceholder("Add an annotation").fill("Source?");
    await shell.getByRole("button", { name: "Save annotation" }).click();
    await expect(reader.locator("mark")).toHaveText(
      "Revenue grew twelve percent",
    );
  });
});
