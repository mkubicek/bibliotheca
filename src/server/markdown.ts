import { Marked } from "marked";
import { opensArtifact } from "./library-links.js";

const embedded = /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]*$/i;

// HTML in the source is never interpreted: without a token of its own it is
// text like any other, which Marked escapes. Only links into the given library
// remain links, and only pictures the file itself contains are shown.
const reader = (library?: string) =>
  new Marked({
    async: false,
    tokenizer: { html: () => undefined, tag: () => undefined },
    renderer: {
      link({ href, tokens }) {
        const text = this.parser.parseInline(tokens);
        return library && opensArtifact(href, library)
          ? `<a href="${new URL(href).href.replaceAll("&", "&amp;")}">${text}</a>`
          : `<span>${text}</span>`;
      },
      image: ({ href }) => (embedded.test(href) ? false : ""),
    },
  });

/** The media query for dark colours: the chosen theme, or the system's. */
export function darkMedia(theme?: unknown): string {
  return theme === "dark"
    ? "screen"
    : theme === "light"
      ? "not all"
      : "screen and (prefers-color-scheme:dark)";
}

export function renderMarkdown(
  value: string,
  theme?: unknown,
  library?: string,
): string {
  const rendered = reader(library).parse(value) as string;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><style>body{font:16px/1.65 ui-sans-serif,system-ui,sans-serif;max-width:860px;margin:0 auto;padding:32px;color:#171717;background:#fff}pre,code{font-family:ui-monospace,monospace}pre{overflow:auto;padding:14px;background:#f0f0f0;border-radius:8px}blockquote{border-left:3px solid #a3a3a3;margin-left:0;padding-left:16px;color:#525252}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #d4d4d4;padding:6px 10px}@media ${darkMedia(theme)}{body{color-scheme:dark;background:#191a1e;color:#eee}pre{background:#303136}blockquote{color:#ccc}}@media print{body{padding:0;font:11pt/1.35 system-ui}h1,h2,p{margin:0 0 9pt}h1{font-size:20pt}h2{font-size:14pt}img{max-height:80mm}}@page{margin:14mm}</style></head><body>${rendered}</body></html>`;
}
