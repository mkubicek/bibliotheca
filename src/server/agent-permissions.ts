import { AdminSessionService } from "./auth.js";
import type { AppConfig } from "./config.js";
import type { SqliteDatabase } from "./database.js";

/**
 * Which access tokens may write comments. No token may until the owner says so;
 * it is kept beside upstream's token table, not in it.
 */
export class AgentSessions extends AdminSessionService {
  constructor(
    private readonly store: SqliteDatabase,
    config: AppConfig,
  ) {
    super(store, config);
  }

  allowCommenting(tokenId: string): void {
    this.store
      .prepare("INSERT INTO comment_writers (token_id) VALUES (?)")
      .run(tokenId);
  }

  /** The name to sign comments with, if this caller may write them. */
  commenter(digest: string): string | undefined {
    const row = this.store
      .prepare(
        `SELECT t.name FROM access_tokens t
         JOIN comment_writers w ON w.token_id = t.id WHERE t.digest = ?`,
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
      const write = Number(writers.has(token.id));
      return Object.assign(token, { write });
    });
  }
}
