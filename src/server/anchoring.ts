import type { ArtifactRecord } from "./artifacts.js";
import type { SqliteDatabase } from "./database.js";
import { isDocument } from "./documents/formats.js";
import { viewers } from "./documents/index.js";
import { renderMarkdown } from "./markdown.js";
import { htmlSearchText } from "./search.js";

/** How much surrounding text decides between places, and how much is stored. */
const CONTEXT = 32;
const STORED = 120;
/** A shorter quote found once, with both sides changed, is likely chance. */
const SHORT = 16;

export interface Quote {
  quote: string;
  prefix: string;
  suffix: string;
}

const squeeze = (value: string) => value.replace(/\s+/g, "");

/**
 * Finds the one place a quote supplied by an agent points at. Surrounding text,
 * if given, has to match; without it the quote must appear only once.
 */
export function placeQuote(
  text: string,
  target: Partial<Quote> & { quote: string },
): Quote | "missing" | "ambiguous" {
  const { squeezed, origin } = squeezeWithOrigin(text);
  const quote = squeeze(target.quote);
  const prefix = squeeze(target.prefix ?? "").slice(-CONTEXT);
  const suffix = squeeze(target.suffix ?? "").slice(0, CONTEXT);
  const places = occurrences(squeezed, quote).filter(
    (at) =>
      squeezed.endsWith(prefix, at) &&
      squeezed.startsWith(suffix, at + quote.length),
  );
  if (places.length !== 1) return places.length ? "ambiguous" : "missing";
  return quoteAt(text, origin, places[0], quote.length);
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

/**
 * Finds where a quote now is. Returns nothing when it is gone or could be in
 * more than one place: a highlight in the wrong place is worse than none.
 * Whitespace is ignored, as the preview's annotation script does.
 */
export function findQuote(text: string, target: Quote): Quote | null {
  return quoteFinder(text)(target);
}

/** Reads the text once, however many quotes are then looked up in it. */
function quoteFinder(text: string) {
  const { squeezed, origin } = squeezeWithOrigin(text);
  return (target: Quote): Quote | null => {
    const quote = squeeze(target.quote);
    const prefix = squeeze(target.prefix).slice(-CONTEXT);
    const suffix = squeeze(target.suffix).slice(0, CONTEXT);
    let best = -1;
    let places: number[] = [];
    for (const at of occurrences(squeezed, quote)) {
      const after = at + quote.length;
      // No context means the quote stood at that edge of the text.
      const score =
        Number(prefix ? squeezed.endsWith(prefix, at) : at === 0) +
        Number(
          suffix
            ? squeezed.startsWith(suffix, after)
            : after === squeezed.length,
        );
      if (score > best) [best, places] = [score, [at]];
      else if (score === best) places.push(at);
    }
    if (places.length !== 1 || (best === 0 && quote.length < SHORT))
      return null;
    return quoteAt(text, origin, places[0], quote.length);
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
  const html = fileType === "markdown" ? renderMarkdown(source) : source;
  return htmlSearchText(
    html.replace(
      /&([a-z]+);/g,
      (match, name: string) => entities[name] ?? match,
    ),
  );
}

interface Row {
  id: string;
  quote: string;
  prefix: string | null;
  suffix: string | null;
}

/**
 * Moves comments along to a new revision. One whose text cannot be placed keeps
 * its old version, shows as detached, and is tried again on the next revision.
 */
export async function followRevision(
  database: SqliteDatabase,
  artifact: ArtifactRecord,
  contents: Buffer,
): Promise<void> {
  const select = (table: string) =>
    database
      .prepare(
        `SELECT id, annotation_quote AS quote, annotation_prefix AS prefix,
           annotation_suffix AS suffix
         FROM ${table} WHERE artifact_id = ? AND annotation_quote IS NOT NULL`,
      )
      .all(artifact.id) as unknown as Row[];
  // The owner's and guests' comments, and the threads agents started.
  const rows = ["comments", "thread_entries"].flatMap((table) =>
    select(table).map((row) => ({ table, row })),
  );
  if (!rows.length) return;
  const find = quoteFinder(await readableText(artifact.fileType, contents));
  // Search first, so that the write lock covers only the writes.
  const moves = rows.flatMap(({ table, row }) => {
    const found = find({
      quote: row.quote,
      prefix: row.prefix ?? "",
      suffix: row.suffix ?? "",
    });
    return found ? [{ table, id: row.id, ...found }] : [];
  });
  database.transaction(() => {
    for (const { table, id, prefix, suffix } of moves)
      database
        .prepare(
          `UPDATE ${table} SET annotation_prefix = ?, annotation_suffix = ?,
             annotation_version = ? WHERE id = ?`,
        )
        .run(prefix, suffix, artifact.updatedAt, id);
  })();
}
