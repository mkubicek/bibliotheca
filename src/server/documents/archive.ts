import { fromBufferPromise, type Entry } from "yauzl";
import { SaxesParser, type SaxesTagPlain } from "saxes";

// Never extract to disk. Bound the total XML consumed, including repeated references.
export async function archive(bytes: Buffer) {
  const zip = await fromBufferPromise(bytes, {
    autoClose: false,
    strictFileNames: true,
  });
  const entries = new Map<string, Entry>();
  try {
    if (zip.entryCount > 10000) throw Error("Too many files");
    for await (const entry of zip.eachEntry()) {
      if (entries.has(entry.fileName) || entry.isEncrypted())
        throw Error("Invalid archive");
      entries.set(entry.fileName, entry);
    }
    let remaining = 16 * 1024 * 1024;
    return {
      close: () => zip.close(),
      async read(name: string) {
        const entry = entries.get(name);
        if (!entry || entry.uncompressedSize > remaining)
          throw Error("Missing or oversized entry");
        const stream = await zip.openReadStreamPromise(entry);
        const chunks: Buffer[] = [];
        for await (const chunk of stream) {
          remaining -= chunk.length;
          if (remaining < 0) throw Error("Archive too large");
          chunks.push(chunk);
        }
        return new TextDecoder("utf-8", { fatal: true }).decode(
          Buffer.concat(chunks),
        );
      },
    };
  } catch (error) {
    zip.close();
    throw error;
  }
}

export function parse(
  xml: string,
  open: (tag: SaxesTagPlain) => void,
  text?: (value: string) => void,
  close?: (tag: SaxesTagPlain) => void,
) {
  const parser = new SaxesParser({ xmlns: false });
  let count = 0,
    depth = 0;
  parser.on("opentag", (tag) => {
    if (++count > 250000 || ++depth > 128) throw Error("XML too complex");
    open(tag);
  });
  parser.on("closetag", (tag) => {
    depth--;
    close?.(tag);
  });
  if (text) {
    parser.on("text", text);
    parser.on("cdata", text);
  }
  parser.write(xml).close();
}

export function escapeText(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** The text of markup this folder generated: tags removed, escapes undone. */
export function unescapeText(html: string) {
  return html
    .replace(/<[^>]*>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}
