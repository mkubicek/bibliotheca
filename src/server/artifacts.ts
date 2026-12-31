import {
  acceptedFiles,
  formats,
  documentTypes,
  isDocument,
} from "./documents/formats.js";
import { viewers } from "./documents/index.js";
import {
  htmlSearchText,
  markdownSearchText,
  normalizeSearchText,
} from "./search.js";
import type { SqliteDatabase } from "./database.js";
import type { Version } from "./anchoring.js";
import type { AppConfig } from "./config.js";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export const ARTIFACT_TYPES = [
  "html",
  "markdown",
  "png",
  "jpeg",
  ...documentTypes,
] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

export interface ArtifactRecord {
  id: string;
  title: string;
  slug: string;
  fileType: ArtifactType;
  mediaType: string;
  originalName: string;
  storagePath: string;
  sizeBytes: number;
  sha256: string;
  folderId: string | null;
  folderName: string | null;
  createdAt: string;
  updatedAt: string;
  unread: number;
  expiresAt: string | null;
  shared: boolean;
  commentsEnabled: boolean;
  revision: number;
}

export interface FolderRecord {
  parentId: string | null;
  path: string;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  artifactCount: number;
}

export interface UploadedFile {
  originalName: string;
  declaredMediaType?: string;
  contents: Buffer;
}

export interface CreateArtifactInput {
  title: string;
  slug: string;
  folderId?: string | null;
  file: UploadedFile;
}

export class ArtifactError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
  ) {
    super(message);
    this.name = "ArtifactError";
  }
}

interface DetectedFile {
  fileType: ArtifactType;
  mediaType: string;
  extension: string;
  searchText: string;
}

interface ArtifactRow {
  id: string;
  title: string;
  slug: string;
  file_type: ArtifactType;
  media_type: string;
  original_name: string;
  storage_path: string;
  size_bytes: number;
  sha256: string | null;
  folder_id: string | null;
  folder_name: string | null;
  created_at: string;
  updated_at: string;
  unread: number;
  expires_at: string | null;
  shared: number;
  comments_enabled: number;
  revision: number;
}

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const textDecoder = new TextDecoder("utf-8", { fatal: true });

function folderName(nameValue: string) {
  const name = nameValue.trim();
  if (name.includes("/") || name === "." || name === "..")
    throw new ArtifactError(
      "invalid_folder_name",
      "Use a name without slashes or relative path components",
    );
  if (name.length < 1 || name.length > 100)
    throw new ArtifactError(
      "invalid_folder_name",
      "Folder name must be between 1 and 100 characters",
    );
  return name;
}
export function cleanTitle(value: string): string {
  const title = value.trim();
  if (title.length < 1 || title.length > 200)
    throw new ArtifactError(
      "invalid_title",
      "Title must be between 1 and 200 characters",
    );
  return title;
}

export function validateSlug(value: string): string {
  if (value.length < 1 || value.length > 100 || !slugPattern.test(value)) {
    throw new ArtifactError(
      "invalid_slug",
      "Slug must contain lowercase letters, numbers, and single hyphens only",
    );
  }
  return value;
}

function decodeText(contents: Buffer): string {
  try {
    const value = textDecoder.decode(contents);
    if (value.includes("\0"))
      throw new ArtifactError(
        "invalid_text",
        "Text artifacts must not contain NUL bytes",
      );
    return value;
  } catch (error) {
    if (error instanceof ArtifactError) throw error;
    throw new ArtifactError(
      "invalid_encoding",
      "Text artifacts must use valid UTF-8",
    );
  }
}

async function detectFile(file: UploadedFile): Promise<DetectedFile> {
  const extension = path.extname(file.originalName).toLowerCase();
  const contents = file.contents;
  if ([".html", ".htm"].includes(extension)) {
    const text = decodeText(contents);
    return {
      fileType: "html",
      mediaType: "text/html; charset=utf-8",
      extension: ".html",
      searchText: htmlSearchText(text),
    };
  }
  if ([".md", ".markdown"].includes(extension)) {
    const text = decodeText(contents);
    return {
      fileType: "markdown",
      mediaType: "text/markdown; charset=utf-8",
      extension: ".md",
      searchText: markdownSearchText(text),
    };
  }
  if (
    extension === ".png" &&
    contents.length >= 32 &&
    contents
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    contents.subarray(12, 16).toString("ascii") === "IHDR" &&
    contents
      .subarray(contents.length - 8, contents.length - 4)
      .toString("ascii") === "IEND"
  ) {
    return {
      fileType: "png",
      mediaType: "image/png",
      extension: ".png",
      searchText: "",
    };
  }
  if (
    [".jpg", ".jpeg"].includes(extension) &&
    contents.length >= 4 &&
    contents[0] === 0xff &&
    contents[1] === 0xd8 &&
    contents[2] === 0xff &&
    contents[contents.length - 2] === 0xff &&
    contents[contents.length - 1] === 0xd9
  ) {
    return {
      fileType: "jpeg",
      mediaType: "image/jpeg",
      extension: ".jpg",
      searchText: "",
    };
  }
  const type = extension.slice(1);
  if (isDocument(type) && (await viewers[type].validate(contents))) {
    return {
      fileType: type,
      mediaType: formats[type],
      extension,
      searchText: normalizeSearchText(await viewers[type].text(contents)),
    };
  }
  throw new ArtifactError(
    "unsupported_file",
    "File must be valid HTML, Markdown, PNG, JPEG, or a supported document with a matching extension",
    415,
  );
}

function mapArtifact(row: ArtifactRow): ArtifactRecord {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    fileType: row.file_type,
    mediaType: row.media_type,
    originalName: row.original_name,
    storagePath: row.storage_path,
    sizeBytes: row.size_bytes,
    sha256: row.sha256 ?? "",
    folderId: row.folder_id,
    folderName: row.folder_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    unread: row.unread,
    expiresAt: row.expires_at,
    shared: Boolean(row.shared),
    commentsEnabled: Boolean(row.comments_enabled),
    revision: row.revision,
  };
}

function constraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "errcode" in error &&
    error.errcode === 2067
  );
}

export class ArtifactRepository {
  /** Called after a new revision is committed, however it was made. */
  onRevision?: (
    current: Version,
    contents: Buffer,
    previous: Version,
  ) => Promise<void>;

  private readonly filesDirectory: string;
  private readonly temporaryDirectory: string;

  constructor(
    private readonly database: SqliteDatabase,
    private readonly config: AppConfig,
  ) {
    this.filesDirectory = path.join(config.dataDirectory, "files");
    this.temporaryDirectory = path.join(config.dataDirectory, "tmp");
  }

  async initialize(): Promise<void> {
    await fs.mkdir(this.filesDirectory, { recursive: true, mode: 0o700 });
    await fs.mkdir(this.temporaryDirectory, { recursive: true, mode: 0o700 });
    this.database.prepare("DELETE FROM storage_reservations").run();
    const missingHashes = this.database
      .prepare("SELECT id, storage_path FROM artifacts WHERE sha256 IS NULL")
      .all() as Array<{ id: string; storage_path: string }>;
    for (const artifact of missingHashes) {
      const contents = await fs.readFile(
        this.absoluteStoragePath(artifact.storage_path),
      );
      this.database
        .prepare("UPDATE artifacts SET sha256 = ? WHERE id = ?")
        .run(createHash("sha256").update(contents).digest("hex"), artifact.id);
    }
  }

  private artifactSelect(): string {
    return `
      SELECT a.id, a.title, a.slug, a.file_type, a.media_type, a.original_name,
        a.storage_path, a.size_bytes, a.sha256, a.folder_id, a.created_at,
        a.updated_at, a.revision, f.name AS folder_name, s.expires_at,
        (SELECT COUNT(*) FROM comments c
          WHERE c.artifact_id = a.id AND c.author_type = 'guest' AND c.seen = 0) AS unread,
        s.artifact_id IS NOT NULL AS shared,
        COALESCE(s.comments_enabled, 0) AS comments_enabled
      FROM artifacts a
      LEFT JOIN folders f ON f.id = a.folder_id
      LEFT JOIN shares s ON s.artifact_id = a.id AND s.revoked_at IS NULL
        AND (s.expires_at IS NULL OR s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;
  }

  getArtifact(id: string): ArtifactRecord | null {
    const row = this.database
      .prepare(`${this.artifactSelect()} WHERE a.id = ?`)
      .get(id) as ArtifactRow | undefined;
    return row ? mapArtifact(row) : null;
  }

  getArtifactBySlug(slug: string): ArtifactRecord | null {
    const row = this.database
      .prepare(`${this.artifactSelect()} WHERE a.slug = ?`)
      .get(slug) as ArtifactRow | undefined;
    return row ? mapArtifact(row) : null;
  }

  listArtifacts(
    options: { search?: string; folder?: string; limit?: number } = {},
  ): ArtifactRecord[] {
    const conditions: string[] = [];
    const parameters: string[] = [];
    const search = options.search?.trim().toLowerCase();
    if (search) {
      const escaped = search.replace(/[\\%_]/g, "\\$&");
      conditions.push(
        "(lower(a.title) LIKE ? ESCAPE '\\' OR lower(a.slug) LIKE ? ESCAPE '\\' OR lower(a.search_text) LIKE ? ESCAPE '\\')",
      );
      const pattern = `%${escaped}%`;
      parameters.push(pattern, pattern, pattern);
    }
    if (options.folder === "unfiled") {
      conditions.push("a.folder_id IS NULL");
    } else if (options.folder) {
      conditions.push("a.folder_id = ?");
      parameters.push(options.folder);
    }
    const limit = options.limit ?? -1;
    const where = conditions.length ? ` WHERE ${conditions.join(" AND ")}` : "";
    const rows = this.database
      .prepare(
        `${this.artifactSelect()}${where} ORDER BY a.updated_at DESC, a.id DESC LIMIT ?`,
      )
      .all(...parameters, limit) as unknown as ArtifactRow[];
    return rows.map(mapArtifact);
  }

  usedStorageBytes(): number {
    const row = this.database
      .prepare(
        "SELECT COALESCE((SELECT SUM(size_bytes) FROM artifacts), 0) + COALESCE((SELECT SUM(size_bytes) FROM artifact_revisions), 0) AS total",
      )
      .get() as { total: number };
    return row.total;
  }

  private reserveStorage(incomingBytes: number, replacedBytes = 0): string {
    if (incomingBytes > this.config.uploadLimitBytes)
      throw new ArtifactError(
        "upload_too_large",
        "File exceeds the upload limit",
        413,
      );
    const reservationBytes = Math.max(0, incomingBytes - replacedBytes);
    const reservationId = randomUUID();
    this.database.transaction(() => {
      const reserved = this.database
        .prepare(
          "SELECT COALESCE(SUM(bytes), 0) AS total FROM storage_reservations",
        )
        .get() as { total: number };
      if (
        this.usedStorageBytes() + reserved.total + reservationBytes >
        this.config.storageLimitBytes
      ) {
        throw new ArtifactError(
          "storage_limit_exceeded",
          "Artifact storage limit would be exceeded",
          413,
        );
      }
      this.database
        .prepare(
          "INSERT INTO storage_reservations (id, bytes, created_at) VALUES (?, ?, ?)",
        )
        .run(reservationId, reservationBytes, new Date().toISOString());
    })();
    return reservationId;
  }

  private releaseStorageReservation(reservationId: string): void {
    this.database
      .prepare("DELETE FROM storage_reservations WHERE id = ?")
      .run(reservationId);
  }

  private relativeStoragePath(artifactId: string, extension: string): string {
    return path.posix.join("files", artifactId, `${randomUUID()}${extension}`);
  }

  private absoluteStoragePath(relativePath: string): string {
    const absolute = path.resolve(this.config.dataDirectory, relativePath);
    const expectedPrefix = `${path.resolve(this.config.dataDirectory)}${path.sep}`;
    if (!absolute.startsWith(expectedPrefix))
      throw new Error("Invalid storage path");
    return absolute;
  }

  private async stageFile(
    contents: Buffer,
    finalRelativePath: string,
  ): Promise<string> {
    const finalPath = this.absoluteStoragePath(finalRelativePath);
    await fs.mkdir(path.dirname(finalPath), { recursive: true, mode: 0o700 });
    const temporaryPath = path.join(
      path.dirname(finalPath),
      `.${randomUUID()}.upload`,
    );
    try {
      const handle = await fs.open(temporaryPath, "wx", 0o600);
      try {
        await handle.writeFile(contents);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.rename(temporaryPath, finalPath);
    } catch (error) {
      await fs.rm(temporaryPath, { force: true });
      throw error;
    }
    // Windows can flush the written file, but not a read-only directory handle.
    if (process.platform === "win32") return finalPath;
    const directory = await fs.open(path.dirname(finalPath), "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
    return finalPath;
  }

  validateCreateMetadata(
    input: {
      title: string;
      slug: string;
      folderId?: string | null;
      filename: string;
      sizeBytes: number;
    },
    options: {
      allowExistingSlug?: boolean;
      allowMissingFolder?: boolean;
    } = {},
  ): {
    title: string;
    slug: string;
    filename: string;
    folderId: string | null;
  } {
    const title = cleanTitle(input.title);
    const slug = validateSlug(input.slug);
    const filename = path.basename(input.filename).slice(0, 255);
    if (
      !filename ||
      !acceptedFiles.split(",").includes(path.extname(filename).toLowerCase())
    )
      throw new ArtifactError(
        "unsupported_file",
        "Filename must use a supported artifact extension",
        415,
      );
    if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 1)
      throw new ArtifactError(
        "invalid_size",
        "Size must be a positive integer",
      );
    if (input.sizeBytes > this.config.uploadLimitBytes)
      throw new ArtifactError(
        "upload_too_large",
        "File exceeds the upload limit",
        413,
      );
    const folderId = input.folderId ?? null;
    if (folderId && !options.allowMissingFolder && !this.getFolder(folderId))
      throw new ArtifactError("folder_not_found", "Folder not found", 404);
    if (!options.allowExistingSlug && this.getArtifactBySlug(slug))
      throw new ArtifactError(
        "duplicate_slug",
        "An artifact with this slug already exists",
        409,
      );
    return { title, slug, filename, folderId };
  }

  async createArtifact(
    input: CreateArtifactInput,
    options: {
      onCommit?: (artifactId: string, committedAt: string) => void;
    } = {},
  ): Promise<ArtifactRecord> {
    const title = cleanTitle(input.title);
    const slug = validateSlug(input.slug);
    const detected = await detectFile(input.file);
    if (input.folderId && !this.getFolder(input.folderId))
      throw new ArtifactError("folder_not_found", "Folder not found", 404);

    const reservationId = this.reserveStorage(input.file.contents.length);
    const id = randomUUID();
    const storagePath = this.relativeStoragePath(id, detected.extension);
    let finalPath: string | undefined;
    const now = new Date().toISOString();
    const sha256 = createHash("sha256")
      .update(input.file.contents)
      .digest("hex");
    try {
      finalPath = await this.stageFile(input.file.contents, storagePath);
      this.database.transaction(() => {
        this.database
          .prepare(
            `INSERT INTO artifacts
            (id, title, slug, file_type, media_type, original_name, storage_path, size_bytes, sha256, search_text, folder_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            title,
            slug,
            detected.fileType,
            detected.mediaType,
            path.basename(input.file.originalName).slice(0, 255),
            storagePath,
            input.file.contents.length,
            sha256,
            detected.searchText,
            input.folderId ?? null,
            now,
            now,
          );
        options.onCommit?.(id, now);
        this.releaseStorageReservation(reservationId);
      })();
    } catch (error) {
      this.releaseStorageReservation(reservationId);
      if (finalPath) {
        await fs.rm(finalPath, { force: true });
        await fs.rm(path.dirname(finalPath), { recursive: true, force: true });
      }
      if (constraintError(error))
        throw new ArtifactError(
          "duplicate_slug",
          "An artifact with this slug already exists",
          409,
        );
      throw error;
    }
    return this.getArtifact(id)!;
  }

  /**
   * For everything that comes with a token. Guests see a shared document, so only
   * the owner changes it, in the library.
   */
  assertChangeable(
    id: string,
    expectedRevision: number | null = null,
  ): ArtifactRecord {
    const current = this.getArtifact(id);
    if (!current)
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    if (expectedRevision !== null && current.revision !== expectedRevision)
      throw new ArtifactError(
        "stale_revision",
        `The artifact is at revision ${current.revision}, not ${expectedRevision}. Read it again before replacing it.`,
        409,
      );
    if (current.shared)
      throw new ArtifactError(
        "artifact_shared",
        "Guests can see this artifact, so only its owner can change it. Ask them to stop sharing it first.",
        409,
      );
    return current;
  }

  async replaceArtifact(
    id: string,
    file: UploadedFile,
    options: {
      // Runs inside the transaction; throwing keeps the current revision.
      beforeCommit?: () => void;
      onCommit?: (artifactId: string, committedAt: string) => void;
    } = {},
  ): Promise<ArtifactRecord> {
    const current = this.getArtifact(id);
    if (!current)
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    const detected = await detectFile(file);
    const previousText = this.database
      .prepare("SELECT search_text AS text FROM artifacts WHERE id = ?")
      .get(id)?.text as string | undefined;
    const reservationId = this.reserveStorage(file.contents.length);
    const storagePath = this.relativeStoragePath(id, detected.extension);
    let finalPath: string | undefined;
    const now = new Date().toISOString();
    const sha256 = createHash("sha256").update(file.contents).digest("hex");
    try {
      finalPath = await this.stageFile(file.contents, storagePath);
      this.database.transaction(() => {
        options.beforeCommit?.();
        const revision = current.revision;
        this.database
          .prepare(
            `INSERT INTO artifact_revisions
           (artifact_id, revision, file_type, media_type, original_name, storage_path, size_bytes, sha256, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            revision,
            current.fileType,
            current.mediaType,
            current.originalName,
            current.storagePath,
            current.sizeBytes,
            current.sha256,
            current.updatedAt,
          );
        const result = this.database
          .prepare(
            `UPDATE artifacts SET
            file_type = ?, media_type = ?, original_name = ?, storage_path = ?, size_bytes = ?, sha256 = ?, search_text = ?, updated_at = ?, revision = revision + 1
            WHERE id = ?`,
          )
          .run(
            detected.fileType,
            detected.mediaType,
            path.basename(file.originalName).slice(0, 255),
            storagePath,
            file.contents.length,
            sha256,
            detected.searchText,
            now,
            id,
          );
        if (result.changes !== 1)
          throw new ArtifactError(
            "artifact_not_found",
            "Artifact not found",
            404,
          );
        options.onCommit?.(id, now);
        this.releaseStorageReservation(reservationId);
      })();
    } catch (error) {
      this.releaseStorageReservation(reservationId);
      if (finalPath) await fs.rm(finalPath, { force: true });
      throw error;
    }
    const replaced = this.getArtifact(id)!;
    await this.moveComments(
      { artifact: replaced, searchText: detected.searchText },
      file.contents,
      { artifact: current, searchText: previousText ?? "" },
    );
    return replaced;
  }

  private async moveComments(
    ...revision: Parameters<NonNullable<typeof this.onRevision>>
  ) {
    try {
      await this.onRevision?.(...revision);
    } catch (error) {
      // The revision is saved; its comments stay detached.
      console.warn("Could not move comments to the new revision:", error);
    }
  }

  /** For a comment that arrives later than the revision after its own. */
  async moveLateComments(artifact: ArtifactRecord): Promise<void> {
    const version = { artifact, searchText: "" };
    const contents = await this.readArtifactFile(artifact);
    await this.moveComments(version, contents, version);
  }

  async readArtifactFile(artifact: ArtifactRecord): Promise<Buffer> {
    return fs.readFile(this.absoluteStoragePath(artifact.storagePath));
  }

  async readArtifactRevision(id: string, revision: number) {
    const current = this.getArtifact(id);
    if (!current)
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    if (revision === current.revision)
      return {
        revision,
        artifact: current,
        contents: await this.readArtifactFile(current),
      };
    const row = this.database
      .prepare(
        `SELECT revision, file_type, media_type, original_name, storage_path, size_bytes, sha256
       FROM artifact_revisions WHERE artifact_id = ? AND revision = ?`,
      )
      .get(id, revision) as
      | {
          revision: number;
          file_type: ArtifactType;
          media_type: string;
          original_name: string;
          storage_path: string;
          size_bytes: number;
          sha256: string;
        }
      | undefined;
    if (!row)
      throw new ArtifactError(
        "revision_not_found",
        "Artifact revision not found",
        404,
      );
    return {
      revision: row.revision,
      artifact: {
        ...current,
        fileType: row.file_type,
        mediaType: row.media_type,
        originalName: row.original_name,
        sizeBytes: row.size_bytes,
        sha256: row.sha256,
      },
      contents: await fs.readFile(this.absoluteStoragePath(row.storage_path)),
    };
  }

  listArtifactRevisions(id: string) {
    const current = this.getArtifact(id);
    if (!current)
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    const previous = this.database
      .prepare(
        "SELECT revision, file_type AS fileType, original_name AS filename, size_bytes AS sizeBytes, sha256, created_at AS createdAt FROM artifact_revisions WHERE artifact_id = ?",
      )
      .all(id);
    return [
      ...previous,
      {
        revision: current.revision,
        filename: current.originalName,
        fileType: current.fileType,
        sizeBytes: current.sizeBytes,
        sha256: current.sha256,
        createdAt: current.updatedAt,
      },
    ];
  }

  async deleteArtifact(id: string): Promise<void> {
    const artifact = this.getArtifact(id);
    if (!artifact)
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    const originalPath = this.absoluteStoragePath(artifact.storagePath);
    const historicalPaths = (
      this.database
        .prepare(
          "SELECT storage_path FROM artifact_revisions WHERE artifact_id = ?",
        )
        .all(id) as Array<{ storage_path: string }>
    ).map((row) => this.absoluteStoragePath(row.storage_path));
    const trashPath = path.join(
      this.temporaryDirectory,
      `${randomUUID()}.deleted`,
    );
    await fs.rename(originalPath, trashPath);
    try {
      this.database.prepare("DELETE FROM artifacts WHERE id = ?").run(id);
    } catch (error) {
      await fs.mkdir(path.dirname(originalPath), {
        recursive: true,
        mode: 0o700,
      });
      await fs.rename(trashPath, originalPath);
      throw error;
    }
    await fs.rm(trashPath, { force: true });
    for (const historicalPath of historicalPaths)
      await fs.rm(historicalPath, { force: true });
    await fs.rm(path.dirname(originalPath), { recursive: true, force: true });
  }

  updateArtifact(
    id: string,
    input: { title?: string; slug?: string; folderId?: string | null },
  ): ArtifactRecord {
    const current = this.getArtifact(id);
    if (!current)
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    const title =
      input.title === undefined ? current.title : cleanTitle(input.title);
    const slug =
      input.slug === undefined ? current.slug : validateSlug(input.slug);
    const folderId =
      input.folderId === undefined ? current.folderId : input.folderId;
    if (folderId && !this.getFolder(folderId))
      throw new ArtifactError("folder_not_found", "Folder not found", 404);
    try {
      this.database
        .prepare(
          // updated_at identifies the file revision and anchors annotations.
          "UPDATE artifacts SET title = ?, slug = ?, folder_id = ? WHERE id = ?",
        )
        .run(title, slug, folderId, id);
    } catch (error) {
      if (constraintError(error))
        throw new ArtifactError(
          "duplicate_slug",
          "An artifact with this slug already exists",
          409,
        );
      throw error;
    }
    return this.getArtifact(id)!;
  }

  folderId(path: string): string | null {
    if (path === "/") return null;
    const folder = this.listFolders().find((f) => f.path === path);
    if (!folder)
      throw new ArtifactError("folder_not_found", "Folder not found", 404);
    return folder.id;
  }
  mkdir(path: string) {
    if (!path.startsWith("/") || path.includes("//") || path.endsWith("/"))
      throw new ArtifactError("invalid_path", "Use an absolute folder path");
    const index = path.lastIndexOf("/");
    return this.createFolder(
      path.slice(index + 1),
      this.folderId(path.slice(0, index) || "/"),
    );
  }
  listFolders(): FolderRecord[] {
    return this.database
      .prepare(
        `WITH RECURSIVE tree(id,path) AS (
 SELECT id,'/'||name FROM folders WHERE parent_id IS NULL
 UNION ALL SELECT f.id,t.path||'/'||f.name FROM folders f JOIN tree t ON f.parent_id=t.id
 )
 SELECT f.id,f.parent_id,t.path,f.name,f.created_at,f.updated_at, COUNT(a.id) AS artifact_count
      FROM folders f JOIN tree t ON f.id=t.id LEFT JOIN artifacts a ON a.folder_id = f.id
      GROUP BY f.id ORDER BY t.path COLLATE NOCASE`,
      )
      .all()
      .map((row) => {
        const item = row as {
          id: string;
          name: string;
          created_at: string;
          updated_at: string;
          artifact_count: number;
        };
        return {
          id: item.id,
          name: item.name,
          createdAt: item.created_at,
          updatedAt: item.updated_at,
          parentId: row.parent_id as string | null,
          path: String(row.path),
          artifactCount: item.artifact_count,
        };
      });
  }

  getFolder(id: string): FolderRecord | null {
    return this.listFolders().find((folder) => folder.id === id) ?? null;
  }

  createFolder(
    nameValue: string,
    parentId: string | null = null,
  ): FolderRecord {
    if (parentId && !this.getFolder(parentId))
      throw new ArtifactError(
        "folder_not_found",
        "Parent folder not found",
        404,
      );
    const name = folderName(nameValue);
    const id = randomUUID();
    const now = new Date().toISOString();
    try {
      this.database
        .prepare(
          "INSERT INTO folders (id, name, created_at, updated_at,parent_id) VALUES (?, ?, ?, ?,?)",
        )
        .run(id, name, now, now, parentId);
    } catch (error) {
      if (constraintError(error))
        throw new ArtifactError(
          "duplicate_folder",
          "A folder with this name already exists",
          409,
        );
      throw error;
    }
    return this.getFolder(id)!;
  }

  renameFolder(
    id: string,
    nameValue?: string,
    parentId?: string | null,
  ): FolderRecord {
    const current = this.getFolder(id);
    if (!current)
      throw new ArtifactError("folder_not_found", "Folder not found", 404);
    nameValue ??= current.name;
    if (parentId === undefined) parentId = current.parentId;
    const target = parentId ? this.getFolder(parentId) : null;
    if (
      target &&
      (target.id === id || target.path.startsWith(current.path + "/"))
    )
      throw new ArtifactError(
        "invalid_move",
        "Cannot move a folder into itself",
      );
    if (parentId && !target)
      throw new ArtifactError(
        "folder_not_found",
        "Parent folder not found",
        404,
      );
    const name = folderName(nameValue);
    try {
      const result = this.database
        .prepare(
          "UPDATE folders SET name = ?, updated_at = ?,parent_id=? WHERE id = ?",
        )
        .run(name, new Date().toISOString(), parentId, id);
      if (result.changes !== 1)
        throw new ArtifactError("folder_not_found", "Folder not found", 404);
    } catch (error) {
      if (error instanceof ArtifactError) throw error;
      if (constraintError(error))
        throw new ArtifactError(
          "duplicate_folder",
          "A folder with this name already exists",
          409,
        );
      throw error;
    }
    return this.getFolder(id)!;
  }

  deleteFolder(id: string): void {
    if (this.listFolders().some((f) => f.parentId === id))
      throw new ArtifactError(
        "folder_not_empty",
        "Move subfolders before deleting this folder",
        409,
      );
    const result = this.database
      .prepare("DELETE FROM folders WHERE id = ?")
      .run(id);
    if (result.changes !== 1)
      throw new ArtifactError("folder_not_found", "Folder not found", 404);
  }
}
