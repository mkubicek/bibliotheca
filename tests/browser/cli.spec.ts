import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFile, readFile } from "node:fs/promises";
import { test, expect, token, row, share } from "./fixtures";

test("CLI publish and replace update the web library and the same guest link", async ({
  owner,
  guest,
  baseURL,
}, info) => {
  let bearer = token;
  const cli = async (...args: string[]) => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["--import", "tsx", "src/server/index.ts", ...args],
      {
        env: {
          ...process.env,
          BIBLIOTHECA_URL: baseURL,
          BIBLIOTHECA_TOKEN: bearer,
        },
        timeout: 15000,
      },
    );
    return stdout;
  };
  const file = info.outputPath("field.md");
  const original = info.outputPath("original.md");
  await writeFile(file, "# Before");
  await cli("mkdir", "/Research");
  await cli("mkdir", "/Research/ML");
  const { artifactId } = JSON.parse(
    await cli(
      "publish",
      file,
      "--folder",
      "/Research/ML",
      "--title",
      "Field notes",
      "--slug",
      "field-notes",
    ),
  );
  expect(artifactId).toBeTruthy();
  expect(JSON.parse(await cli("ls", "/Research")).folders[0].path).toBe(
    "/Research/ML",
  );
  await cli("move-folder", "/Research/ML", "/");
  expect(JSON.parse(await cli("list", "--folder", "/ML")).artifacts[0].id).toBe(
    artifactId,
  );
  await cli("move", artifactId, "/");
  await expect(cli("feedback", artifactId)).rejects.toThrow();
  await owner.getByRole("button", { name: "Settings" }).click();
  const settings = owner.getByRole("dialog");
  await settings.getByLabel("Token name").fill("Reviews");
  await settings.getByLabel("Comment access").selectOption("read");
  await settings.getByText("Create token").click();
  bearer = await settings
    .getByLabel("MCP bearer credential", { exact: true })
    .inputValue();
  await settings.getByRole("button", { name: "Close" }).click();
  expect(JSON.parse(await cli("feedback", artifactId))).toEqual({
    comments: [],
  });
  await owner.getByRole("button", { name: "Refresh" }).click();
  await expect(row(owner).getByText("Private")).toBeVisible();
  const url = await share(owner);
  await guest.goto(url);
  const heading = guest.frameLocator("#preview").getByRole("heading");
  await expect(heading).toHaveText("Before");
  await writeFile(file, "# After");
  await cli("replace", artifactId, file);
  await guest.reload();
  await expect(heading).toHaveText("After");
  await cli("get", artifactId, "--revision", "1", "--output", original);
  expect(await readFile(original, "utf8")).toBe("# Before");
  expect(
    JSON.parse(await cli("list", "--search", "After")).artifacts[0].id,
  ).toBe(artifactId);
});
