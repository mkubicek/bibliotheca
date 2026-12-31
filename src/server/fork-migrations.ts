import type { SqliteDatabase } from "./database.js";

/**
 * Schema changes that exist only in this fork. They are recorded by name in a
 * table of their own, so upstream keeps sole use of `user_version` and its
 * future migrations still run here.
 */
const forkMigrations: Array<[string, (database: SqliteDatabase) => void]> = [
  ["any-document-type", allowAnyFileType],
  ["comment-threads", createThreadTables],
  ["comment-writers", createCommentWriters],
  ["preview-owners", createPreviewOwners],
  ["comment-models", addCommentModels],
  ["upstream-agent-replies", moveUpstreamReplies],
  ["sandbox-uploads", addSandboxUploads],
  ["reading-places", createReadingPlaces],
  ["summaries", createSummaries],
];

export function applyForkMigrations(database: SqliteDatabase): void {
  database.exec(
    "CREATE TABLE IF NOT EXISTS fork_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
  const applied = database.prepare(
    "SELECT 1 FROM fork_migrations WHERE name = ?",
  );
  for (const [name, migrate] of forkMigrations) {
    if (applied.get(name)) continue;
    // A table rebuild must not cascade into shares and comments.
    database.exec("PRAGMA foreign_keys = OFF");
    try {
      database.transaction(() => {
        migrate(database);
        if (database.prepare("PRAGMA foreign_key_check").get())
          throw Error(`Invalid fork migration: ${name}`);
        database
          .prepare("INSERT INTO fork_migrations VALUES (?, ?)")
          .run(name, new Date().toISOString());
      })();
    } finally {
      database.exec("PRAGMA foreign_keys = ON");
    }
  }
}

/**
 * New viewers must not each need a schema change. The table is rebuilt from its
 * own current definition, so columns upstream adds later are carried over.
 */
function allowAnyFileType(database: SqliteDatabase): void {
  const current = String(
    database
      .prepare("SELECT sql FROM sqlite_master WHERE name = 'artifacts'")
      .get()!.sql,
  );
  const relaxed = current.replace(
    /CHECK\s*\(\s*file_type\s+IN\s*\([^)]*\)\s*\)/i,
    "CHECK (length(file_type) > 0)",
  );
  if (relaxed === current) return;
  const extras = database
    .prepare(
      "SELECT sql FROM sqlite_master WHERE tbl_name = 'artifacts' AND type IN ('index','trigger') AND sql IS NOT NULL",
    )
    .all();
  database.exec(
    relaxed.replace(
      /^CREATE TABLE\s+"?artifacts"?/i,
      "CREATE TABLE next_artifacts",
    ),
  );
  database.exec(`
    INSERT INTO next_artifacts SELECT * FROM artifacts;
    DROP TABLE artifacts;
    ALTER TABLE next_artifacts RENAME TO artifacts;
  `);
  for (const { sql } of extras) database.exec(String(sql));
}

/**
 * Replies and agent notes stay out of upstream's `comments` table, which is what
 * guests are shown. The trigger removes a thread with the comment that began it.
 */
function createThreadTables(database: SqliteDatabase): void {
  database.exec(`
    CREATE TABLE thread_entries (
      id TEXT PRIMARY KEY,
      artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
      thread_id TEXT NOT NULL,
      author TEXT NOT NULL CHECK (author IN ('owner', 'agent')),
      agent_name TEXT,
      body TEXT NOT NULL,
      annotation_quote TEXT,
      annotation_prefix TEXT,
      annotation_suffix TEXT,
      annotation_version TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX thread_entries_artifact_idx ON thread_entries(artifact_id);
    CREATE TABLE thread_state (
      thread_id TEXT PRIMARY KEY,
      artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
      needs_decision INTEGER NOT NULL DEFAULT 0,
      resolved_at TEXT
    );
    CREATE TRIGGER thread_follows_comment AFTER DELETE ON comments BEGIN
      DELETE FROM thread_entries WHERE thread_id = OLD.id;
      DELETE FROM thread_state WHERE thread_id = OLD.id;
    END;
  `);
}

function createCommentWriters(database: SqliteDatabase): void {
  database.exec(`CREATE TABLE comment_writers (
    token_id TEXT PRIMARY KEY REFERENCES access_tokens(id) ON DELETE CASCADE
  )`);
}

/**
 * Which library session each owner preview permission came from. Signing out,
 * changing the password or expiry removes the session, and the permissions with it.
 */
function createPreviewOwners(database: SqliteDatabase): void {
  database.exec(`
    CREATE TABLE preview_owners (
      token_hash TEXT PRIMARY KEY,
      session_hash TEXT NOT NULL REFERENCES admin_sessions(token_hash) ON DELETE CASCADE
    );
    CREATE INDEX preview_owners_session_idx ON preview_owners(session_hash);
    CREATE TRIGGER preview_ends_with_session AFTER DELETE ON preview_owners BEGIN
      DELETE FROM preview_grants WHERE token_hash = OLD.token_hash;
      DELETE FROM preview_render_grants WHERE token_hash = OLD.token_hash;
      DELETE FROM owner_annotation_grants WHERE token_hash = OLD.token_hash;
      DELETE FROM content_sessions
        WHERE token_hash = OLD.token_hash AND authorization_kind = 'owner';
    END;
    -- Previews opened before this cannot be traced to a session.
    DELETE FROM content_sessions WHERE authorization_kind = 'owner';
    DELETE FROM preview_grants;
    DELETE FROM preview_render_grants;
    DELETE FROM owner_annotation_grants;
  `);
}

/** What an agent says it ran as. Nothing can verify it. */
function addCommentModels(database: SqliteDatabase): void {
  database.exec(`
    ALTER TABLE thread_entries ADD COLUMN agent_model TEXT;
    ALTER TABLE thread_entries ADD COLUMN agent_effort TEXT;
  `);
}

/**
 * Upstream keeps agent replies and resolved marks in `comments`, where guests
 * see them. A library that comes from there has them moved to the thread tables.
 */
function moveUpstreamReplies(database: SqliteDatabase): void {
  database.exec(`
    CREATE TEMP TABLE upstream_comments AS
      WITH RECURSIVE threads(id, thread_id) AS (
        SELECT id, id FROM comments WHERE reply_to IS NULL
        UNION ALL
        SELECT c.id, t.thread_id FROM comments c JOIN threads t ON c.reply_to = t.id
      )
      SELECT c.*, t.thread_id FROM comments c JOIN threads t ON t.id = c.id
        WHERE c.agent_reply = 1 OR c.resolved_at IS NOT NULL;
    -- First, because deleting a comment also deletes the thread below it.
    DELETE FROM comments WHERE agent_reply = 1;
    UPDATE comments SET resolved_at = NULL;
    INSERT INTO thread_entries (id, artifact_id, thread_id, author, body, created_at)
      SELECT id, artifact_id, thread_id, 'agent', body, created_at
      FROM upstream_comments WHERE agent_reply = 1;
    INSERT OR IGNORE INTO thread_state (thread_id, artifact_id, resolved_at)
      SELECT id, artifact_id, resolved_at
      FROM upstream_comments WHERE id = thread_id AND resolved_at IS NOT NULL;
    DROP TABLE upstream_comments;
  `);
}

/**
 * An upload can be sent with a secret of its own, by a sandbox that does not
 * hold the preparing client's credential. A replacement also records what the
 * agent had read.
 */
function addSandboxUploads(database: SqliteDatabase): void {
  database.exec(`
    ALTER TABLE executor_uploads ADD COLUMN upload_secret_sha256 TEXT;
    ALTER TABLE executor_uploads ADD COLUMN expected_revision INTEGER;
    ALTER TABLE executor_uploads ADD COLUMN allow_shared INTEGER NOT NULL DEFAULT 0;
  `);
}

function createReadingPlaces(database: SqliteDatabase): void {
  database.exec(`CREATE TABLE reading_places (
    artifact_id TEXT PRIMARY KEY REFERENCES artifacts(id) ON DELETE CASCADE,
    place TEXT NOT NULL,
    read_at TEXT NOT NULL
  )`);
}

/**
 * A summary's passages have the columns of an annotation, so that they follow
 * their text into a new revision in the same way.
 */
function createSummaries(database: SqliteDatabase): void {
  database.exec(`
    CREATE TABLE summaries (
      artifact_id TEXT PRIMARY KEY REFERENCES artifacts(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,
      pyramid TEXT NOT NULL,
      agent_name TEXT,
      agent_model TEXT,
      agent_effort TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE summary_sources (
      id TEXT PRIMARY KEY,
      artifact_id TEXT NOT NULL REFERENCES summaries(artifact_id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      annotation_quote TEXT NOT NULL,
      annotation_prefix TEXT NOT NULL,
      annotation_suffix TEXT NOT NULL,
      annotation_version TEXT NOT NULL
    );
    CREATE INDEX summary_sources_artifact_idx ON summary_sources(artifact_id);
  `);
}
