import { test, expect, publish, share, pressComment } from "./fixtures";

test("the owner replies and resolves in the preview; a guest sees neither", async ({
  owner,
  guest,
}) => {
  const item = await publish(owner);
  const url = await share(owner);
  await item.getByRole("button", { name: /Preview/ }).click();
  const shell = owner.frameLocator('iframe[title="Preview Field notes"]');
  const text = shell.frameLocator("#preview").getByText("First draft");
  await text.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await pressComment(shell);
  await shell.getByPlaceholder("Add an annotation").fill("Is this current?");
  await shell.getByRole("button", { name: "Save annotation" }).click();

  await shell.getByRole("button", { name: "Reply", exact: true }).click();
  await shell.getByPlaceholder(/only you and your agents/).fill("Yes it is");
  await shell.getByRole("button", { name: "Send reply" }).click();
  await expect(shell.locator(".comment.reply")).toContainText("Yes it is");

  await shell.getByRole("button", { name: "Resolve" }).click();
  await expect(shell.locator(".comment.resolved")).toContainText("Resolved");
  await expect(shell.frameLocator("#preview").locator("mark")).toHaveCount(0);
  await shell.getByRole("button", { name: "Reopen" }).click();
  await expect(shell.frameLocator("#preview").locator("mark")).toHaveCount(1);

  await guest.goto(url);
  await guest.getByRole("button", { name: /Comments/ }).click();
  await expect(guest.getByText("Is this current?")).toBeVisible();
  await expect(guest.getByText("Yes it is")).toHaveCount(0);
  await expect(guest.getByRole("button", { name: "Reply" })).toHaveCount(0);
});

test("a token may write comments only when allowed, and a question surfaces", async ({
  owner,
}) => {
  await publish(owner);
  await owner.getByRole("button", { name: "Settings" }).click();
  await owner.getByLabel("Token name").fill("Writer");
  await owner.getByLabel("Comment access").selectOption("write");
  await owner.getByRole("button", { name: "Create token" }).click();
  await expect(
    owner.getByText("Writer · Read and answer your comments"),
  ).toBeVisible();
  const configuration = await owner.locator("pre").first().textContent();
  const token = configuration!.match(/Bearer ([\w-]+)/)![1];
  await owner.keyboard.press("Escape");

  const origin = new URL(owner.url()).origin;
  const rpc = async (name: string, args: object) => {
    const response = await owner.request.post(`${origin}/mcp`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json, text/event-stream",
      },
      data: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      },
    });
    const { result } = JSON.parse((await response.text()).split("data: ")[1]);
    return JSON.parse(result.content[0].text);
  };
  const { artifacts } = await rpc("list", {});
  await rpc("add_comment", {
    id: artifacts[0].id,
    body: "Keep this draft?",
    quote: "First draft",
    needsDecision: true,
  });

  await owner.reload();
  const decisions = owner.getByRole("region", { name: "Needs your decision" });
  await decisions.getByRole("link", { name: "Field notes" }).click();
  const shell = owner.frameLocator('iframe[title="Preview Field notes"]');
  await expect(shell.getByText("Needs your decision")).toBeVisible();
  await shell.getByRole("button", { name: "Reply", exact: true }).click();
  await shell.getByPlaceholder(/only you and your agents/).fill("Yes");
  await shell.getByRole("button", { name: "Send reply" }).click();
  await owner.getByRole("button", { name: "Close", exact: true }).click();
  await expect(decisions).toHaveCount(0);
});

test("deleting a comment from the library says which replies go with it", async ({
  owner,
}) => {
  const item = await publish(owner);
  await item.getByRole("button", { name: /Preview/ }).click();
  const shell = owner.frameLocator('iframe[title="Preview Field notes"]');
  await shell
    .frameLocator("#preview")
    .getByText("First draft")
    .evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
  await pressComment(shell);
  await shell.getByPlaceholder("Add an annotation").fill("Is this current?");
  await shell.getByRole("button", { name: "Save annotation" }).click();
  await shell.getByRole("button", { name: "Reply", exact: true }).click();
  await shell.getByPlaceholder(/only you and your agents/).fill("Yes it is");
  await shell.getByRole("button", { name: "Send reply" }).click();
  await expect(shell.locator(".comment.reply")).toContainText("Yes it is");

  await owner.getByRole("button", { name: "Close", exact: true }).click();
  await item.getByRole("button", { name: /Comments for/ }).click();
  const dialog = owner.getByRole("dialog");
  await expect(dialog.getByText("1 reply, shown in the preview")).toBeVisible();
  await dialog.getByRole("button", { name: "Delete comment" }).click();
  await expect(
    owner.getByText("This comment and 1 reply under it will be permanently"),
  ).toBeVisible();
});
