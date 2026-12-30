import { posix } from "node:path";
import type { Section, Viewer } from "./index.js";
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

interface Picture {
  src: string;
  alt: string;
}
/** A place in the book that its table of contents names. */
interface Entry {
  title: string;
  depth: number;
  path: string;
  fragment: string;
}
/** How much of the book is wanted: its text, also its contents, or a page. */
type Extent = "text" | "contents" | "page";
interface Rendered {
  content: string;
  contents?: { title: string; depth: number; anchor: string }[];
}

/** The file and fragment a link in `from` points at. */
function resolve(from: string, href: string) {
  const [file, fragment = ""] = href.split("#");
  return {
    path: file
      ? posix.join(posix.dirname(from), decodeURIComponent(file))
      : from,
    fragment: decodeURIComponent(fragment),
  };
}

const escapeAttribute = (value: string) =>
  escapeText(value).replaceAll('"', "&quot;");

// Browsers typeset these themselves.
const math = [
  "math",
  "semantics",
  "mrow",
  "mi",
  "mn",
  "mo",
  "ms",
  "mtext",
  "mspace",
  "msup",
  "msub",
  "msubsup",
  "munder",
  "mover",
  "munderover",
  "mmultiscripts",
  "mprescripts",
  "mfrac",
  "msqrt",
  "mroot",
  "mtable",
  "mtr",
  "mtd",
  "mstyle",
  "mpadded",
  "mphantom",
];
/** The few settings that change what a formula says, with their safe values. */
const mathSettings: Record<string, RegExp> = {
  display: /^block$/,
  mathvariant: /^normal$/,
  linethickness: /^0$/,
  width: /^-?[\d.]+(em|ex|px|pt)?$/,
};

/**
 * The text of one chapter in the few elements a reader needs. Nothing of the
 * book's own markup is copied: pictures are only noted, between NUL characters
 * that XML cannot contain, and `anchor` names the places contents lead to.
 */
function chapter(
  xml: string,
  anchor: (id: string) => string | undefined,
  pictures: Picture[],
) {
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
    "code",
    "sup",
    "sub",
    "br",
    "div",
    "table",
    "tr",
    "td",
    "th",
    "figure",
    "figcaption",
    "dl",
    "dt",
    "dd",
    ...math,
  ]);
  // An annotation is a formula's source, which would print beside the formula.
  const skipped = [
    "script",
    "style",
    "svg",
    "object",
    "iframe",
    "annotation",
    "annotation-xml",
  ];
  parse(
    xml,
    ({ name, attributes }) => {
      if (name === "body") body = true;
      const target = body && attributes.id && anchor(attributes.id);
      if (target) html += `<span id="${target}"></span>`;
      // Covers are often a picture inside an SVG wrapper.
      const src =
        name === "img"
          ? attributes.src
          : name === "image"
            ? (attributes["xlink:href"] ?? attributes.href)
            : undefined;
      if (body && src)
        html += `\0${pictures.push({ src, alt: attributes.alt ?? "" }) - 1}\0`;
      if (skipped.includes(name)) skip++;
      if (!body || skip || !allowed.has(name)) return;
      const settings = math.includes(name)
        ? Object.entries(mathSettings)
            .filter(([key, value]) => value.test(attributes[key] ?? ""))
            .map(([key]) => ` ${key}="${attributes[key]}"`)
            .join("")
        : "";
      html += "<" + name + settings + ">";
    },
    (value) => {
      if (body && !skip) html += escapeText(value);
    },
    ({ name }) => {
      if (name === "body") body = false;
      if (skipped.includes(name)) skip--;
      if (body && !skip && name !== "br" && allowed.has(name))
        html += "</" + name + ">";
    },
  );
  return html;
}

/** EPUB 3 keeps its contents in a navigation page. */
function navigation(xml: string, path: string) {
  const entries: Entry[] = [];
  let inside = 0,
    depth = 0,
    link: { href: string; title: string } | undefined;
  parse(
    xml,
    ({ name, attributes }) => {
      if (
        inside ||
        (name === "nav" &&
          attributes["epub:type"]?.split(/\s+/).includes("toc"))
      )
        inside++;
      if (!inside) return;
      if (name === "ol") depth++;
      if (name === "a" && attributes.href)
        link = { href: attributes.href, title: "" };
    },
    (value) => {
      if (link) link.title += value;
    },
    ({ name }) => {
      if (!inside) return;
      inside--;
      if (name === "ol") depth--;
      if (name === "a" && link) {
        entries.push({
          title: link.title,
          depth,
          ...resolve(path, link.href),
        });
        link = undefined;
      }
    },
  );
  return entries;
}

/** EPUB 2 keeps them in an NCX file. */
function ncx(xml: string, path: string) {
  const entries: Entry[] = [];
  let depth = 0,
    reading = false,
    title = "";
  parse(
    xml,
    ({ name, attributes }) => {
      if (name === "navPoint") {
        depth++;
        title = "";
      }
      if (name === "text" && depth) reading = true;
      if (name === "content" && depth && attributes.src)
        entries.push({ title, depth, ...resolve(path, attributes.src) });
    },
    (value) => {
      if (reading) title += value;
    },
    ({ name }) => {
      if (name === "navPoint") depth--;
      if (name === "text") reading = false;
    },
  );
  return entries;
}

function kind(bytes: Buffer) {
  const start = bytes.subarray(0, 12).toString("latin1");
  if (start.startsWith("\x89PNG")) return "png";
  if (start.startsWith("\xff\xd8\xff")) return "jpeg";
  if (start.startsWith("GIF8")) return "gif";
  if (start.startsWith("RIFF") && start.endsWith("WEBP")) return "webp";
  // Shown as an image, an SVG runs no script and loads nothing from outside.
  const head = bytes.subarray(0, 4096).toString("utf8").trim();
  if (head.startsWith("<") && /<svg[\s>]/.test(head)) return "svg+xml";
}

/** Puts the noted pictures in as data, leaving out any that cannot be shown. */
async function inline(
  book: Book,
  content: string,
  path: string,
  pictures: Picture[],
) {
  const pieces = content.split("\0");
  for (let index = 1; index < pieces.length; index += 2) {
    const { src, alt } = pictures[Number(pieces[index])];
    try {
      // A remote or data address names no file in the archive, so it drops out.
      const bytes = await book.picture(resolve(path, src).path);
      const type = kind(bytes);
      pieces[index] = type
        ? `<img alt="${escapeAttribute(alt)}" src="data:image/${type};base64,${bytes.toString("base64")}">`
        : "";
    } catch {
      pieces[index] = "";
    }
  }
  return pieces.join("");
}

async function epub(book: Book, extent: Extent): Promise<Rendered> {
  if ((await book.read("mimetype")).trim() !== "application/epub+zip")
    throw Error("Not an EPUB");
  let opf = "";
  parse(await book.read("META-INF/container.xml"), ({ name, attributes }) => {
    if (!opf && name === "rootfile") opf = attributes["full-path"];
  });
  const files = new Map<string, string>(),
    order: string[] = [];
  let nav = "",
    toc = "";
  parse(await book.read(opf), ({ name, attributes: a }) => {
    if (name === "item" && a["media-type"] === "application/xhtml+xml") {
      files.set(a.id, a.href);
      if (a.properties?.split(/\s+/).includes("nav")) nav = a.href;
    }
    if (name === "item" && a["media-type"] === "application/x-dtbncx+xml")
      toc = a.href;
    if (name === "itemref" && a.linear !== "no") order.push(a.idref);
  });
  if (!order.length || order.length > 1000) throw Error("Invalid spine");

  // A book with broken contents still reads; its chapters are listed instead.
  let entries: Entry[] = [];
  for (const [href, read] of [
    [nav, navigation],
    [toc, ncx],
  ] as const) {
    if (extent === "text" || !href || entries.length) continue;
    try {
      const { path } = resolve(opf, href);
      entries = read(await book.read(path), path).slice(0, 2000);
    } catch {
      entries = [];
    }
  }
  const anchors = new Map<string, string>();
  for (const { path, fragment } of entries)
    if (fragment) anchors.set(path + "#" + fragment, "a" + (anchors.size + 1));

  const parts: string[] = [],
    headings: string[] = [],
    partOf = new Map<string, number>(),
    placed = new Set<string>();
  for (const id of order) {
    const href = files.get(id);
    if (!href) throw Error("Unsupported chapter");
    const { path } = resolve(opf, href.split("#")[0]);
    const pictures: Picture[] = [];
    let content = chapter(
      await book.read(path),
      (fragment) => {
        const anchor = anchors.get(path + "#" + fragment);
        if (anchor) placed.add(anchor);
        return anchor;
      },
      pictures,
    );
    content =
      extent === "page"
        ? await inline(book, content, path, pictures)
        : content.replace(/\0\d+\0/g, "");
    partOf.set(path, parts.length);
    // A part with nothing to show would open the book on a blank page.
    if (!unescapeText(content).trim() && !content.includes("<img ")) continue;
    headings.push(
      unescapeText(/<h[1-3]>([\s\S]*?)<\/h[1-3]>/.exec(content)?.[1] ?? ""),
    );
    parts.push(content);
  }

  const listed = entries.length
    ? entries.flatMap(({ title, depth, path, fragment }) => {
        const part = partOf.get(path);
        if (part === undefined || part >= parts.length) return [];
        const anchor = anchors.get(path + "#" + fragment);
        return {
          title,
          depth,
          anchor: anchor && placed.has(anchor) ? anchor : "s" + (part + 1),
        };
      })
    : headings.map((title, part) => ({
        title: title || "Section " + (part + 1),
        depth: 1,
        anchor: "s" + (part + 1),
      }));
  return {
    content: parts
      .map((part, index) => `<section id="s${index + 1}">${part}</section>`)
      .join("<hr>"),
    contents: listed,
  };
}

// The book is a column; its contents stand beside it, or open over it on a
// narrow screen. Opening them is a link to them, so no code has to run.
const style =
  "body{margin:0;font:1.15rem/1.65 Georgia,serif;overflow-wrap:anywhere}main{max-width:68ch;margin:auto;padding:5vw}hr{margin:3em 0}pre{white-space:pre-wrap;font-size:.85em;background:#8881;padding:.8em}code{font-size:.9em}" +
  "math[display=block]{overflow-x:auto;overflow-y:hidden;padding:.2em 0}p:has(>math){overflow-x:auto;overflow-y:hidden}" +
  "img{max-width:100%;height:auto;vertical-align:middle}figure{margin:1.5em 0;text-align:center}figcaption{font-size:.85em;opacity:.8}table{display:block;max-width:100%;overflow-x:auto;border-collapse:collapse}td,th{border:1px solid #8886;padding:.3em .6em;vertical-align:top;overflow-wrap:break-word}section,section span[id]{scroll-margin-top:12px}" +
  "#contents{position:fixed;z-index:2;top:0;bottom:0;left:0;box-sizing:border-box;width:min(280px,85vw);overflow:auto;overscroll-behavior:contain;padding:12px 8px;border-right:1px solid #8884;background:#f7f7f7;font:.85rem/1.4 system-ui,sans-serif}" +
  "#contents ol{margin:0;padding:0;list-style:none}#contents a{display:block;padding:6px 8px;border-radius:5px;color:inherit;text-decoration:none}#contents a:hover{background:#8882}#contents a[aria-current]{background:#3b82f630;box-shadow:inset 3px 0 0 #3b82f6}.d2 a{margin-left:14px}.d3 a{margin-left:28px}.d4 a{margin-left:42px}" +
  ".open{position:fixed;z-index:1;right:12px;bottom:12px;padding:11px 16px;border-radius:22px;background:#17191d;color:#fff;border:1px solid #fff6;font:600 .85rem/1 system-ui,sans-serif;text-decoration:none;box-shadow:0 4px 14px #0004}" +
  "@media(min-width:760px){.with-contents{padding-left:280px}.open,#contents .close{display:none}}" +
  "@media(max-width:759px){#contents{display:none;box-shadow:12px 0 30px #0004}#contents:target{display:block}#contents:target~.open{display:none}.with-contents main{padding-bottom:80px}}";

// Marks the entry for the place being read and keeps it in sight in the list.
// Without scripts, as on a single-origin installation, the contents still jump.
const follow = `<script>(() => {
  const nav = document.getElementById("contents");
  const entries = [...nav.querySelectorAll("ol a")]
    .map((link) => ({ link, place: document.getElementById(link.hash.slice(1)) }))
    .filter((entry) => entry.place);
  let shown, chosen, at, waiting = 0;
  function reveal() {
    if (!shown || !nav.offsetHeight) return;
    const item = shown.link.getBoundingClientRect();
    const box = nav.getBoundingClientRect();
    if (item.top < box.top || item.bottom > box.bottom)
      nav.scrollTop += item.top - box.top - box.height / 3;
  }
  function read() {
    // At the very end the last places cannot reach the top any more.
    const end = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
    const line = end && scrollY > 0 ? innerHeight : innerHeight / 4;
    let found, top = -Infinity;
    for (const entry of entries) {
      const y = entry.place.getBoundingClientRect().top;
      if (y < line && y >= top) [found, top] = [entry, y];
    }
    // Before the first place, as on a cover, the first entry is what comes next.
    return found || entries[0];
  }
  function mark() {
    waiting = 0;
    // The entry just pressed keeps the mark while the view stays where it led.
    if (chosen && Math.abs(scrollY - at) >= 2) chosen = undefined;
    const current = chosen || read();
    if (current === shown) return;
    shown?.link.removeAttribute("aria-current");
    current?.link.setAttribute("aria-current", "location");
    shown = current;
    reveal();
  }
  const later = () => (waiting ||= requestAnimationFrame(mark));
  nav.addEventListener("click", (event) => {
    const entry = entries.find((e) => e.link === event.target.closest("a"));
    if (!entry) return;
    // Runs before the scroll event's frame, once the jump has happened.
    requestAnimationFrame(() => {
      [chosen, at] = [entry, scrollY];
      mark();
    });
  });
  addEventListener("scroll", later);
  addEventListener("resize", later);
  addEventListener("load", later);
  // Opening the contents on a narrow screen shows the list for the first time.
  addEventListener("hashchange", reveal);
  mark();
})()</script>`;

// Remembers the paragraph at the top of the window. Its number and first words
// lead back to it on any screen, and in a new revision.
const places = `<script>(() => {
  const kinds = "p,div,h1,h2,h3,h4,h5,h6,li,pre,blockquote,figcaption,td,th,dt,dd";
  const blocks = [...document.querySelector("main").querySelectorAll(kinds)]
    .filter((block) => !block.querySelector(kinds));
  const words = (block) => block.textContent.replace(/\\s+/g, "").slice(0, 80);
  // A paragraph's space begins where the last one ended, so that a picture
  // between the two belongs to it.
  function space(index) {
    const { top, bottom } = blocks[index].getBoundingClientRect();
    const before = index ? blocks[index - 1].getBoundingClientRect().bottom : -scrollY;
    const start = Math.min(top, before);
    return { start, height: bottom - start };
  }
  function tell() {
    let low = 0, high = blocks.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (blocks[middle].getBoundingClientRect().bottom > 0) high = middle;
      else low = middle + 1;
    }
    const { start, height } = space(low);
    const part = height ? Math.min(1, Math.max(0, -start / height)) : 0;
    document.dispatchEvent(new CustomEvent("bibliotheca:place", {
      detail: { at: low + 1, part, text: words(blocks[low]) },
    }));
  }
  function find({ at, text }) {
    const from = Math.min(blocks.length, at) - 1;
    for (let away = 0; text && away < blocks.length; away++)
      for (const index of [from - away, from + away])
        if (blocks[index] && words(blocks[index]) === text) return index;
    return from;
  }
  let waiting = 0;
  document.addEventListener("bibliotheca:restore", ({ detail }) => {
    if (!blocks.length) return;
    if (detail) {
      const { start, height } = space(find(detail));
      scrollTo(0, scrollY + start + detail.part * height);
    }
    tell();
    addEventListener("scroll", () => (waiting ||= setTimeout(() => {
      waiting = 0;
      tell();
    }, 200)));
  }, { once: true });
})()</script>`;

function sidebar(contents: NonNullable<Rendered["contents"]>) {
  if (contents.length < 2) return "";
  const items = contents.map(({ title, depth, anchor }) => {
    const name = title.replace(/\s+/g, " ").trim().slice(0, 200) || "Untitled";
    return `<li class="d${Math.min(4, Math.max(1, depth))}"><a href="#${anchor}">${escapeText(name)}</a></li>`;
  });
  // The button follows the list, so it cannot be pressed before the list is there.
  return `<nav id="contents" aria-label="Contents"><a class="close" href="#_">Close</a><ol>${items.join("")}</ol></nav><a class="open" href="#contents">Contents</a>`;
}

/** The text between one place the contents name and the next. */
function divide({ content, contents = [] }: Rendered): Section[] {
  // Where several entries lead to one place, the last is the most specific.
  const starts = new Map([[0, { title: "", depth: 1 }]]);
  // A single entry names the whole book, so the preview does not list it either.
  for (const { title, depth, anchor } of contents.length > 1 ? contents : []) {
    const at = content.lastIndexOf("<", content.indexOf(`id="${anchor}"`));
    const above = at ? starts.get(at)?.depth : undefined;
    starts.set(at, { title, depth: Math.min(depth, above ?? depth) });
  }
  const places = [...starts].sort(([a], [b]) => a - b);
  return places
    .map(([start, { title, depth }], index) => ({
      title: title.replace(/\s+/g, " ").trim(),
      depth,
      text: lines(content.slice(start, places[index + 1]?.[0])),
    }))
    .filter(({ text }) => text);
}
/** Text for an agent to read, with each paragraph on a line of its own. */
const lines = (html: string) =>
  unescapeText(
    html
      .replace(/\s+/g, " ")
      .replace(/<\/t[dh]>/g, " ")
      .replace(
        /<\/(p|h[1-6]|li|div|tr|blockquote|pre|figcaption|dt|dd)>|<br>|<hr>/g,
        "\n",
      ),
  )
    .replace(/ *\n\s*/g, "\n")
    .trim();

function reader(
  render: (book: Book, extent: Extent) => Promise<Rendered>,
): Viewer {
  // Pictures and contents are only for the page shown; neither adds text.
  async function body(bytes: Buffer, extent: Extent = "text") {
    const book = await archive(bytes);
    try {
      const rendered = await render(book, extent);
      if (!unescapeText(rendered.content).trim())
        throw Error("No readable text");
      return rendered;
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
      const { content, contents = [] } = await body(bytes, "page");
      const nav = sidebar(contents);
      return (
        '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>html{color-scheme:light;background:#fff;color:#171717}' +
        style +
        // After the light rules, which these override.
        "@media " +
        darkMedia(theme) +
        // Line art is drawn for paper, so pictures keep a white ground.
        "{html{color-scheme:dark;background:#191a1e;color:#eee}#contents{background:#222328}img{background:#fff}}" +
        "</style></head><body" +
        (nav ? ' class="with-contents"' : "") +
        ">" +
        nav +
        "<main data-annotation-root>" +
        content +
        "</main>" +
        (nav ? follow : "") +
        places +
        "</body></html>"
      );
    },
    async text(bytes) {
      return unescapeText((await body(bytes)).content);
    },
    async sections(bytes) {
      return divide(await body(bytes, "contents"));
    },
  };
}
export const readDocx = reader(async (book) => ({ content: await docx(book) }));
export const readEpub = reader(epub);
