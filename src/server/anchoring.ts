import type { ArtifactRecord, ArtifactRepository } from "./artifacts.js";
import type { SqliteDatabase } from "./database.js";
import { isDocument } from "./documents/formats.js";
import { viewers } from "./documents/index.js";
import { renderMarkdown } from "./markdown.js";
import { relocate, type Anchor } from "./relocate.js";
import { htmlSearchText, SEARCH_TEXT_LIMIT } from "./search.js";

/** How much of the surrounding text an agent gives is compared, and stored. */
const CONTEXT = 32;
const STORED = 120;

export interface Quote {
  quote: string;
  prefix: string;
  suffix: string;
}

const squeeze = (value: string) => value.replace(/\s+/g, "");

type Target = Partial<Quote> & { quote: string };

/**
 * Finds the one place a quote supplied by an agent points at. Surrounding text,
 * if given, has to match; without it the quote must appear only once.
 */
export function placeQuote(
  text: string,
  target: Target,
): Quote | "missing" | "ambiguous" {
  const found = quoteFinder(text)(target);
  return typeof found === "string" ? found : found.place;
}

/** The same for many quotes from one text, with where each begins and ends. */
export function quoteFinder(text: string) {
  const { squeezed, origin } = squeezeWithOrigin(text);
  return (
    target: Target,
  ): { place: Quote; start: number; end: number } | "missing" | "ambiguous" => {
    const quote = squeeze(target.quote);
    const prefix = squeeze(target.prefix ?? "").slice(-CONTEXT);
    const suffix = squeeze(target.suffix ?? "").slice(0, CONTEXT);
    const places = occurrences(squeezed, quote).filter(
      (at) =>
        squeezed.endsWith(prefix, at) &&
        squeezed.startsWith(suffix, at + quote.length),
    );
    if (places.length !== 1) return places.length ? "ambiguous" : "missing";
    const [at] = places;
    return {
      place: quoteAt(text, origin, at, quote.length),
      start: origin[at],
      end: origin[at + quote.length - 1] + 1,
    };
  };
}

function squeezeWithOrigin(text: string) {
  let squeezed = "";
  const origin: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    if (/\s/.test(text[index])) continue;
    squeezed += text[index];
    origin.push(index);
  }
  return { squeezed, origin };
}

function occurrences(text: string, quote: string) {
  const places: number[] = [];
  if (!quote) return places;
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1))
    places.push(at);
  return places;
}

/** The stored form: the text as it stands, with what surrounds it. */
function quoteAt(
  text: string,
  origin: number[],
  at: number,
  length: number,
): Quote {
  const start = origin[at];
  const end = origin[at + length - 1] + 1;
  return {
    quote: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - STORED), start),
    suffix: text.slice(end, end + STORED),
  };
}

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
  return plainText(fileType === "markdown" ? renderMarkdown(source) : source);
}

/** Without what the page does not show, such as the title of its window. */
export function shownHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(
      /<(script|style|noscript|template|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
      " ",
    );
}

export function plainText(html: string): string {
  return htmlSearchText(
    shownHtml(html).replace(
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
  // The owner's and guests' comments, the threads agents started, and the
  // passages a summary refers to.
  const tables = ["comments", "thread_entries", "summary_sources"] as const;
  const anchors = tables.flatMap((table) =>
    (
      database
        .prepare(
          `SELECT id, annotation_quote AS quote,
             COALESCE(annotation_prefix, '') AS prefix,
             COALESCE(annotation_suffix, '') AS suffix,
             annotation_version AS version
           FROM ${table}
           WHERE artifact_id = ? AND annotation_quote IS NOT NULL
             AND annotation_version IS NOT ?`,
        )
        .all(id, updatedAt) as unknown as (Anchor & { id: string })[]
    ).map((row) => ({ table, ...row })),
  );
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
  database.transaction(() => {
    for (const { table, id: comment, prefix, suffix } of moves)
      database
        .prepare(
          `UPDATE ${table} SET annotation_prefix = ?, annotation_suffix = ?,
             annotation_version = ?
           WHERE id = ? AND ? = (SELECT updated_at FROM artifacts WHERE id = ?)`,
        )
        .run(prefix, suffix, updatedAt, comment, updatedAt, id);
  })();
}
