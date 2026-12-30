import type { SqliteDatabase } from "./database.js";
import type { AppConfig } from "./config.js";
import {
  randomUUID,
  scryptSync,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export const commentAccessLevels = ["none", "guest", "read", "manage"] as const;
export type CommentAccess = (typeof commentAccessLevels)[number];

export interface AdminSession {
  tokenHash: string;
  csrfToken?: string;
  expiresAt: string;
}

interface SessionRow {
  token_hash: string;
  csrf_hash: string;
  expires_at: string;
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function secretEqual(left: string, right: string): boolean {
  const leftDigest = createHash("sha256").update(left).digest();
  const rightDigest = createHash("sha256").update(right).digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

export class AdminSessionService {
  constructor(
    private readonly database: SqliteDatabase,
    private readonly config: AppConfig,
  ) {
    database.transaction(() => {
      if (database.prepare("SELECT id FROM owner").get()) return;
      if (!config.adminPassword)
        throw new Error("Set ADMIN_PASSWORD for the first start");
      this.setPassword(config.adminPassword);
      if (config.mcpBearerToken)
        this.addToken("Imported MCP token", config.mcpBearerToken);
    })();
  }

  private setPassword(value: string) {
    const salt = randomToken();
    const digest = scryptSync(value, salt, 64).toString("hex");
    this.database
      .prepare("INSERT OR REPLACE INTO owner(id,password_hash) VALUES(1,?)")
      .run(salt + ":" + digest);
  }

  verifyPassword(candidate: string) {
    const row = this.database.prepare("SELECT password_hash FROM owner").get()!;
    const [salt, digest] = String(row.password_hash).split(":");
    return timingSafeEqual(
      scryptSync(candidate, salt, 64),
      Buffer.from(digest, "hex"),
    );
  }

  changePassword(password: string) {
    this.database.transaction(() => {
      this.setPassword(password);
      this.database.exec(
        "DELETE FROM admin_sessions; DELETE FROM content_sessions WHERE authorization_kind='owner'; DELETE FROM preview_grants; DELETE FROM preview_render_grants; DELETE FROM owner_annotation_grants",
      );
    })();
  }

  listTokens() {
    return this.database
      .prepare(
        "SELECT id,name,comment_access AS commentAccess,comment_access != 'none' AS feedback,created_at AS createdAt FROM access_tokens ORDER BY created_at",
      )
      .all();
  }

  commentAccess(digest: string): CommentAccess {
    const row = this.database
      .prepare("SELECT comment_access FROM access_tokens WHERE digest=?")
      .get(digest) as { comment_access: CommentAccess } | undefined;
    return row?.comment_access ?? "none";
  }
  addToken(
    name: string,
    token = randomToken(),
    commentAccess: CommentAccess = "none",
  ) {
    const id = randomUUID();
    this.database
      .prepare(
        "INSERT INTO access_tokens(id,name,digest,created_at,comment_access) VALUES (?,?,?,?,?)",
      )
      .run(id, name, hash(token), new Date().toISOString(), commentAccess);
    return { id, bearerToken: token };
  }

  revokeToken(id: string) {
    this.database.prepare("DELETE FROM access_tokens WHERE id=?").run(id);
  }

  authenticateBearer(header: string | undefined) {
    if (!header?.startsWith("Bearer ")) return null;
    const digest = hash(header.slice(7));
    return this.database
      .prepare("SELECT id FROM access_tokens WHERE digest=?")
      .get(digest)
      ? digest
      : null;
  }

  create(): { sessionToken: string; csrfToken: string; expiresAt: string } {
    const sessionToken = randomToken();
    const csrfToken = randomToken();
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + this.config.sessionTtlSeconds * 1000,
    ).toISOString();
    this.database
      .prepare(
        "INSERT INTO admin_sessions (token_hash, csrf_hash, expires_at, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(hash(sessionToken), hash(csrfToken), expiresAt, now.toISOString());
    return { sessionToken, csrfToken, expiresAt };
  }

  authenticate(sessionToken: string | undefined): AdminSession | null {
    if (!sessionToken) return null;
    const now = new Date().toISOString();
    const row = this.database
      .prepare(
        "SELECT token_hash, csrf_hash, expires_at FROM admin_sessions WHERE token_hash = ? AND expires_at > ?",
      )
      .get(hash(sessionToken), now) as SessionRow | undefined;
    return row
      ? { tokenHash: row.token_hash, expiresAt: row.expires_at }
      : null;
  }

  rotateCsrf(session: AdminSession): string {
    const csrfToken = randomToken();
    const result = this.database
      .prepare("UPDATE admin_sessions SET csrf_hash = ? WHERE token_hash = ?")
      .run(hash(csrfToken), session.tokenHash);
    if (result.changes !== 1) throw new Error("Session no longer exists");
    return csrfToken;
  }

  validateCsrf(session: AdminSession, candidate: string | undefined): boolean {
    if (!candidate) return false;
    const row = this.database
      .prepare("SELECT csrf_hash FROM admin_sessions WHERE token_hash = ?")
      .get(session.tokenHash) as { csrf_hash: string } | undefined;
    return Boolean(row && secretEqual(row.csrf_hash, hash(candidate)));
  }

  destroy(sessionToken: string | undefined): void {
    if (sessionToken)
      this.database
        .prepare("DELETE FROM admin_sessions WHERE token_hash = ?")
        .run(hash(sessionToken));
  }

  deleteExpired(): void {
    this.database
      .prepare("DELETE FROM admin_sessions WHERE expires_at <= ?")
      .run(new Date().toISOString());
  }
}

interface Bucket {
  count: number;
  resetAt: number;
}

export class FixedWindowRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly maximum: number,
    private readonly windowMilliseconds: number,
  ) {}

  consume(key: string): { allowed: boolean; retryAfterSeconds: number } {
    const now = Date.now();
    const current = this.buckets.get(key);
    if (!current || current.resetAt <= now) {
      this.buckets.set(key, {
        count: 1,
        resetAt: now + this.windowMilliseconds,
      });
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (current.count >= this.maximum) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((current.resetAt - now) / 1000),
        ),
      };
    }
    current.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }
}
