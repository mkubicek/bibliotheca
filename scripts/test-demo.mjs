import { chromium, expect } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
const browser = await chromium.launch({ channel: "chrome" });
const url = pathToFileURL(resolve("dist/demo/index.html")).href;
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      offline: true,
      colorScheme: width === 390 ? "dark" : "light",
      hasTouch: width === 390,
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (r.url() !== url && !r.url().startsWith("data:")) errors.push(r.url());
    });
    await page.goto(url + "#llm");
    const password = page.getByLabel("Demo password");
    const enter = page.getByRole("button", { name: "Sign in" });
    await expect(password).toHaveValue("bibliotheca-demo");
    await expect(password).toHaveAttribute("type", "password");
    await expect(page.locator("iframe")).toHaveCount(0);
    if (width === 390) {
      await password.fill("wrong");
      await enter.click();
      await expect(page.getByRole("alert")).toBeVisible();
      await expect(page.locator("iframe")).toHaveCount(0);
      await password.fill("bibliotheca-demo");
      await password.press("Enter");
    } else await enter.click();
    const button = (name) => page.getByRole("button", { name, exact: true });
    const llm = button("Inside a language model");
    const tls = button("How TLS 1.3 works");
    const reports = page.getByRole("button", { name: /^Reports/ });
    const close = button("Close");
    await expect(llm).toBeVisible();
    await expect(tls).toBeVisible();
    await expect(reports).toBeVisible();
    const folderColor = await reports
      .locator("span")
      .last()
      .evaluate((el) => getComputedStyle(el).color);
    await expect(reports.locator("svg").first()).toHaveCSS(
      "stroke",
      folderColor,
    );
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect(button("Publish")).toBeDisabled();
    await expect(button("Sign out")).toHaveCount(0);
    await button("Settings").click();
    await expect(page.getByLabel("Token name")).toBeDisabled();
    await expect(page.getByLabel("Comment access")).toBeDisabled();
    await expect(page.getByLabel("MCP URL", { exact: true })).toHaveValue(
      "https://demo.invalid/mcp",
    );
    await expect(button("Copy MCP URL")).toBeDisabled();
    await expect(button("Create token")).toBeDisabled();
    await expect(page.getByText("Editor (demo)")).toBeVisible();
    await expect(
      page.getByText("Review assistant (demo) · Read all comments"),
    ).toBeVisible();
    await expect(button("Revoke")).toHaveCount(2);
    for (const revoke of await button("Revoke").all())
      await expect(revoke).toBeDisabled();
    await expect(page.getByLabel("Current password")).toBeVisible();
    await expect(page.getByLabel("New password")).toBeVisible();
    const labelSize = await page
      .locator('label[for="mcp-url"]')
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    for (const name of ["Access & account", "MCP", "Access tokens"]) {
      const heading = page.getByRole("heading", { name, exact: true });
      expect(
        await heading.evaluate((el) =>
          parseFloat(getComputedStyle(el).fontSize),
        ),
      ).toBeGreaterThan(labelSize);
    }
    await expect(page.getByLabel("Current password")).toBeDisabled();
    await expect(page.getByLabel("New password")).toBeDisabled();
    await expect(button("Save and sign out everywhere")).toBeDisabled();
    const choice = width === 390 ? "Light" : "Dark";
    await button(choice).click();
    await expect(page.locator("html")).toHaveCSS(
      "color-scheme",
      choice.toLowerCase(),
    );
    await button("System").click();
    await close.click();
    await button("Folders").click();
    await expect(button("Create")).toBeDisabled();
    await expect(button("Rename")).toBeDisabled();
    await expect(page.getByLabel("Move folder Reports")).toBeDisabled();
    await expect(button("Delete folder Reports")).toBeDisabled();
    await close.click();
    await expect(page.getByLabel("Select all")).toBeDisabled();
    await expect(
      page.getByLabel("Folder for Inside a language model"),
    ).toBeDisabled();
    await llm.click();
    const shell = page.frameLocator('iframe[title^="Preview "]');
    const frame = shell.frameLocator("#preview");
    const token = frame.getByRole("button", { name: "cat", exact: true });
    await expect(token).toHaveAttribute("aria-pressed", "false");
    if (width === 390) await token.tap();
    else await token.click();
    await expect(token).toHaveAttribute("aria-pressed", "true");
    await expect(frame.locator(".column").filter({ hasText: "×" })).toHaveCount(
      3,
    );
    await frame.getByText("Output", { exact: true }).click();
    await frame.getByRole("slider").press("End");
    await expect(frame.locator("output")).toHaveText("2.0");
    await close.click();
    const search = page.getByLabel("Search catalog");
    await search.fill("querySelector");
    await expect(llm).toHaveCount(0);
    await search.fill("TLS");
    await expect(llm).toHaveCount(0);
    if (width === 390) await tls.tap();
    else await tls.click();
    const hello = frame.getByText("ServerHello", { exact: true });
    if (width === 390) await hello.tap();
    else await hello.click();
    await expect(frame.getByText("Agree on handshake keys")).toBeVisible();
    await close.click();
    await search.clear();
    await reports.click();
    const report = button("Two catches, one flight");
    await expect(llm).toHaveCount(0);
    await expect(report).toBeVisible();
    await page.goBack();
    await expect(llm).toBeVisible();
    await page.goForward();
    await expect(report).toBeVisible();
    await report.click();
    await expect(frame.getByText("What to watch next")).toBeVisible();
    await expect
      .poll(() => frame.locator("img").evaluate((i) => i.naturalWidth))
      .toBeGreaterThan(0);
    await shell.getByRole("button", { name: /Comments/ }).click();
    await expect(shell.getByText(/measure whether/)).toBeVisible();
    await expect(
      shell.getByRole("button", { name: "Post comment" }),
    ).toBeDisabled();
    for (const name of ["Open directly", "Download"])
      await expect(shell.getByRole("link", { name })).toBeDisabled();
    await close.click();
    await button("Version history for Two catches, one flight").click();
    await expect(page.getByText("v2 · Current")).toBeVisible();
    await expect(button("Restore")).toBeDisabled();
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download" }).last().click();
    expect((await download).suggestedFilename()).toBe("flight-16.md");
    await button("Preview").last().click();
    const draft = page.frameLocator('iframe[title="Revision preview"]');
    await expect(draft.getByText("What changed")).toBeVisible();
    await expect(draft.getByText("What to watch next")).toHaveCount(0);
    await close.click();
    await button("Comments for Two catches, one flight").click();
    await expect(page.getByText(/measure whether/)).toBeVisible();
    await expect(page.getByLabel("Owner comment")).toBeDisabled();
    await expect(button("Post as owner")).toBeDisabled();
    await expect(button("Delete comment").first()).toBeDisabled();
    await close.click();
    await button("Library").click();
    await expect(llm).toBeVisible();
    await button("All shared").click();
    await expect(report).toBeVisible();
    await expect(llm).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await button("Settings").click();
    await button("Sign out").click();
    await expect(password).toHaveValue("bibliotheca-demo");
    await enter.click();
    await expect(llm).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
    await page.reload();
    await expect(enter).toBeVisible();
    expect(errors).toEqual([]);
    await page.close();
    console.log("Offline demo verified at " + width + "px");
  }
} finally {
  await browser.close();
}
