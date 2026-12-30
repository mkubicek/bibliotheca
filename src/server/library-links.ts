import type { ArtifactRecord } from "./artifacts.js";
import type { AppConfig } from "./config.js";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Where in an artifact a link leads: a passage by its words, or a PDF page. */
export type Place = { quote: string } | { page: number };

/** The private link that opens an artifact in the library at a place. */
export function placeUrl(config: AppConfig, id: string, place: Place): string {
  const url = new URL("/", config.adminOrigin);
  url.searchParams.set("view", id);
  for (const [name, value] of Object.entries(place))
    url.searchParams.set(name, String(value));
  return url.href;
}

/**
 * The library whose links work in a document, or undefined where they cannot:
 * following one takes the script that only a separate content origin runs.
 */
export function linkedLibrary(config: AppConfig): string | undefined {
  return config.contentOrigin.origin === config.adminOrigin.origin
    ? undefined
    : config.adminOrigin.origin;
}

/**
 * A file as a guest gets it. The address of a link into the library names another
 * document and quotes it, so it is cut, wherever in the file it stands. Blanks
 * take its place, because a PDF names its parts by where their bytes are. Word
 * and EPUB files stay as they are: their checksums would no longer fit, and
 * their previews show no links.
 */
export function withoutLibraryLinks(
  contents: Buffer,
  fileType: ArtifactRecord["fileType"],
  config: AppConfig,
): Buffer {
  const library = config.adminOrigin.origin + "/?";
  if (/docx|epub/.test(fileType) || !contents.includes(library))
    return contents;
  // Every byte is one character here, so nothing else changes in any encoding.
  const [start, ...rest] = contents.toString("latin1").split(library);
  const cut = rest.map((text) =>
    text.replace(/^[^\s"'<>)]*/, (goal) =>
      "#".padEnd(library.length + goal.length),
    ),
  );
  return Buffer.from(start + cut.join(""), "latin1");
}

/** Whether a link opens an artifact in this library, and nothing else. */
export function opensArtifact(href: string, library: string): boolean {
  if (!URL.canParse(href)) return false;
  const url = new URL(href);
  return (
    url.origin === library &&
    url.pathname === "/" &&
    uuid.test(url.searchParams.get("view") ?? "")
  );
}
