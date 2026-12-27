import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { backupLibrary } from "../../src/server/backup.js";
import { cli } from "../../src/server/cli.js";
import { createApplication } from "../../src/server/app.js";
import { setupApplication, adminHost, adminOrigin } from "./fixtures.js";

async function library() {
  const setup = await setupApplication();
  const artifact = await setup.createHtml("Plan", "plan", "<p>first</p>");
  await setup.admin
    .post(`/api/artifacts/${artifact.id}/replace`)
    .set("Host", adminHost)
    .set("Origin", adminOrigin)
    .set("X-CSRF-Token", setup.csrfToken)
    .attach("file", Buffer.from("<p>second</p>"), { filename: "plan.html" })
    .expect(200);
  setup.application.comments.start(artifact.id, "Agent", "a note");
  const data = path.dirname(setup.application.database.location()!);
  const workspace = await mkdtemp(path.join(tmpdir(), "bibliotheca-backup-"));
  onTestFinished(() => rm(workspace, { recursive: true, force: true }));
  return { ...setup, artifact, data, workspace };
}

it("copies a running library into a directory that can serve it again", async () => {
  const { config, artifact, data, workspace } = await library();
  const target = path.join(workspace, "today");
  const summary = await backupLibrary(data, target);
  expect(summary).toEqual({ files: 2, bytes: 25, key: false });

  const restored = await createApplication({
    ...config,
    dataDirectory: target,
  });
  onTestFinished(() => restored.close());
  const copy = restored.artifacts.getArtifact(artifact.id)!;
  expect(String(await restored.artifacts.readArtifactFile(copy))).toBe(
    "<p>second</p>",
  );
  expect(restored.comments.threads(artifact.id)).toMatchObject([
    { body: "a note" },
  ]);
  expect((await stat(target)).mode & 0o777).toBe(0o700);
});

it("includes share.key when the library has one", async () => {
  const { data, workspace } = await library();
  await writeFile(path.join(data, "share.key"), Buffer.alloc(32, 7), {
    mode: 0o600,
  });
  const target = path.join(workspace, "today");
  expect((await backupLibrary(data, target)).key).toBe(true);
  expect(await readFile(path.join(target, "share.key"))).toHaveLength(32);
});

it("refuses to overwrite, to nest, or to back up nothing", async () => {
  const { data, workspace } = await library();
  await expect(backupLibrary(data, workspace)).rejects.toThrow(
    "already exists",
  );
  await expect(backupLibrary(data, path.join(data, "copy"))).rejects.toThrow(
    "outside the data directory",
  );
  await expect(
    backupLibrary(workspace, path.join(workspace, "..", "no-library")),
  ).rejects.toThrow("No library");
});

it("leaves nothing behind when a file is missing or damaged", async () => {
  const { data, workspace, application } = await library();
  const { storage_path: current } = application.database
    .prepare("SELECT storage_path FROM artifacts")
    .get() as { storage_path: string };
  const file = path.join(data, current);
  const target = path.join(workspace, "today");

  await writeFile(file, "changed behind its back");
  await expect(backupLibrary(data, target)).rejects.toThrow("Damaged file");
  await rm(file);
  await expect(backupLibrary(data, target)).rejects.toThrow("is not there");
  expect(await readdir(workspace)).toEqual([]);
});

it("is a command that needs neither a token nor the server", async () => {
  const { data, workspace } = await library();
  const output = vi.spyOn(console, "log").mockImplementation(() => {});
  onTestFinished(() => output.mockRestore());
  await cli(["backup", path.join(workspace, "today"), "--data-dir", data]);
  expect(output).toHaveBeenCalledWith(
    expect.stringContaining("Backed up 2 files"),
  );
});
