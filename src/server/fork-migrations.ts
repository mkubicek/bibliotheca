import type { SqliteDatabase } from "./database.js";

/**
 * Schema changes that exist only in this fork. They are recorded by name in a
 * table of their own, so upstream keeps sole use of `user_version` and its
 * future migrations still run here.
 */
const forkMigrations: Array<[string, (database: SqliteDatabase) => void]> = [
  ["any-document-type", allowAnyFileType],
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
