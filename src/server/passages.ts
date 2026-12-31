import { plainText, quoteFinder, shownHtml, type Quote } from "./anchoring.js";
import type { ArtifactRecord } from "./artifacts.js";
import { isDocument } from "./documents/formats.js";
import { viewers, type Section } from "./documents/index.js";
import { renderMarkdown } from "./markdown.js";

type File = Pick<ArtifactRecord, "fileType" | "sha256">;

// An agent asks for one part of a book after another, and parsing it is slow.
const recent = new Map<string, Promise<Section[]>>();

/** The text of a file by chapter, page or heading, in reading order. */
export function readSections(
  { fileType, sha256 }: File,
  contents: () => Promise<Buffer>,
): Promise<Section[]> {
  const key = fileType + sha256;
  const known = recent.get(key);
  if (known) return known;
  const sections = contents().then((bytes) =>
    isDocument(fileType)
      ? viewers[fileType].sections(bytes)
      : fileType === "markdown"
        ? byHeading(renderMarkdown(bytes.toString("utf8")))
        : fileType === "html"
          ? byHeading(bytes.toString("utf8"))
          : [],
  );
  recent.set(key, sections);
  sections.catch(() => recent.delete(key));
  for (const old of [...recent.keys()].slice(0, -2)) recent.delete(old);
  return sections;
}

function byHeading(html: string): Section[] {
  // First, because a script may hold what looks like a heading.
  return shownHtml(html)
    .split(/(?=<h[1-6][\s>])/i)
    .map((part) => {
      const heading = /^<h([1-6])[^>]*>([\s\S]*?)<\/h\1/i.exec(part);
      return {
        title: title(plainText(heading?.[2] ?? "")),
        depth: Number(heading?.[1] ?? 1),
        text: plainText(part),
      };
    })
    .filter(({ text }) => text);
}

export const title = (value: string) =>
  value.replace(/\s+/g, " ").trim().slice(0, 100);

/** How much text one answer carries: Claude Code takes 50,000 characters. */
const PART = 36_000;

export interface Piece extends Section {
  /** The section began in an earlier piece. */
  continued?: true;
}

/** The same text in pieces an agent can take, cut between sentences. */
export function inParts(sections: Section[], limit = PART): Piece[][] {
  const parts: Piece[][] = [[]];
  let left = limit;
  for (const { title, depth, text } of sections) {
    let rest = text.trim();
    let continued = false;
    while (rest) {
      const last = parts[parts.length - 1];
      // Starting a section on the last few lines of a part helps nobody.
      if (last.length && left < Math.min(rest.length, limit / 10)) {
        parts.push([]);
        left = limit;
        continue;
      }
      const cut = rest.length <= left ? rest.length : cutAt(rest, left);
      parts[parts.length - 1].push({
        title,
        text: rest.slice(0, cut),
        ...(depth && { depth }),
        ...(continued && { continued: true as const }),
      });
      left -= cut + title.length;
      rest = rest.slice(cut).trimStart();
      continued = true;
      if (rest) {
        parts.push([]);
        left = limit;
      }
    }
  }
  return parts[0].length ? parts : [];
}

/**
 * Which sections start in which part, so that an agent can read only some. It
 * shares an answer with the first part, so a long list loses its lowest levels,
 * and at worst names only the first and last section of each part.
 */
export function contentsOf(parts: Piece[][], limit = 9_000) {
  const starts = parts.map((pieces) =>
    pieces.filter(({ title, continued }) => title && !continued),
  );
  const listed = (name: (sections: Piece[]) => string[]) =>
    starts
      .map((sections, index) => ({ part: index + 1, starts: name(sections) }))
      .filter((entry) => entry.starts.length);
  const depths = new Set(starts.flat().map(({ depth = 1 }) => depth));
  for (const deepest of [...depths].sort((a, b) => b - a)) {
    const contents = listed((sections) =>
      sections
        .filter(({ depth = 1 }) => depth <= deepest)
        .map(({ title }) => title),
    );
    if (JSON.stringify(contents).length <= limit) return contents;
  }
  const room = Math.max(8, Math.floor(limit / parts.length / 2) - 20);
  return listed((sections) =>
    sections.length
      ? [
          [...new Set([sections[0], sections[sections.length - 1]])]
            .map(({ title }) => title.slice(0, room))
            .join(" … "),
        ]
      : [],
  );
}

function cutAt(text: string, limit: number) {
  const window = text.slice(0, limit);
  for (const end of ["\n", ". ", " "]) {
    const at = window.lastIndexOf(end);
    if (at > limit / 2) return at + 1;
  }
  return limit;
}

export interface Passage extends Quote {
  /** The chapter, page or heading it stands under. */
  label: string;
}
export type Unplaced = "missing" | "ambiguous" | "split";

/** Looks quotes up in the text and says which section each one is in. */
export function passageFinder(sections: Section[]) {
  const starts: number[] = [];
  let text = "";
  for (const section of sections) {
    starts.push(text.length);
    text += section.text + "\n";
  }
  const find = quoteFinder(text);
  const sectionAt = (position: number) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (starts[middle] <= position) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  return (target: Partial<Quote> & { quote: string }): Passage | Unplaced => {
    const found = find(target);
    if (typeof found === "string") return found;
    const section = sectionAt(found.start);
    // Only one page of a PDF is searched at a time, so it could not be shown.
    if (sectionAt(found.end - 1) !== section) return "split";
    return { ...found.place, label: title(sections[section].title) };
  };
}
