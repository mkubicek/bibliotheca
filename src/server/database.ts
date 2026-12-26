import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

export class SqliteDatabase extends DatabaseSync {
  transaction<T>(operation: () => T) {
    return () => {
      this.exec("BEGIN IMMEDIATE");
      try {
        const value = operation();
        this.exec("COMMIT");
        return value;
      } catch (error) {
        if (this.isTransaction) this.exec("ROLLBACK");
        throw error;
      }
    };
  }
}

const migrations = [
  `
  CREATE TABLE folders (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE artifacts (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    file_type TEXT NOT NULL CHECK (file_type IN ('html', 'markdown', 'png', 'jpeg', 'pdf')),
    media_type TEXT NOT NULL,
    original_name TEXT NOT NULL,
    storage_path TEXT NOT NULL UNIQUE,
    size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
    search_text TEXT NOT NULL DEFAULT '',
    folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX artifacts_folder_id_idx ON artifacts(folder_id);
  CREATE INDEX artifacts_updated_at_idx ON artifacts(updated_at DESC);

  CREATE TABLE storage_reservations (
    id TEXT PRIMARY KEY,
    bytes INTEGER NOT NULL CHECK (bytes >= 0),
    created_at TEXT NOT NULL
  );

  CREATE TABLE shares (
    artifact_id TEXT PRIMARY KEY REFERENCES artifacts(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    token_ciphertext TEXT NOT NULL,
    token_iv TEXT NOT NULL,
    token_tag TEXT NOT NULL,
    comments_enabled INTEGER NOT NULL DEFAULT 0 CHECK (comments_enabled IN (0, 1)),
    created_at TEXT NOT NULL,
    revoked_at TEXT
  );

  CREATE TABLE comments (
    id TEXT PRIMARY KEY,
    artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
    author_type TEXT NOT NULL CHECK (author_type IN ('owner', 'guest')),
    display_name TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX comments_artifact_id_created_at_idx ON comments(artifact_id, created_at, id);

  CREATE TABLE admin_sessions (
    token_hash TEXT PRIMARY KEY,
    csrf_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX admin_sessions_expires_at_idx ON admin_sessions(expires_at);

  CREATE TABLE content_sessions (
    token_hash TEXT NOT NULL,
    artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
    authorization_kind TEXT NOT NULL CHECK (authorization_kind IN ('share', 'owner')),
    share_token_hash TEXT,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (token_hash, artifact_id),
    CHECK ((authorization_kind = 'share' AND share_token_hash IS NOT NULL) OR (authorization_kind = 'owner' AND share_token_hash IS NULL))
  );

  CREATE INDEX content_sessions_expires_at_idx ON content_sessions(expires_at);
  CREATE INDEX content_sessions_artifact_id_idx ON content_sessions(artifact_id);

  CREATE TABLE preview_grants (
    token_hash TEXT PRIMARY KEY,
    artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    used_at TEXT
  );

  CREATE INDEX preview_grants_expires_at_idx ON preview_grants(expires_at);

  CREATE TABLE preview_render_grants (
    token_hash TEXT PRIMARY KEY,
    artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('content', 'download')),
    expires_at TEXT NOT NULL,
    used_at TEXT
  );

  CREATE INDEX preview_render_grants_expires_at_idx ON preview_render_grants(expires_at);
  `,
  `
  ALTER TABLE comments ADD COLUMN annotation_quote TEXT;
  ALTER TABLE comments ADD COLUMN annotation_prefix TEXT;
  ALTER TABLE comments ADD COLUMN annotation_suffix TEXT;
  ALTER TABLE comments ADD COLUMN annotation_version TEXT;

  CREATE TABLE owner_annotation_grants (
    token_hash TEXT PRIMARY KEY,
    artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX owner_annotation_grants_expires_at_idx ON owner_annotation_grants(expires_at);
  `,
  `
  ALTER TABLE artifacts ADD COLUMN sha256 TEXT;

  CREATE TABLE executor_uploads (
    id TEXT PRIMARY KEY,
    caller_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    title TEXT NOT NULL,
    slug TEXT NOT NULL,
    filename TEXT NOT NULL,
    folder_id TEXT,
    size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
    sha256 TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('pending', 'receiving', 'committed', 'failed', 'expired')),
    artifact_id TEXT REFERENCES artifacts(id) ON DELETE SET NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_error TEXT,
    UNIQUE (caller_id, idempotency_key)
  );

  CREATE INDEX executor_uploads_expires_at_idx ON executor_uploads(expires_at);
  CREATE INDEX executor_uploads_artifact_id_idx ON executor_uploads(artifact_id);
  `,
  `
  ALTER TABLE artifacts ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1);

  CREATE TABLE artifact_revisions (
    artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK (revision >= 1),
    file_type TEXT NOT NULL,
    media_type TEXT NOT NULL,
    original_name TEXT NOT NULL,
    storage_path TEXT NOT NULL UNIQUE,
    size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
    sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (artifact_id, revision)
  );
  `,
  `
  ALTER TABLE executor_uploads ADD COLUMN target_artifact_id TEXT REFERENCES artifacts(id) ON DELETE CASCADE;
  `,
  `
  CREATE TABLE owner (id INTEGER PRIMARY KEY CHECK(id=1), password_hash TEXT NOT NULL);
  CREATE TABLE access_tokens (id TEXT PRIMARY KEY, name TEXT NOT NULL, digest TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
  `,
  `
  CREATE TABLE folder_tree (
    id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE,
    parent_id TEXT REFERENCES folder_tree(id) ON DELETE RESTRICT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  INSERT INTO folder_tree(id,name,created_at,updated_at)
    SELECT id,name,created_at,updated_at FROM folders;
  DROP TABLE folders;
  ALTER TABLE folder_tree RENAME TO folders;
  CREATE UNIQUE INDEX folder_siblings ON folders(COALESCE(parent_id,''),name);
  ALTER TABLE shares ADD COLUMN expires_at TEXT;
  ALTER TABLE comments ADD COLUMN seen INTEGER NOT NULL DEFAULT 0;
  UPDATE comments SET seen=1;
  ALTER TABLE access_tokens ADD COLUMN feedback INTEGER NOT NULL DEFAULT 0;
  `,
  `
  CREATE TABLE next_artifacts (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    file_type TEXT NOT NULL CHECK(length(file_type)>0),
    media_type TEXT NOT NULL,
    original_name TEXT NOT NULL,
    storage_path TEXT NOT NULL UNIQUE,
    size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
    search_text TEXT NOT NULL DEFAULT '',
    folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL, sha256 TEXT, revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1)
  );

  INSERT INTO next_artifacts SELECT id,title,slug,file_type,media_type,original_name,storage_path,size_bytes,search_text,folder_id,created_at,updated_at,sha256,revision FROM artifacts;
  DROP TABLE artifacts;
  ALTER TABLE next_artifacts RENAME TO artifacts;
  CREATE INDEX artifacts_folder_id_idx ON artifacts(folder_id);
  CREATE INDEX artifacts_updated_at_idx ON artifacts(updated_at DESC);

  `,
];

function databasePath(dataDirectory: string): string {
  const current = path.join(dataDirectory, "bibliotheca.sqlite");
  const legacy = path.join(dataDirectory, "artifact-library.sqlite");
  if (!fs.existsSync(current) && fs.existsSync(legacy)) {
    fs.renameSync(legacy, current);
    for (const suffix of ["-wal", "-shm"]) {
      if (fs.existsSync(`${legacy}${suffix}`))
        fs.renameSync(`${legacy}${suffix}`, `${current}${suffix}`);
    }
  }
  return current;
}

export function openDatabase(dataDirectory: string): SqliteDatabase {
  fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  const database = new SqliteDatabase(databasePath(dataDirectory));
  database.exec("PRAGMA journal_mode = WAL");
  database.exec("PRAGMA foreign_keys = ON");
  database.exec("PRAGMA busy_timeout = 5000");
  database.exec("PRAGMA synchronous = FULL");

  const version = Number(
    database.prepare("PRAGMA user_version").get()!.user_version,
  );
  if (version > migrations.length) {
    database.close();
    throw new Error(
      `Database schema version ${version} is newer than supported version ${migrations.length}`,
    );
  }
  for (let index = version; index < migrations.length; index += 1) {
    // Rebuilding folders must not trigger ON DELETE SET NULL on artifacts.
    if (index === 6 || index === 7) database.exec("PRAGMA foreign_keys = OFF");
    database.transaction(() => {
      database.exec(migrations[index]);
      if (index === 6) {
        for (const { id, name } of database
          .prepare("SELECT id,name FROM folders")
          .all()) {
          if (!String(name).includes("/") && name !== "." && name !== "..")
            continue;
          const base = String(name)
            .replaceAll("/", "∕")
            .replace(/^\.{1,2}$/, "Folder");
          let next = base;
          let suffix = 1;
          while (
            database.prepare("SELECT 1 FROM folders WHERE name=?").get(next)
          )
            next = base.slice(0, 88) + "-" + suffix++;
          database
            .prepare("UPDATE folders SET name=? WHERE id=?")
            .run(next, id);
        }
        if (database.prepare("PRAGMA foreign_key_check").get())
          throw Error("Invalid folder migration");
      }
      if (index === 7 && database.prepare("PRAGMA foreign_key_check").get())
        throw Error("Invalid document migration");
      database.exec(`PRAGMA user_version = ${index + 1}`);
    })();
    database.exec("PRAGMA foreign_keys = ON");
  }
  return database;
}
