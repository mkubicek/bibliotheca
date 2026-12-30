import { it, expect } from "vitest";
import { openDatabase, SqliteDatabase } from "../../src/server/database.js";
import { applyForkMigrations } from "../../src/server/fork-migrations.js";
import { setupApplication, adminHost, adminOrigin } from "./fixtures.js";
import { docx, pdf } from "../documents.js";

it("widens the file types without touching upstream's schema version or data", () => {
  const database = new SqliteDatabase(":memory:");
  database.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE artifacts (
      id TEXT PRIMARY KEY,
      file_type TEXT NOT NULL CHECK (file_type IN ('html', 'pdf')),
      added_by_upstream_later TEXT
    );
    CREATE INDEX artifacts_type_idx ON artifacts(file_type);
    CREATE TABLE comments (
      id TEXT PRIMARY KEY, artifact_id TEXT, body TEXT, created_at TEXT,
      reply_to TEXT, resolved_at TEXT, agent_reply INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE executor_uploads (id TEXT PRIMARY KEY);
    CREATE TABLE admin_sessions (token_hash TEXT PRIMARY KEY);
    CREATE TABLE content_sessions (token_hash TEXT, authorization_kind TEXT);
    CREATE TABLE preview_grants (token_hash TEXT);
    CREATE TABLE preview_render_grants (token_hash TEXT);
    CREATE TABLE owner_annotation_grants (token_hash TEXT);
    CREATE TABLE shares (
      artifact_id TEXT REFERENCES artifacts(id) ON DELETE CASCADE
    );
    INSERT INTO artifacts VALUES ('a', 'pdf', 'kept');
    INSERT INTO shares VALUES ('a');
    PRAGMA user_version = 8;
  `);
  applyForkMigrations(database);
  applyForkMigrations(database);
  database.exec("INSERT INTO artifacts VALUES ('b', 'docx', NULL)");
  const one = (sql: string) => database.prepare(sql).get();
  expect(one("SELECT * FROM artifacts WHERE id = 'a'")).toMatchObject({
    added_by_upstream_later: "kept",
  });
  expect(one("SELECT artifact_id FROM shares")).toMatchObject({
    artifact_id: "a",
  });
  expect(one("PRAGMA user_version")).toMatchObject({ user_version: 8 });
  expect(one("PRAGMA foreign_keys")).toMatchObject({ foreign_keys: 1 });
  expect(
    one("SELECT 1 AS ok FROM sqlite_master WHERE name='artifacts_type_idx'"),
  ).toBeTruthy();
  database.close();
});

it("reopens its own database", async () => {
  const { application } = await setupApplication();
  const file = application.database.location()!;
  const reopened = openDatabase(file.slice(0, file.lastIndexOf("/")));
  // Each fork migration is recorded once, however often the file is opened.
  const names = reopened.prepare("SELECT name FROM fork_migrations").all();
  expect(names.length).toBe(new Set(names.map((row) => row.name)).size);
  reopened.close();
});

it.each([
  ["docx", docx, "Selectable annotation"],
  ["pdf", pdf("Quarterly revenue grew"), "revenue grew"],
])(
  "searches inside a %s and lets an agent read it",
  async (type, contents, words) => {
    const { admin, csrfToken } = await setupApplication();
    const published = await admin
      .post("/api/artifacts")
      .set("Host", adminHost)
      .set("Origin", adminOrigin)
      .set("X-CSRF-Token", csrfToken)
      .field("title", "Document")
      .field("slug", "document")
      .attach("file", contents, { filename: `document.${type}` });
    expect(published.status).toBe(201);
    const found = await admin
      .get("/api/artifacts")
      .query({ search: words })
      .set("Host", adminHost)
      .expect(200);
    expect(found.body.artifacts).toHaveLength(1);

    const read = await admin
      .post("/mcp")
      .set("Host", adminHost)
      .set("Authorization", "Bearer valid-mcp-token")
      .set("Accept", "application/json, text/event-stream")
      .send({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "get", arguments: { id: published.body.artifact.id } },
      })
      .expect(200);
    const message = JSON.parse(read.text.split("data: ")[1]);
    expect(JSON.parse(message.result.content[0].text).text).toContain(words);
  },
);
