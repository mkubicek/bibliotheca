import { test, expect } from "./fixtures";

test("mobile setup shows a credential once and copies usable client configuration", async ({
  owner,
  baseURL,
}) => {
  await owner
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: baseURL,
    });
  await owner.setViewportSize({ width: 390, height: 844 });
  const settings = owner.getByRole("button", { name: "Settings" });
  await settings.click();
  const dialog = owner.getByRole("dialog");
  const url = baseURL + "/mcp";
  const credential = dialog.getByLabel("MCP bearer credential", {
    exact: true,
  });
  await expect(dialog.getByLabel("MCP URL", { exact: true })).toHaveValue(url);
  await expect(credential).toHaveCount(0);
  await dialog.getByLabel("Token name").fill("Desktop");
  await dialog.getByLabel("Comment access").selectOption("read");
  await dialog.getByRole("button", { name: "Create token" }).click();
  await expect(credential).toHaveValue(/^[A-Za-z0-9_-]{43}$/);
  const secret = await credential.inputValue();
  await expect(dialog.getByText("Desktop · Read all comments")).toBeVisible();
  const config = JSON.parse(await dialog.locator("pre").innerText());
  expect(config.mcpServers.bibliotheca).toEqual({
    type: "http",
    url,
    headers: { Authorization: "Bearer " + secret },
  });
  for (const target of [dialog, dialog.locator("pre")])
    expect(
      await target.evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
    ).toBe(true);
  for (const [name, text] of [
    ["Copy MCP URL", url],
    ["Copy MCP bearer credential", secret],
    ["Copy JSON", JSON.stringify(config, null, 2)],
  ]) {
    await dialog.getByRole("button", { name }).click();
    await expect
      .poll(() => owner.evaluate(() => navigator.clipboard.readText()))
      .toBe(text);
  }
  await dialog.getByRole("button", { name: "Close" }).click();
  await settings.click();
  await expect(dialog.getByText("Desktop")).toBeVisible();
  await expect(credential).toHaveCount(0);
  await expect(dialog.locator("pre")).toHaveCount(0);
});
test("revoking one token disconnects only that client", async ({
  owner,
  request,
}) => {
  await owner.getByRole("button", { name: "Settings" }).click();
  const dialog = owner.getByRole("dialog");
  async function issue(name: string) {
    await dialog.getByLabel("Token name").fill(name);
    await dialog.getByRole("button", { name: "Create token" }).click();
    await expect(dialog.getByText(name, { exact: true })).toBeVisible();
    return dialog
      .getByLabel("MCP bearer credential", { exact: true })
      .inputValue();
  }
  const first = await issue("Laptop");
  const second = await issue("Office");
  const status = async (secret: string) =>
    (
      await request.post("/mcp", {
        headers: {
          authorization: "Bearer " + secret,
          accept: "application/json, text/event-stream",
        },
        data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      })
    ).status();
  expect(await status(first)).toBe(200);
  owner.once("dialog", (d) => d.accept());
  await dialog
    .getByText("Laptop", { exact: true })
    .locator("..")
    .getByRole("button", { name: "Revoke" })
    .click();
  await expect(dialog.getByText("Laptop")).toHaveCount(0);
  expect(await status(first)).toBe(401);
  expect(await status(second)).toBe(200);
});
