import type { ArtifactRecord, ArtifactRepository } from "./artifacts.js";
import type { SqliteDatabase } from "./database.js";
import { isDocument } from "./documents/formats.js";
import { viewers } from "./documents/index.js";
import { renderMarkdown } from "./markdown.js";
import { relocate, type Anchor } from "./relocate.js";
import { htmlSearchText, SEARCH_TEXT_LIMIT } from "./search.js";

const entities: Record<string, string> = {
  mdash: "—",
  ndash: "–",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  middot: "·",
  bull: "•",
  copy: "©",
  euro: "€",
  times: "×",
};

/** The text a reader can select in the preview of this file. */
export async function readableText(
  fileType: ArtifactRecord["fileType"],
  contents: Buffer,
): Promise<string> {
  if (isDocument(fileType)) return viewers[fileType].text(contents);
  if (fileType !== "html" && fileType !== "markdown") return "";
  const source = contents.toString("utf8");
  const html = fileType === "markdown" ? renderMarkdown(source) : source;
  return htmlSearchText(
    html.replace(
      /&([a-z]+);/g,
      (match, name: string) => entities[name] ?? match,
    ),
  );
}

/** A version of an artifact, with the text search already holds for it. */
export interface Version {
  artifact: ArtifactRecord;
  searchText: string;
}

/**
 * A document's search text is the text its preview shows, so it need not be
 * read from the file again. HTML and Markdown are indexed differently.
 */
function indexedText({ artifact, searchText }: Version) {
  return isDocument(artifact.fileType) && searchText.length < SEARCH_TEXT_LIMIT
    ? searchText || undefined
    : undefined;
}

/**
 * Moves comments along to a new revision. One whose text cannot be placed keeps
 * its old version, shows as detached, and is tried again on the next revision.
 */
export async function followRevision(
  database: SqliteDatabase,
  artifacts: ArtifactRepository,
  current: Version,
  contents: Buffer,
  previous: Version,
): Promise<void> {
  const { id, updatedAt, fileType } = current.artifact;
  const anchors = database
    .prepare(
      `SELECT id, annotation_quote AS quote,
         COALESCE(annotation_prefix, '') AS prefix,
         COALESCE(annotation_suffix, '') AS suffix,
         annotation_version AS version
       FROM comments WHERE artifact_id = ? AND annotation_quote IS NOT NULL
         AND annotation_version IS NOT ?`,
    )
    .all(id, updatedAt) as unknown as (Anchor & { id: string })[];
  if (!anchors.length) return;

  /** The text a comment was last placed in. */
  async function textOf(version: string | null) {
    const indexed =
      version === previous.artifact.updatedAt && indexedText(previous);
    if (indexed) return indexed;
    const matches = artifacts
      .listArtifactRevisions(id)
      .filter((item) => item.createdAt === version);
    if (matches.length !== 1) return undefined;
    const revision = Number(matches[0].revision);
    const old = await artifacts.readArtifactRevision(id, revision);
    return readableText(old.artifact.fileType, old.contents);
  }

  // Search first, so that the write lock covers only the writes.
  const moves = await relocate(
    anchors,
    indexedText(current) ?? (await readableText(fileType, contents)),
    textOf,
  );
  // A newer revision may have arrived meanwhile; then this result is stale.
  const move = database.prepare(
    `UPDATE comments SET annotation_prefix = ?, annotation_suffix = ?,
       annotation_version = ?
     WHERE id = ? AND ? = (SELECT updated_at FROM artifacts WHERE id = ?)`,
  );
  database.transaction(() => {
    for (const { id: comment, prefix, suffix } of moves)
      move.run(prefix, suffix, updatedAt, comment, updatedAt, id);
  })();
}
