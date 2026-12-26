import { readDocx, readEpub } from "./books.js";
import { type DocumentType } from "./formats.js";
import { pdf } from "./pdf.js";

interface Viewer {
  validate: (bytes: Buffer) => Promise<boolean>;
  preview: (bytes: Buffer) => Promise<string>;
  // Only trusted viewer code may run on single-origin installations.
  scripted?: boolean;
}
function book(preview: Viewer["preview"]): Viewer {
  return {
    preview,
    async validate(bytes) {
      try {
        await preview(bytes);
        return true;
      } catch {
        return false;
      }
    },
  };
}
export const viewers: Record<DocumentType, Viewer> = {
  pdf,
  epub: book(readEpub),
  docx: book(readDocx),
};
