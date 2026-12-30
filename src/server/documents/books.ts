import { posix } from "node:path";
import type { Viewer } from "./index.js";
import { archive, escapeText, parse, unescapeText } from "./archive.js";
import { darkMedia } from "../markdown.js";
type Book = Awaited<ReturnType<typeof archive>>;

async function docx(book: Book) {
  const xml = await book.read("word/document.xml");
  let reading = false,
    body = false,
    html = "";
  parse(
    xml,
    ({ name }) => {
      if (name === "w:body") body = true;
      if (name === "w:p") html += "<p>";
      if (name === "w:t") reading = true;
      if (name === "w:tab") html += " ";
      if (name === "w:br") html += "<br>";
    },
    (value) => {
      if (reading) html += escapeText(value);
    },
    ({ name }) => {
      if (name === "w:t") reading = false;
      if (name === "w:p") html += "</p>\n";
    },
  );
  if (!body) throw Error("Missing document body");
  return html;
}

function chapter(xml: string) {
  let html = "",
    skip = 0,
    body = false;
  const allowed = new Set([
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "p",
    "em",
    "strong",
    "b",
    "i",
    "ul",
    "ol",
    "li",
    "blockquote",
    "pre",
    "br",
    "div",
    "table",
    "tr",
    "td",
    "th",
  ]);
  parse(
    xml,
    ({ name }) => {
      if (name === "body") body = true;
      if (["script", "style", "svg", "object", "iframe"].includes(name)) skip++;
      if (body && !skip && allowed.has(name)) html += "<" + name + ">";
    },
    (value) => {
      if (body && !skip) html += escapeText(value);
    },
    ({ name }) => {
      if (name === "body") body = false;
      if (["script", "style", "svg", "object", "iframe"].includes(name)) skip--;
      if (body && !skip && name !== "br" && allowed.has(name))
        html += "</" + name + ">";
    },
  );
  return html;
}

async function epub(book: Book) {
  if ((await book.read("mimetype")).trim() !== "application/epub+zip")
    throw Error("Not an EPUB");
  let opf = "";
  parse(await book.read("META-INF/container.xml"), ({ name, attributes }) => {
    if (!opf && name === "rootfile") opf = attributes["full-path"];
  });
  const files = new Map<string, string>(),
    order: string[] = [];
  parse(await book.read(opf), ({ name, attributes: a }) => {
    if (name === "item" && a["media-type"] === "application/xhtml+xml")
      files.set(a.id, a.href);
    if (name === "itemref" && a.linear !== "no") order.push(a.idref);
  });
  if (!order.length || order.length > 1000) throw Error("Invalid spine");
  const parts: string[] = [];
  for (const id of order) {
    const href = files.get(id);
    if (!href) throw Error("Unsupported chapter");
    const path = posix.join(
      posix.dirname(opf),
      decodeURIComponent(href.split("#")[0]),
    );
    const content = chapter(await book.read(path));
    // A picture-only cover would otherwise open the book on a blank page.
    if (unescapeText(content).trim()) parts.push(content);
  }
  return parts.join("<hr>");
}

function reader(render: (book: Book) => Promise<string>): Viewer {
  async function body(bytes: Buffer) {
    const book = await archive(bytes);
    try {
      const content = await render(book);
      if (!unescapeText(content).trim()) throw Error("No readable text");
      return content;
    } finally {
      book.close();
    }
  }
  return {
    async validate(bytes) {
      try {
        await body(bytes);
        return true;
      } catch {
        return false;
      }
    },
    async preview(bytes, theme) {
      return (
        '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>html{color-scheme:light;background:#fff;color:#171717}@media ' +
        darkMedia(theme) +
        "{html{color-scheme:dark;background:#191a1e;color:#eee}}body{max-width:68ch;margin:auto;padding:5vw;font:1.15rem/1.65 Georgia,serif;overflow-wrap:anywhere}hr{margin:3em 0}pre{white-space:pre-wrap}</style></head><body>" +
        (await body(bytes)) +
        "</body></html>"
      );
    },
    async text(bytes) {
      return unescapeText(await body(bytes));
    },
  };
}
export const readDocx = reader(docx);
export const readEpub = reader(epub);
