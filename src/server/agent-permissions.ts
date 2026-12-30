import { AdminSessionService, type CommentAccess } from "./auth.js";
import type { AppConfig } from "./config.js";
import type { SqliteDatabase } from "./database.js";

/**
 * Upstream's comment access levels, and "write" between them: comment, reply and
 * resolve without seeing anything a guest wrote. Every level reads the owner's
 * own comments, so "guest" and "read" allow the same here.
 */
export const tokenAccessLevels = [
  "none",
  "guest",
  "read",
  "write",
  "manage",
] as const;
export type TokenAccess = (typeof tokenAccessLevels)[number];

/**
 * Who may write comments. Upstream's column has no value for "write", so those
 * tokens are kept beside its table, not in it.
 */
export class AgentSessions extends AdminSessionService {
  constructor(
    private readonly store: SqliteDatabase,
    config: AppConfig,
  ) {
    super(store, config);
  }

  issueToken(name: string, access: TokenAccess) {
    const level: CommentAccess = access === "write" ? "none" : access;
    return this.store.transaction(() => {
      const token = this.addToken(name, undefined, level);
      if (access === "write")
        this.store
          .prepare("INSERT INTO comment_writers (token_id) VALUES (?)")
          .run(token.id);
      return token;
    })();
  }

  canReadFeedback(digest: string): boolean {
    return this.commentAccess(digest) !== "none";
  }

  /** The name to sign comments with, if this caller may write them. */
  commenter(digest: string): string | undefined {
    const row = this.store
      .prepare(
        `SELECT name FROM access_tokens WHERE digest = ? AND
           (comment_access = 'manage' OR id IN (SELECT token_id FROM comment_writers))`,
      )
      .get(digest);
    return row ? String(row.name) : undefined;
  }

  listTokens() {
    const writers = new Set(
      this.store
        .prepare("SELECT token_id FROM comment_writers")
        .all()
        .map((row) => row.token_id),
    );
    return super.listTokens().map((token) => {
      const guests = token.commentAccess !== "none";
      const writes = token.commentAccess === "manage" || writers.has(token.id);
      const commentAccess: TokenAccess = writes
        ? guests
          ? "manage"
          : "write"
        : guests
          ? "read"
          : "none";
      return Object.assign(token, { commentAccess });
    });
  }
}
