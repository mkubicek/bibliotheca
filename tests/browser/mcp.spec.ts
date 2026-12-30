import { test, expect, token, row } from "./fixtures";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
test("MCP publication appears privately in the admin catalog", async ({
  owner,
  baseURL,
}) => {
  const client = new Client({ name: "browser-acceptance", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(
    new URL("/mcp", baseURL),
    {
      requestInit: {
        headers: { Authorization: "Bearer " + token },
      },
    },
  );
  await client.connect(transport);
  try {
    const result = await client.callTool({
      name: "publish",
      arguments: {
        title: "MCP browser artifact",
        slug: "mcp-browser-artifact",
        filename: "mcp.md",
        contentBase64: Buffer.from("# Published through MCP").toString(
          "base64",
        ),
      },
    });
    expect(result.isError).not.toBe(true);
  } finally {
    await client.close();
  }

  await owner.getByRole("button", { name: "Refresh" }).click();
  await expect(
    row(owner, "MCP browser artifact").getByText("Private", { exact: true }),
  ).toBeVisible();
});

test("settings shows both MCP URLs when apps can sign in", async ({
  owner,
}) => {
  await owner.route("**/api/mcp-configuration", (route) =>
    route.fulfill({
      json: { tokens: [], signInUrl: "https://agents.example.com/mcp" },
    }),
  );
  await owner.getByRole("button", { name: "Settings" }).click();
  const settings = owner.getByRole("dialog");
  await expect(
    settings.getByLabel("MCP URL for apps that sign in"),
  ).toHaveValue("https://agents.example.com/mcp");
  await expect(settings.getByLabel("MCP URL for access tokens")).toHaveValue(
    /^http.*\/mcp$/,
  );
});
