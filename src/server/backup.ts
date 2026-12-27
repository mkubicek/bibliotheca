import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";

export interface BackupSummary {
  files: number;
  bytes: number;
  /** False when the key comes from the environment and was not copied. */
  key: boolean;
}

/**
 * Copies a library into a new directory that can serve as a data directory.
 * The server may keep running: the database is snapshotted first, then exactly
 * the files that snapshot names are copied and checked against their hashes.
 * The destination appears only once the copy is complete.
 */
export async function backupLibrary(
  dataDirectory: string,
  destination: string,
): Promise<BackupSummary> {
  const source = path.resolve(dataDirectory);
  const target = path.resolve(destination);
  if (target === source || target.startsWith(source + path.sep))
    throw Error("Choose a backup directory outside the data directory");
  if (await exists(target))
    throw Error(`${target} already exists; back up into a new directory`);
  const database = await findDatabase(source);
  await fs.mkdir(path.dirname(target), { recursive: true });
  for (let attempt = 1; ; attempt += 1) {
    const staging = await fs.mkdtemp(`${target}.partial-`);
    try {
      const summary = await copy(source, database, staging);
      await fs.rename(staging, target);
      return summary;
    } catch (error) {
      await fs.rm(staging, { recursive: true, force: true });
      // A file deleted after the snapshot: take another one.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      if (attempt === 3)
        throw Error(
          `The library names a file that is not there: ${(error as NodeJS.ErrnoException).path}`,
          { cause: error },
        );
    }
  }
}

async function copy(
  source: string,
  database: string,
  staging: string,
): Promise<BackupSummary> {
  const snapshot = path.join(staging, "bibliotheca.sqlite");
  const live = new DatabaseSync(database, { readOnly: true });
  try {
    await backup(live, snapshot);
  } finally {
    live.close();
  }
  await fs.chmod(snapshot, 0o600);
  const copied = new DatabaseSync(snapshot);
  let rows;
  try {
    rows = copied
      .prepare(
        `SELECT storage_path, sha256 FROM artifacts
         UNION ALL SELECT storage_path, sha256 FROM artifact_revisions`,
      )
      .all() as Array<{ storage_path: string; sha256: string | null }>;
  } finally {
    copied.close();
  }
  let bytes = 0;
  for (const row of rows) {
    const from = path.resolve(source, row.storage_path);
    const to = path.resolve(staging, row.storage_path);
    if (!from.startsWith(source + path.sep))
      throw Error("Invalid storage path");
    await fs.mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
    await fs.copyFile(from, to);
    const contents = await fs.readFile(to);
    if (
      row.sha256 &&
      createHash("sha256").update(contents).digest("hex") !== row.sha256
    )
      throw Error(`Damaged file in the library: ${from}`);
    bytes += contents.length;
  }
  const key = path.join(source, "share.key");
  const hasKey = await exists(key);
  if (hasKey) await fs.copyFile(key, path.join(staging, "share.key"));
  return { files: rows.length, bytes, key: hasKey };
}

async function findDatabase(directory: string) {
  // The second name is what releases before the rename used.
  for (const name of ["bibliotheca.sqlite", "artifact-library.sqlite"]) {
    const file = path.join(directory, name);
    if (await exists(file)) return file;
  }
  throw Error(`No library in ${directory}; pass --data-dir`);
}

async function exists(file: string) {
  return fs.access(file).then(
    () => true,
    () => false,
  );
}
