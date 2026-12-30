import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { Request, RequestHandler } from "express";
import type { AppConfig } from "./config.js";
import type { SqliteDatabase } from "./database.js";
import { ArtifactError, type ArtifactRepository } from "./artifacts.js";

// The one caller behind the Access sign-in on the agent hostname.
export const accessCaller = "cloudflare-access-owner";
const uploadLifetimeMilliseconds = 60 * 60 * 1000;
// A secret made for one upload does not need to live long.
const secretUploadLifetimeMilliseconds = 15 * 60 * 1000;
const sha256Pattern = /^[a-f0-9]{64}$/;
const secretHeaderPattern = /^Bearer bibup_([a-f0-9]{64})$/;

export interface PrepareUploadInput {
  title: string;
  slug: string;
  filename: string;
  folderId?: string | null;
  sizeBytes: number;
  sha256: string;
  idempotencyKey: string;
  replaceArtifactId?: string;
  // Lets the upload be sent with this secret instead of the caller's credential.
  uploadSecretSha256?: string;
  expectedRevision?: number;
  allowShared?: boolean;
}

interface UploadRow {
  id: string;
  caller_id: string;
  idempotency_key: string;
  title: string;
  slug: string;
  filename: string;
  folder_id: string | null;
  size_bytes: number;
  sha256: string;
  state: "pending" | "receiving" | "committed" | "failed" | "expired";
  artifact_id: string | null;
  target_artifact_id: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
  last_error: string | null;
  upload_secret_sha256: string | null;
  expected_revision: number | null;
  allow_shared: number;
}

export class ExecutorUploadService {
  private readonly uploadDirectory: string;

  constructor(
    private readonly database: SqliteDatabase,
    private readonly config: AppConfig,
    private readonly artifacts: ArtifactRepository,
    private readonly callerId = "",
    private readonly uploadOrigin = config.adminOrigin,
  ) {
    this.uploadDirectory = path.join(config.dataDirectory, "tmp", "uploads");
  }
  forCaller(callerId: string) {
    return new ExecutorUploadService(
      this.database,
      this.config,
      this.artifacts,
      callerId,
      this.uploadOrigin,
    );
  }

  async initialize(): Promise<void> {
    await fs.mkdir(this.uploadDirectory, { recursive: true, mode: 0o700 });
    const now = new Date().toISOString();
    this.database
      .prepare(
        `UPDATE executor_uploads
         SET state = 'pending', updated_at = ?, last_error = 'Upload interrupted before completion'
         WHERE state = 'receiving'`,
      )
      .run(now);
    this.database
      .prepare(
        `UPDATE executor_uploads SET state = 'expired', updated_at = ?
         WHERE state = 'pending' AND expires_at <= ?`,
      )
      .run(now, now);
    for (const entry of await fs.readdir(this.uploadDirectory)) {
      if (entry.endsWith(".part"))
        await fs.rm(path.join(this.uploadDirectory, entry), { force: true });
    }
  }

  deleteExpired(): void {
    const now = new Date().toISOString();
    this.database
      .prepare(
        `UPDATE executor_uploads SET state = 'expired', updated_at = ?
         WHERE state IN ('pending', 'receiving') AND expires_at <= ?`,
      )
      .run(now, now);
  }

  private uploadUrl(row: UploadRow) {
    // A secret works on the library hostname, which has no sign-in of its own
    // in front of uploads.
    const origin = row.upload_secret_sha256
      ? this.config.adminOrigin
      : this.uploadOrigin;
    return new URL(`/uploads/${row.id}`, origin).toString();
  }

  // Who prepared the upload, if the header carries that upload's own secret.
  secretCaller(uploadId: string, header: string | undefined): string | null {
    const secret = header?.match(secretHeaderPattern)?.[1];
    const row = secret ? this.rowById(uploadId) : null;
    if (!secret || !row?.upload_secret_sha256) return null;
    const presented = createHash("sha256").update(secret).digest();
    const expected = Buffer.from(row.upload_secret_sha256, "hex");
    return timingSafeEqual(presented, expected) &&
      this.stillSignedIn(row.caller_id)
      ? row.caller_id
      : null;
  }

  // Revoking a token also ends the uploads it prepared.
  private stillSignedIn(callerId: string): boolean {
    if (callerId === accessCaller)
      return Boolean(this.config.accessSignIn?.agents);
    return Boolean(
      this.database
        .prepare("SELECT 1 FROM access_tokens WHERE digest = ?")
        .get(callerId),
    );
  }

  private rowById(uploadId: string): UploadRow | null {
    return (
      (this.database
        .prepare("SELECT * FROM executor_uploads WHERE id = ?")
        .get(uploadId) as UploadRow | undefined) ?? null
    );
  }

  private rowByIdempotencyKey(idempotencyKey: string): UploadRow | null {
    return (
      (this.database
        .prepare(
          "SELECT * FROM executor_uploads WHERE caller_id = ? AND idempotency_key = ?",
        )
        .get(this.callerId, idempotencyKey) as UploadRow | undefined) ?? null
    );
  }

  private privateArtifactResult(row: UploadRow) {
    if (!row.artifact_id)
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    return {
      uploadId: row.id,
      status: "committed" as const,
      artifactId: row.artifact_id,
      privateUrl: `${this.config.adminOrigin.origin}/?view=${row.artifact_id}`,
      sizeBytes: row.size_bytes,
      sha256: row.sha256,
    };
  }

  private pendingResult(row: UploadRow) {
    return {
      uploadId: row.id,
      status: row.state,
      uploadUrl: this.uploadUrl(row),
      expiresAt: row.expires_at,
      method: "PUT" as const,
      headers: {
        "Content-Type": "application/octet-stream",
        ...(row.upload_secret_sha256
          ? { Authorization: "Bearer bibup_<your upload secret>" }
          : {}),
      },
      sizeBytes: row.size_bytes,
      sha256: row.sha256,
      lastError: row.last_error,
    };
  }

  prepareReplacement(input: {
    artifactId: string;
    filename: string;
    sizeBytes: number;
    sha256: string;
    idempotencyKey: string;
    uploadSecretSha256?: string;
    expectedRevision?: number;
    allowShared?: boolean;
  }) {
    const artifact = this.artifacts.getArtifact(input.artifactId);
    if (!artifact)
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    return this.prepare({
      title: artifact.title,
      slug: artifact.slug,
      filename: input.filename,
      folderId: artifact.folderId,
      sizeBytes: input.sizeBytes,
      sha256: input.sha256,
      idempotencyKey: input.idempotencyKey,
      replaceArtifactId: artifact.id,
      uploadSecretSha256: input.uploadSecretSha256,
      expectedRevision: input.expectedRevision,
      allowShared: input.allowShared,
    });
  }

  prepare(input: PrepareUploadInput) {
    const sha256 = input.sha256.toLowerCase();
    if (!sha256Pattern.test(sha256))
      throw new ArtifactError(
        "invalid_sha256",
        "SHA-256 must be 64 lowercase hexadecimal characters",
      );
    const secretSha256 = input.uploadSecretSha256?.toLowerCase() ?? null;
    if (secretSha256 !== null && !sha256Pattern.test(secretSha256))
      throw new ArtifactError(
        "invalid_sha256",
        "uploadSecretSha256 must be 64 hexadecimal characters",
      );
    const expectedRevision = input.expectedRevision ?? null;
    const allowShared = input.allowShared ? 1 : 0;
    if (secretSha256 && input.replaceArtifactId && expectedRevision === null)
      throw new ArtifactError(
        "expected_revision_required",
        "Say which revision you read in expectedRevision",
      );
    const idempotencyKey = input.idempotencyKey.trim();
    if (idempotencyKey.length < 1 || idempotencyKey.length > 200)
      throw new ArtifactError(
        "invalid_idempotency_key",
        "Idempotency key must be between 1 and 200 characters",
      );
    const existing = this.rowByIdempotencyKey(idempotencyKey);
    const targetArtifact = input.replaceArtifactId
      ? this.artifacts.getArtifact(input.replaceArtifactId)
      : null;
    if (input.replaceArtifactId && !targetArtifact)
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    const metadata = this.artifacts.validateCreateMetadata(
      {
        title: input.title,
        slug: input.slug,
        filename: input.filename,
        folderId: input.folderId,
        sizeBytes: input.sizeBytes,
      },
      {
        allowExistingSlug: Boolean(existing) || Boolean(targetArtifact),
        allowMissingFolder: Boolean(existing),
      },
    );
    if (existing) {
      const sameMetadata =
        existing.title === metadata.title &&
        existing.slug === metadata.slug &&
        existing.filename === metadata.filename &&
        existing.folder_id === metadata.folderId &&
        existing.size_bytes === input.sizeBytes &&
        existing.sha256 === sha256 &&
        existing.target_artifact_id === (input.replaceArtifactId ?? null) &&
        existing.upload_secret_sha256 === secretSha256 &&
        existing.expected_revision === expectedRevision &&
        existing.allow_shared === allowShared;
      if (!sameMetadata)
        throw new ArtifactError(
          "idempotency_conflict",
          "Idempotency key was already used with different upload metadata",
          409,
        );
      if (existing.state === "committed")
        return this.privateArtifactResult(existing);
      if (
        existing.state === "expired" ||
        (existing.state !== "failed" &&
          Date.parse(existing.expires_at) <= Date.now())
      )
        throw new ArtifactError(
          "upload_expired",
          "Upload expired; prepare a new upload with a new idempotency key",
          410,
        );
      if (existing.state === "failed")
        throw new ArtifactError(
          "upload_failed",
          existing.last_error ?? "Upload can no longer be committed",
          409,
        );
      return this.pendingResult(existing);
    }

    // Fail before the bytes are sent; the commit checks again.
    if (input.replaceArtifactId && expectedRevision !== null)
      this.artifacts.assertReplaceable(
        input.replaceArtifactId,
        expectedRevision,
        input.allowShared,
      );
    const id = randomUUID();
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() +
        (secretSha256
          ? secretUploadLifetimeMilliseconds
          : uploadLifetimeMilliseconds),
    ).toISOString();
    this.database
      .prepare(
        `INSERT INTO executor_uploads
         (id, caller_id, idempotency_key, title, slug, filename, folder_id, size_bytes, sha256, state, expires_at, created_at, updated_at, target_artifact_id, upload_secret_sha256, expected_revision, allow_shared)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        this.callerId,
        idempotencyKey,
        metadata.title,
        metadata.slug,
        metadata.filename,
        metadata.folderId,
        input.sizeBytes,
        sha256,
        expiresAt,
        now.toISOString(),
        now.toISOString(),
        input.replaceArtifactId ?? null,
        secretSha256,
        expectedRevision,
        allowShared,
      );
    return this.pendingResult(this.rowById(id)!);
  }

  status(uploadId: string) {
    const row = this.rowById(uploadId);
    if (!row || row.caller_id !== this.callerId)
      throw new ArtifactError("upload_not_found", "Upload not found", 404);
    if (
      ["pending", "receiving"].includes(row.state) &&
      Date.parse(row.expires_at) <= Date.now()
    ) {
      this.database
        .prepare(
          "UPDATE executor_uploads SET state = 'expired', updated_at = ? WHERE id = ?",
        )
        .run(new Date().toISOString(), row.id);
      row.state = "expired";
    }
    if (row.state === "committed") return this.privateArtifactResult(row);
    return {
      uploadId: row.id,
      status: row.state,
      expiresAt: row.expires_at,
      sizeBytes: row.size_bytes,
      sha256: row.sha256,
      lastError: row.last_error,
    };
  }

  async receive(uploadId: string, request: Request) {
    const row = this.rowById(uploadId);
    if (!row || !this.callerId || row.caller_id !== this.callerId)
      throw new ArtifactError(
        "invalid_upload_credential",
        "Upload not found",
        404,
      );
    if (row.state === "committed")
      throw new ArtifactError(
        "upload_already_committed",
        "Upload was already committed and cannot be reused",
        409,
      );
    if (row.state !== "pending")
      throw new ArtifactError(
        "upload_not_writable",
        `Upload is ${row.state} and cannot receive bytes`,
        row.state === "expired" ? 410 : 409,
      );
    if (Date.parse(row.expires_at) <= Date.now()) {
      this.database
        .prepare(
          "UPDATE executor_uploads SET state = 'expired', updated_at = ? WHERE id = ?",
        )
        .run(new Date().toISOString(), row.id);
      throw new ArtifactError("upload_expired", "Upload expired", 410);
    }
    if (request.get("content-type") !== "application/octet-stream")
      throw new ArtifactError(
        "invalid_content_type",
        "Content-Type must be application/octet-stream",
        415,
      );
    const contentLength = Number(request.get("content-length"));
    if (
      !Number.isSafeInteger(contentLength) ||
      contentLength !== row.size_bytes
    )
      throw new ArtifactError(
        "size_mismatch",
        `Content-Length must equal the prepared size of ${row.size_bytes} bytes`,
        422,
      );

    const startedAt = new Date().toISOString();
    const acquired = this.database
      .prepare(
        `UPDATE executor_uploads SET state = 'receiving', updated_at = ?, last_error = NULL
         WHERE id = ? AND state = 'pending'`,
      )
      .run(startedAt, row.id);
    if (acquired.changes !== 1)
      throw new ArtifactError(
        "upload_in_progress",
        "Another request is already writing this upload",
        409,
      );

    const temporaryPath = path.join(this.uploadDirectory, `${row.id}.part`);
    let handle: fs.FileHandle | undefined;
    try {
      await fs.rm(temporaryPath, { force: true });
      handle = await fs.open(temporaryPath, "wx", 0o600);
      const hash = createHash("sha256");
      let received = 0;
      for await (const value of request) {
        const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
        received += chunk.length;
        if (
          received > row.size_bytes ||
          received > this.config.uploadLimitBytes
        )
          throw new ArtifactError(
            "upload_too_large",
            "Received bytes exceed the prepared or configured upload limit",
            413,
          );
        hash.update(chunk);
        await handle.write(chunk);
      }
      await handle.sync();
      await handle.close();
      handle = undefined;
      const receivedSha256 = hash.digest("hex");
      if (received !== row.size_bytes || receivedSha256 !== row.sha256) {
        this.database
          .prepare(
            `UPDATE executor_uploads SET state = 'pending', updated_at = ?, last_error = ?
             WHERE id = ? AND state = 'receiving'`,
          )
          .run(
            new Date().toISOString(),
            "Received bytes did not match the prepared size and SHA-256",
            row.id,
          );
        throw new ArtifactError(
          "upload_integrity_mismatch",
          "Received bytes do not match the prepared size and SHA-256",
          422,
        );
      }

      const contents = await fs.readFile(temporaryPath);
      const artifact = row.target_artifact_id
        ? await this.artifacts.replaceArtifact(
            row.target_artifact_id,
            { originalName: row.filename, contents },
            {
              beforeCommit: () => {
                if (row.expected_revision !== null)
                  this.artifacts.assertReplaceable(
                    row.target_artifact_id!,
                    row.expected_revision,
                    row.allow_shared === 1,
                  );
              },
              onCommit: (artifactId, committedAt) => {
                const committed = this.database
                  .prepare(
                    `UPDATE executor_uploads
                     SET state = 'committed', artifact_id = ?, updated_at = ?, last_error = NULL
                     WHERE id = ? AND state = 'receiving'
                       AND (upload_secret_sha256 IS NULL OR expires_at > ?)`,
                  )
                  .run(artifactId, committedAt, row.id, committedAt);
                if (committed.changes !== 1)
                  throw new Error("Upload state changed before commit");
              },
            },
          )
        : await this.artifacts.createArtifact(
            {
              title: row.title,
              slug: row.slug,
              folderId: row.folder_id,
              file: { originalName: row.filename, contents },
            },
            {
              onCommit: (artifactId, committedAt) => {
                const committed = this.database
                  .prepare(
                    `UPDATE executor_uploads
                     SET state = 'committed', artifact_id = ?, updated_at = ?, last_error = NULL
                     WHERE id = ? AND state = 'receiving'
                       AND (upload_secret_sha256 IS NULL OR expires_at > ?)`,
                  )
                  .run(artifactId, committedAt, row.id, committedAt);
                if (committed.changes !== 1)
                  throw new Error("Upload state changed before commit");
              },
            },
          );
      return {
        artifactId: artifact.id,
        privateUrl: `${this.config.adminOrigin.origin}/?view=${artifact.id}`,
        sizeBytes: artifact.sizeBytes,
        sha256: artifact.sha256,
      };
    } catch (error) {
      await handle?.close().catch(() => undefined);
      const message =
        error instanceof Error ? error.message.slice(0, 500) : "Upload failed";
      this.database
        .prepare(
          `UPDATE executor_uploads SET state = 'pending', updated_at = ?, last_error = ?
           WHERE id = ? AND state = 'receiving'`,
        )
        .run(new Date().toISOString(), message, row.id);
      throw error;
    } finally {
      await fs.rm(temporaryPath, { force: true });
    }
  }

  putHandler(): RequestHandler {
    return async (request, response, next) => {
      try {
        const uploadId = request.params.uploadId;
        if (typeof uploadId !== "string")
          throw new ArtifactError("invalid_upload_id", "Upload ID is invalid");
        const result = await this.receive(uploadId, request);
        response.status(201).json(result);
      } catch (error) {
        next(error);
      }
    };
  }
}
