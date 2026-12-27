import { readDocx, readEpub } from "./books.js";
import { type DocumentType } from "./formats.js";
import { pdf } from "./pdf.js";

/**
 * What a format has to provide. Sharing, comments, search and agent access are
 * built on these three, so a new format gets all of them.
 */
export interface Viewer {
  /** Is this really a file of this format? Decides whether an upload is accepted. */
  validate: (bytes: Buffer) => Promise<boolean>;
  /** The page shown in the sandboxed frame. */
  preview: (bytes: Buffer) => Promise<string>;
  /** The text a reader can select in that page, in reading order. */
  text: (bytes: Buffer) => Promise<string>;
  /** Only trusted viewer code may run on single-origin installations. */
  scripted?: boolean;
}
export const viewers: Record<DocumentType, Viewer> = {
  pdf,
  epub: readEpub,
  docx: readDocx,
};
