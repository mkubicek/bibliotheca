import { it, expect, vi, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { loadConfig } from "../../src/server/config.js";
import { createApplication } from "../../src/server/app.js";

const removeCommentReview = `
    DROP INDEX comments_reply_to_idx;
    ALTER TABLE comments DROP COLUMN reply_to;
    ALTER TABLE comments DROP COLUMN agent_reply;
    ALTER TABLE comments DROP COLUMN resolved_at;
`;

afterEach(() => {
  vi.unstubAllEnvs();
});
it.each(["ADMIN_PASSWORD", "MCP_BEARER_TOKEN", "SHARE_TOKEN_ENCRYPTION_KEY"])(
  "rejects %s placeholders",
  (key) => {
    vi.stubEnv(key, "replace-with-a-long-admin-password");
    expect(() => loadConfig()).toThrow(key);
  },
);
it("upgrades an existing volume, keeps shares and comments, and imports credentials only once", async () => {
  const directory = await mkdtemp(
    path.join(tmpdir(), "bibliotheca-migration-"),
  );
  const url = new URL("http://localhost:3000");
  const config = loadConfig({
    dataDirectory: directory,
    adminOrigin: url,
    contentOrigin: url,
    adminPassword: "original-password",
    mcpBearerToken: "original-credential",
    encryptionKey: Buffer.alloc(32, 8),
  });
  let app = await createApplication(config);
  try {
    const artifact = await app.artifacts.createArtifact({
      title: "Old",
      slug: "old",
      file: {
        originalName: "old.html",
        contents: Buffer.from("<h1>Saved</h1><script>alert(1)</script>"),
      },
    });
    app.comments.add(artifact.id, "owner", "Owner", "Preserved comment");
    const owner = request.agent(app.app);
    const headers = { Host: url.host, Origin: url.origin };
    const login = await owner
      .post("/api/login")
      .set(headers)
      .send({ password: config.adminPassword })
      .expect(200);
    const share = await owner
      .post("/api/artifacts/" + artifact.id + "/share")
      .set(headers)
      .set("X-CSRF-Token", login.body.csrfToken)
      .send({ commentsEnabled: true })
      .expect(201);
    const token = new URL(share.body.share.url).hash.slice(3);
    // Restore the schema immediately preceding the owner credential migration.
    const folder = app.artifacts.createFolder("Existing");
    app.artifacts.updateArtifact(artifact.id, { folderId: folder.id });
    app.database.exec(`
    PRAGMA foreign_keys=OFF;
    DROP TABLE owner; DROP TABLE access_tokens;
    ALTER TABLE shares DROP COLUMN expires_at;
    ${removeCommentReview}
    ALTER TABLE comments DROP COLUMN seen;
    CREATE TABLE old_folders(id TEXT PRIMARY KEY,name TEXT NOT NULL COLLATE NOCASE UNIQUE,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    INSERT INTO old_folders SELECT id,name,created_at,updated_at FROM folders;
    INSERT INTO old_folders VALUES ('legacy1','A/B','',''), ('legacy2','A∕B','',''), ('legacy3','..','','');
    DROP TABLE folders;
    ALTER TABLE old_folders RENAME TO folders;
    PRAGMA user_version=5;`);
    await app.close();
    app = await createApplication(config);
    expect(app.artifacts.getArtifact(artifact.id)?.folderId).toBe(folder.id);
    expect(app.artifacts.folderId("/A∕B-1")).toBe("legacy1");
    expect(app.artifacts.folderId("/Folder")).toBe("legacy3");
    const guest = request.agent(app.app);
    await guest.post("/a/old/session").set(headers).send({ token }).expect(204);
    const meta = await guest.get("/a/old/meta").set(headers).expect(200);
    expect(meta.body.comments[0].body).toBe("Preserved comment");
    const raw = await guest
      .get("/a/old/content")
      .set(headers)
      .set("Sec-Fetch-Dest", "iframe")
      .expect(200);
    expect(raw.text).toContain("Saved");
    expect(raw.headers["content-security-policy"]).toContain(
      "script-src 'none'",
    );
    expect(raw.headers["content-security-policy"]).not.toContain(
      "allow-scripts",
    );
    expect(
      app.sessions.authenticateBearer("Bearer original-credential"),
    ).toBeTruthy();
    const oldToken = app.sessions.addToken("Legacy");
    app.database.exec(`
      ${removeCommentReview}
      ALTER TABLE access_tokens ADD COLUMN feedback INTEGER NOT NULL DEFAULT 0;
      UPDATE access_tokens SET feedback=1 WHERE name='Legacy';
      ALTER TABLE access_tokens DROP COLUMN comment_access;
      PRAGMA user_version=7;`);
    await app.close();
    app = await createApplication(config);
    expect(
      app.sessions.commentAccess(
        app.sessions.authenticateBearer("Bearer " + oldToken.bearerToken)!,
      ),
    ).toBe("guest");
    expect(
      app.sessions.commentAccess(
        app.sessions.authenticateBearer("Bearer original-credential")!,
      ),
    ).toBe("none");
    app.sessions.revokeToken(oldToken.id);
    app.sessions.revokeToken(String(app.sessions.listTokens()[0].id));
    app.sessions.changePassword("owner-new-password");
    await app.close();
    app = await createApplication(config);
    expect(
      app.sessions.authenticateBearer("Bearer original-credential"),
    ).toBeNull();
    expect(app.sessions.verifyPassword("owner-new-password")).toBe(true);
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it("takes what agents wrote upstream out of the guests' sight and keeps it for the owner", async () => {
  const dataDirectory = await mkdtemp(
    path.join(tmpdir(), "bibliotheca-upstream-"),
  );
  const config = loadConfig({
    dataDirectory,
    adminPassword: "original-password",
    encryptionKey: Buffer.alloc(32, 8),
  });
  let app = await createApplication(config);
  try {
    const { id } = await app.artifacts.createArtifact({
      title: "Plan",
      slug: "plan",
      file: { originalName: "plan.md", contents: Buffer.from("Friday") },
    });
    const guest = app.comments.add(id, "guest", "Alex", "Is it firm?");
    const open = app.comments.add(id, "owner", "Owner", "Check the date");
    // As upstream v0.1.1 writes them.
    const agentReply = (body: string, replyTo: string | null) => {
      const { id: replyId } = app.comments.add(id, "owner", "Agent", body);
      app.database
        .prepare("UPDATE comments SET agent_reply=1, reply_to=? WHERE id=?")
        .run(replyTo, replyId);
      return replyId;
    };
    const first = agentReply("Moved it", guest.id);
    const second = agentReply("And again", first);
    const orphan = agentReply("Its comment was deleted", null);
    app.database
      .prepare("UPDATE comments SET resolved_at='2026-12-27' WHERE id=?")
      .run(guest.id);
    const guestsSee = () => app.comments.list(id).map((c) => c.id);
    // Even before they are moved.
    expect(guestsSee()).toEqual([guest.id, open.id]);

    app.database.exec(
      "DELETE FROM fork_migrations WHERE name='upstream-agent-replies'",
    );
    await app.close();
    app = await createApplication(config);
    expect(guestsSee()).toEqual([guest.id, open.id]);
    const threads = new Map(
      app.comments.threads(id).map((comment) => [comment.id, comment]),
    );
    expect(threads.size).toBe(5);
    expect(threads.get(guest.id)).toMatchObject({ resolved: true });
    expect(threads.get(open.id)).toMatchObject({ resolved: false });
    for (const reply of [first, second])
      expect(threads.get(reply)).toMatchObject({
        authorType: "agent",
        displayName: "Agent",
        threadId: guest.id,
      });
    expect(threads.get(orphan)).toMatchObject({
      authorType: "agent",
      threadId: orphan,
      resolved: false,
    });
    expect(
      app.database
        .prepare(
          "SELECT COUNT(*) AS n FROM comments WHERE agent_reply=1 OR resolved_at IS NOT NULL",
        )
        .get()!.n,
    ).toBe(0);
  } finally {
    await app.close();
    await rm(dataDirectory, { recursive: true, force: true });
  }
});
