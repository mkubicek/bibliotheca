import { type DocumentType } from "./formats.js";
import { pdf } from "./pdf.js";

/**
 * What a format has to provide. Sharing, comments, search and agent access are
 * built on these three, so a new format gets all of them.
 */
export interface Viewer {
  /** Is this really a file of this format? Decides whether an upload is accepted. */
  validate: (bytes: Buffer) => Promise<boolean>;
  /**
   * The page shown in the sandboxed frame. The frames around it are white, so
   * it has to paint its own background whenever its text is not dark.
   */
  preview: (bytes: Buffer, theme?: unknown) => Promise<string>;
  /** The text a reader can select in that page, in reading order. */
  text: (bytes: Buffer) => Promise<string>;
  /** Only trusted viewer code may run on single-origin installations. */
  scripted?: boolean;
}
/** A viewer's parsing libraries load with its first file, not with the server. */
function onFirstUse(load: () => Promise<Viewer>): Viewer {
  return {
    validate: async (bytes) => (await load()).validate(bytes),
    preview: async (bytes, theme) => (await load()).preview(bytes, theme),
    text: async (bytes) => (await load()).text(bytes),
  };
}
export const viewers: Record<DocumentType, Viewer> = {
  pdf,
  epub: onFirstUse(async () => (await import("./books.js")).readEpub),
  docx: onFirstUse(async () => (await import("./books.js")).readDocx),
};
