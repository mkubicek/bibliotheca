import type { SqliteDatabase } from "./database.js";
import type { AppConfig } from "./config.js";
import {
  ArtifactError,
  type ArtifactRecord,
  type ArtifactRepository,
} from "./artifacts.js";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";

interface ShareRow {
  artifact_id: string;
  token_hash: string;
  token_ciphertext: string;
  token_iv: string;
  token_tag: string;
  comments_enabled: number;
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
}

interface ContentSessionRow {
  artifact_id: string;
  authorization_kind: "share" | "owner";
  share_token_hash: string | null;
  expires_at: string;
}

export interface ContentAuthorization {
  artifact: ArtifactRecord;
  kind: "share" | "owner";
  commentsEnabled: boolean;
}

export interface ShareDetails {
  expiresAt: string | null;
  url: string;
  commentsEnabled: boolean;
  createdAt: string;
}

function token(): string {
  return randomBytes(32).toString("base64url");
}

export function tokenHash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

const DEFAULT_SHARE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export class SharingService {
  constructor(
    private readonly database: SqliteDatabase,
    private readonly config: AppConfig,
    private readonly artifacts: ArtifactRepository,
  ) {}

  private encrypt(value: string): {
    ciphertext: string;
    iv: string;
    tag: string;
  } {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.config.encryptionKey, iv);
    const ciphertext = Buffer.concat([
      cipher.update(value, "utf8"),
      cipher.final(),
    ]);
    return {
      ciphertext: ciphertext.toString("base64url"),
      iv: iv.toString("base64url"),
      tag: cipher.getAuthTag().toString("base64url"),
    };
  }

  private decrypt(row: ShareRow): string {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.config.encryptionKey,
      Buffer.from(row.token_iv, "base64url"),
    );
    decipher.setAuthTag(Buffer.from(row.token_tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(row.token_ciphertext, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  }

  private rowForArtifact(artifactId: string): ShareRow | null {
    return (
      (this.database
        .prepare("SELECT * FROM shares WHERE artifact_id = ?")
        .get(artifactId) as ShareRow | undefined) ?? null
    );
  }

  /**
   * A new link ends after 14 days unless told otherwise; `null` never ends.
   * Leaving `expiresAt` out keeps what an existing link has.
   */
  enableShare(
    artifactId: string,
    commentsEnabled: boolean,
    expiresAt?: string | null,
  ): ShareDetails {
    const artifact = this.artifacts.getArtifact(artifactId);
    if (!artifact)
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    let row = this.rowForArtifact(artifactId);
    const now = new Date().toISOString();
    if (expiresAt && expiresAt <= now)
      throw new ArtifactError(
        "invalid_expiration",
        "Choose a future expiration",
      );
    if (!row || row.revoked_at || (row.expires_at && row.expires_at <= now)) {
      const rawToken = token();
      const encrypted = this.encrypt(rawToken);
      this.database
        .prepare(
          `INSERT INTO shares
        (artifact_id, token_hash, token_ciphertext, token_iv, token_tag, comments_enabled, created_at, revoked_at,expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, NULL,?)
        ON CONFLICT(artifact_id) DO UPDATE SET
          token_hash = excluded.token_hash,
          token_ciphertext = excluded.token_ciphertext,
          token_iv = excluded.token_iv,
          token_tag = excluded.token_tag,
          comments_enabled = excluded.comments_enabled,
          created_at = excluded.created_at,
          revoked_at = NULL,expires_at=excluded.expires_at`,
        )
        .run(
          artifactId,
          tokenHash(rawToken),
          encrypted.ciphertext,
          encrypted.iv,
          encrypted.tag,
          commentsEnabled ? 1 : 0,
          now,
          expiresAt === undefined
            ? new Date(Date.now() + DEFAULT_SHARE_DAYS * DAY_MS).toISOString()
            : expiresAt,
        );
      row = this.rowForArtifact(artifactId)!;
    } else {
      this.database
        .prepare(
          "UPDATE shares SET comments_enabled = ?,expires_at=? WHERE artifact_id = ?",
        )
        .run(
          commentsEnabled ? 1 : 0,
          expiresAt === undefined ? row.expires_at : expiresAt,
          artifactId,
        );
      row = this.rowForArtifact(artifactId)!;
    }
    const rawToken = this.decrypt(row);
    return {
      url: `${this.config.contentOrigin.origin}/a/${encodeURIComponent(artifact.slug)}#t=${rawToken}`,
      expiresAt: row.expires_at,
      commentsEnabled: Boolean(row.comments_enabled),
      createdAt: row.created_at,
    };
  }

  getShareDetails(artifactId: string): ShareDetails | null {
    const artifact = this.artifacts.getArtifact(artifactId);
    if (!artifact)
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    const row = this.rowForArtifact(artifactId);
    if (
      !row ||
      row.revoked_at ||
      (row.expires_at && row.expires_at <= new Date().toISOString())
    )
      return null;
    return {
      url: `${this.config.contentOrigin.origin}/a/${encodeURIComponent(artifact.slug)}#t=${this.decrypt(row)}`,
      expiresAt: row.expires_at,
      commentsEnabled: Boolean(row.comments_enabled),
      createdAt: row.created_at,
    };
  }

  revokeShare(artifactId: string): void {
    const row = this.rowForArtifact(artifactId);
    if (!row || row.revoked_at)
      throw new ArtifactError("share_not_found", "Active share not found", 404);
    const now = new Date().toISOString();
    this.database.transaction(() => {
      this.database
        .prepare("UPDATE shares SET revoked_at = ? WHERE artifact_id = ?")
        .run(now, artifactId);
      this.database
        .prepare(
          "DELETE FROM content_sessions WHERE artifact_id = ? AND authorization_kind = 'share'",
        )
        .run(artifactId);
    })();
  }

  private reusableContentSession(existing: string | undefined): string {
    if (!existing) return token();
    const active = this.database
      .prepare(
        "SELECT 1 FROM content_sessions WHERE token_hash = ? AND expires_at > ? LIMIT 1",
      )
      .get(tokenHash(existing), new Date().toISOString());
    return active ? existing : token();
  }

  exchangeShareToken(
    slug: string,
    rawToken: string,
    existingSession?: string,
  ): { sessionToken: string; artifact: ArtifactRecord } {
    const artifact = this.artifacts.getArtifactBySlug(slug);
    if (!artifact)
      throw new ArtifactError("invalid_share", "Share link is invalid", 404);
    const digest = tokenHash(rawToken);
    const row = this.database
      .prepare(
        "SELECT * FROM shares WHERE artifact_id = ? AND token_hash = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
      )
      .get(artifact.id, digest) as ShareRow | undefined;
    if (!row)
      throw new ArtifactError("invalid_share", "Share link is invalid", 404);
    const sessionToken = this.reusableContentSession(existingSession);
    const now = new Date();
    const expires = new Date(
      now.getTime() + this.config.shareSessionTtlSeconds * 1000,
    );
    this.database
      .prepare(
        `INSERT INTO content_sessions
      (token_hash, artifact_id, authorization_kind, share_token_hash, expires_at, created_at)
      VALUES (?, ?, 'share', ?, ?, ?)
      ON CONFLICT(token_hash, artifact_id) DO UPDATE SET
        authorization_kind = 'share', share_token_hash = excluded.share_token_hash,
        expires_at = excluded.expires_at, created_at = excluded.created_at`,
      )
      .run(
        tokenHash(sessionToken),
        artifact.id,
        row.token_hash,
        expires.toISOString(),
        now.toISOString(),
      );
    return { sessionToken, artifact };
  }

  createPreviewGrant(
    artifactId: string,
    sessionHash?: string,
  ): { url: string; expiresAt: string } {
    const artifact = this.artifacts.getArtifact(artifactId);
    if (!artifact)
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    const grant = token();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    this.database
      .prepare(
        "INSERT INTO preview_grants (token_hash, artifact_id, expires_at, used_at) VALUES (?, ?, ?, NULL)",
      )
      .run(tokenHash(grant), artifact.id, expiresAt);
    if (sessionHash)
      this.database
        .prepare("INSERT INTO preview_owners VALUES (?, ?)")
        .run(tokenHash(grant), sessionHash);
    return {
      url: `${this.config.contentOrigin.origin}/a/${encodeURIComponent(artifact.slug)}#preview=${grant}`,
      expiresAt,
    };
  }

  exchangePreviewGrant(
    slug: string,
    grant: string,
  ): {
    artifact: ArtifactRecord;
    embeddedGrant: string;
    directGrant: string;
    downloadGrant: string;
    annotationGrant: string;
    sessionToken: string;
  } {
    const artifact = this.artifacts.getArtifactBySlug(slug);
    if (!artifact)
      throw new ArtifactError(
        "invalid_preview",
        "Preview grant is invalid",
        404,
      );
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const annotationExpiresAt = new Date(
      Date.now() + this.config.sessionTtlSeconds * 1000,
    ).toISOString();
    const sessionToken = token();
    const embeddedGrant = token();
    const directGrant = token();
    const downloadGrant = token();
    const annotationGrant = token();
    this.database.transaction(() => {
      const result = this.database
        .prepare(
          `UPDATE preview_grants SET used_at = ?
          WHERE token_hash = ? AND artifact_id = ? AND used_at IS NULL AND expires_at > ?`,
        )
        .run(now, tokenHash(grant), artifact.id, now);
      if (result.changes !== 1)
        throw new ArtifactError(
          "invalid_preview",
          "Preview grant is invalid",
          404,
        );
      const insertRenderGrant = this.database.prepare(
        `INSERT INTO preview_render_grants
          (token_hash, artifact_id, purpose, expires_at, used_at)
          VALUES (?, ?, ?, ?, NULL)`,
      );
      insertRenderGrant.run(
        tokenHash(embeddedGrant),
        artifact.id,
        "content",
        expiresAt,
      );
      insertRenderGrant.run(
        tokenHash(downloadGrant),
        artifact.id,
        "download",
        expiresAt,
      );
      this.database
        .prepare(
          `INSERT INTO preview_grants
            (token_hash, artifact_id, expires_at, used_at)
            VALUES (?, ?, ?, NULL)`,
        )
        .run(tokenHash(directGrant), artifact.id, expiresAt);
      this.database
        .prepare(
          `INSERT INTO owner_annotation_grants
            (token_hash, artifact_id, expires_at, created_at)
            VALUES (?, ?, ?, ?)`,
        )
        .run(tokenHash(annotationGrant), artifact.id, annotationExpiresAt, now);
      this.database
        .prepare(
          `INSERT INTO content_sessions
         (token_hash, artifact_id, authorization_kind, share_token_hash, expires_at, created_at)
         VALUES (?, ?, 'owner', NULL, ?, ?)`,
        )
        .run(
          tokenHash(sessionToken),
          artifact.id,
          new Date(
            Date.now() + this.config.shareSessionTtlSeconds * 1000,
          ).toISOString(),
          now,
        );
      // What the link hands on ends with the same library session.
      const handOn = this.database.prepare(
        `INSERT INTO preview_owners
         SELECT ?, session_hash FROM preview_owners WHERE token_hash = ?`,
      );
      for (const next of [
        embeddedGrant,
        downloadGrant,
        directGrant,
        annotationGrant,
        sessionToken,
      ])
        handOn.run(tokenHash(next), tokenHash(grant));
    })();
    return {
      artifact,
      embeddedGrant,
      directGrant,
      downloadGrant,
      annotationGrant,
      sessionToken,
    };
  }

  authorizeOwnerAnnotationGrant(slug: string, grant: string): ArtifactRecord {
    const artifact = this.artifacts.getArtifactBySlug(slug);
    if (!artifact)
      throw new ArtifactError(
        "invalid_preview",
        "Preview grant is invalid",
        404,
      );
    const active = this.database
      .prepare(
        `SELECT 1 FROM owner_annotation_grants
         WHERE token_hash = ? AND artifact_id = ? AND expires_at > ?`,
      )
      .get(tokenHash(grant), artifact.id, new Date().toISOString());
    if (!active)
      throw new ArtifactError(
        "invalid_preview",
        "Preview grant is invalid",
        404,
      );
    return artifact;
  }

  consumePreviewRenderGrant(
    slug: string,
    grant: string,
    purpose: "content" | "download",
  ): ArtifactRecord {
    const artifact = this.artifacts.getArtifactBySlug(slug);
    if (!artifact)
      throw new ArtifactError(
        "invalid_preview",
        "Preview grant is invalid",
        404,
      );
    const now = new Date().toISOString();
    const result = this.database
      .prepare(
        `UPDATE preview_render_grants SET used_at = ?
         WHERE token_hash = ? AND artifact_id = ? AND purpose = ?
           AND used_at IS NULL AND expires_at > ?`,
      )
      .run(now, tokenHash(grant), artifact.id, purpose, now);
    if (result.changes !== 1)
      throw new ArtifactError(
        "invalid_preview",
        "Preview grant is invalid",
        404,
      );
    return artifact;
  }

  authorizeContent(
    slug: string,
    rawSessionToken: string | undefined,
  ): ContentAuthorization | null {
    if (!rawSessionToken) return null;
    const artifact = this.artifacts.getArtifactBySlug(slug);
    if (!artifact) return null;
    const now = new Date().toISOString();
    const session = this.database
      .prepare(
        `SELECT artifact_id, authorization_kind, share_token_hash, expires_at
      FROM content_sessions WHERE token_hash = ? AND artifact_id = ? AND expires_at > ?`,
      )
      .get(tokenHash(rawSessionToken), artifact.id, now) as
      ContentSessionRow | undefined;
    if (!session) return null;
    if (session.authorization_kind === "owner")
      return { artifact, kind: "owner", commentsEnabled: true };
    const share = this.database
      .prepare(
        "SELECT * FROM shares WHERE artifact_id = ? AND token_hash = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
      )
      .get(artifact.id, session.share_token_hash) as ShareRow | undefined;
    if (!share) return null;
    return {
      artifact,
      kind: "share",
      commentsEnabled: Boolean(share.comments_enabled),
    };
  }

  contentCsrfToken(rawSessionToken: string, artifactId: string): string {
    return createHmac("sha256", this.config.encryptionKey)
      .update(`content-csrf\0${rawSessionToken}\0${artifactId}`)
      .digest("base64url");
  }

  validateContentCsrf(
    rawSessionToken: string,
    artifactId: string,
    candidate: string | undefined,
  ): boolean {
    if (!candidate) return false;
    const expected = this.contentCsrfToken(rawSessionToken, artifactId);
    const expectedDigest = createHash("sha256").update(expected).digest();
    const candidateDigest = createHash("sha256").update(candidate).digest();
    return timingSafeEqual(expectedDigest, candidateDigest);
  }

  clearContentSession(rawSessionToken: string | undefined): void {
    if (rawSessionToken)
      this.database
        .prepare("DELETE FROM content_sessions WHERE token_hash = ?")
        .run(tokenHash(rawSessionToken));
  }

  deleteExpired(): void {
    const now = new Date().toISOString();
    this.database
      .prepare("DELETE FROM content_sessions WHERE expires_at <= ?")
      .run(now);
    this.database
      .prepare(
        "DELETE FROM preview_grants WHERE expires_at <= ? OR used_at IS NOT NULL",
      )
      .run(now);
    this.database
      .prepare(
        "DELETE FROM preview_render_grants WHERE expires_at <= ? OR used_at IS NOT NULL",
      )
      .run(now);
    this.database
      .prepare("DELETE FROM owner_annotation_grants WHERE expires_at <= ?")
      .run(now);
  }
}

export interface CommentAnnotation {
  quote: string;
  prefix: string;
  suffix: string;
  artifactVersion: string;
  detached: boolean;
}

export interface CommentRecord {
  id: string;
  artifactId: string;
  authorType: "owner" | "guest";
  displayName: string;
  body: string;
  annotation: CommentAnnotation | null;
  createdAt: string;
}

interface CommentRow {
  id: string;
  artifact_id: string;
  author_type: "owner" | "guest";
  display_name: string;
  body: string;
  annotation_quote: string | null;
  annotation_prefix: string | null;
  annotation_suffix: string | null;
  annotation_version: string | null;
  created_at: string;
}

function mapComment(row: CommentRow, artifactVersion: string): CommentRecord {
  return {
    id: row.id,
    artifactId: row.artifact_id,
    authorType: row.author_type,
    displayName: row.display_name,
    body: row.body,
    annotation:
      row.annotation_quote && row.annotation_version
        ? {
            quote: row.annotation_quote,
            prefix: row.annotation_prefix ?? "",
            suffix: row.annotation_suffix ?? "",
            artifactVersion: row.annotation_version,
            detached: row.annotation_version !== artifactVersion,
          }
        : null,
    createdAt: row.created_at,
  };
}

export class CommentRepository {
  constructor(
    private readonly database: SqliteDatabase,
    private readonly artifacts: ArtifactRepository,
  ) {}

  markRead(id: string, ids: string[]) {
    const mark = this.database.prepare(
      "UPDATE comments SET seen=1 WHERE artifact_id=? AND id=?",
    );
    this.database.transaction(() => {
      for (const comment of ids) mark.run(id, comment);
    })();
  }
  /**
   * What guests are shown. Upstream also keeps agent replies in this table;
   * here they belong in the thread tables, and any that remain are left out.
   */
  list(artifactId: string): CommentRecord[] {
    const artifact = this.artifacts.getArtifact(artifactId);
    if (!artifact)
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    return (
      this.database
        .prepare(
          "SELECT * FROM comments WHERE artifact_id = ? AND agent_reply = 0 ORDER BY created_at, rowid",
        )
        .all(artifactId) as unknown as CommentRow[]
    ).map((row) => mapComment(row, artifact.updatedAt));
  }

  add(
    artifactId: string,
    authorType: "owner" | "guest",
    displayNameValue: string,
    bodyValue: string,
    annotationValue?: { quote: string; prefix: string; suffix: string },
    /** Its ID, if the sender chose one, and the version it was written on. */
    sent: { id?: string; version?: string } = {},
  ): CommentRecord {
    const artifact = this.artifacts.getArtifact(artifactId);
    if (!artifact)
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    // Sent again, because the answer to the first time was lost.
    const known =
      sent.id && this.list(artifactId).find(({ id }) => id === sent.id);
    if (known) return known;
    const displayName = displayNameValue.trim();
    const body = bodyValue.trim();
    if (displayName.length < 1 || displayName.length > 80)
      throw new ArtifactError(
        "invalid_display_name",
        "Display name must be between 1 and 80 characters",
      );
    if (body.length < 1 || body.length > 5000)
      throw new ArtifactError(
        "invalid_comment",
        "Comment must be between 1 and 5000 characters",
      );
    const annotation = annotationValue
      ? {
          quote: annotationValue.quote.trim(),
          prefix: annotationValue.prefix,
          suffix: annotationValue.suffix,
        }
      : null;
    if (
      annotation &&
      (annotation.quote.length < 1 ||
        annotation.quote.length > 2000 ||
        annotation.prefix.length > 200 ||
        annotation.suffix.length > 200)
    )
      throw new ArtifactError(
        "invalid_annotation",
        "Annotation selection is invalid",
      );
    const id = sent.id ?? randomUUID();
    const version = sent.version ?? artifact.updatedAt;
    const createdAt = new Date().toISOString();
    this.database
      .prepare(
        `INSERT INTO comments
          (id, artifact_id, author_type, display_name, body,
           annotation_quote, annotation_prefix, annotation_suffix,
           annotation_version, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        artifactId,
        authorType,
        displayName,
        body,
        annotation?.quote ?? null,
        annotation?.prefix ?? null,
        annotation?.suffix ?? null,
        annotation ? version : null,
        createdAt,
      );
    return mapComment(
      {
        id,
        artifact_id: artifactId,
        author_type: authorType,
        display_name: displayName,
        body,
        annotation_quote: annotation?.quote ?? null,
        annotation_prefix: annotation?.prefix ?? null,
        annotation_suffix: annotation?.suffix ?? null,
        annotation_version: annotation ? version : null,
        created_at: createdAt,
      },
      artifact.updatedAt,
    );
  }

  delete(commentId: string): void {
    const result = this.database
      .prepare("DELETE FROM comments WHERE id = ?")
      .run(commentId);
    if (result.changes !== 1)
      throw new ArtifactError("comment_not_found", "Comment not found", 404);
  }
}
