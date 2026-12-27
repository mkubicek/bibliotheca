// pdf.js expects a browser. Reading text needs none of its drawing classes, so
// empty stand-ins keep it from looking for a native canvas package.
const globals = globalThis as Record<string, unknown>;
globals.DOMMatrix ??= class {};
globals.Path2D ??= class {};

const PAGE_LIMIT = 2000;

/** The build bundles this file with pdf.js, which is not installed at run time. */
export async function pdfText(bytes: Uint8Array): Promise<string> {
  // @ts-expect-error pdf.js ships no types for its worker entry.
  globals.pdfjsWorker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({
    data: new Uint8Array(bytes),
    useWasm: false,
    useWorkerFetch: false,
    verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    const pages: string[] = [];
    for (
      let number = 1;
      number <= Math.min(pdf.numPages, PAGE_LIMIT);
      number++
    ) {
      const page = await pdf.getPage(number);
      const { items } = await page.getTextContent();
      pages.push(
        items
          .map((item) =>
            "str" in item ? item.str + (item.hasEOL ? "\n" : "") : "",
          )
          .join(""),
      );
      page.cleanup();
    }
    return pages.join("\n");
  } finally {
    await task.destroy();
  }
}
