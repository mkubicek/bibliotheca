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
    // Pictures have an allowance of their own, so they cannot use up the text's.
    const left = { text: 16 * 1024 * 1024, pictures: 24 * 1024 * 1024 };
    async function take(name: string, kind: keyof typeof left) {
      const entry = entries.get(name);
      if (!entry || entry.uncompressedSize > left[kind])
        throw Error("Missing or oversized entry");
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        left[kind] -= chunk.length;
        if (left[kind] < 0) throw Error("Archive too large");
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    }
    return {
      close: () => zip.close(),
      async read(name: string) {
        return new TextDecoder("utf-8", { fatal: true }).decode(
          await take(name, "text"),
        );
      },
      picture: (name: string) => take(name, "pictures"),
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
