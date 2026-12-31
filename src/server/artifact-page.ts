import { annotationBridge } from "./annotation-bridge.js";
import type { ArtifactRecord } from "./artifacts.js";
import { isDocument } from "./documents/formats.js";
import { viewers } from "./documents/index.js";
import { renderMarkdown } from "./markdown.js";

function injectAnnotationBridge(source: string, library = ""): string {
  const bridge = annotationBridge.replace(
    "<script>",
    `<script data-library="${library}">`,
  );
  const doctype = source.match(/^\s*<!doctype[^>]*>/i);
  if (!doctype) return `${bridge}${source}`;
  const insertionPoint = doctype[0].length;
  return `${source.slice(0, insertionPoint)}${bridge}${source.slice(insertionPoint)}`;
}

/**
 * The page the sandboxed frame shows, or null for a file that is no page. Links
 * into the library given are kept, for the owner is the only one who can use it.
 */
export async function artifactPage(
  { fileType }: Pick<ArtifactRecord, "fileType">,
  contents: Buffer,
  theme?: unknown,
  library?: string,
): Promise<string | null> {
  if (isDocument(fileType))
    return injectAnnotationBridge(
      await viewers[fileType].preview(contents, theme),
    );
  if (fileType === "html")
    return injectAnnotationBridge(contents.toString("utf8"), library);
  if (fileType === "markdown")
    return injectAnnotationBridge(
      renderMarkdown(contents.toString("utf8"), theme, library),
      library,
    );
  return null;
}
