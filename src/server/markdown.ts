import { marked } from "marked";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** The media query for dark colours: the chosen theme, or the system's. */
export function darkMedia(theme?: unknown): string {
  return theme === "dark"
    ? "screen"
    : theme === "light"
      ? "not all"
      : "screen and (prefers-color-scheme:dark)";
}

export function renderMarkdown(value: string, theme?: unknown): string {
  let rendered = marked.parse(escapeHtml(value), { async: false }) as string;
  rendered = rendered
    .replace(/<a\s+href="[^"]*"[^>]*>/gi, "<span>")
    .replace(/<\/a>/gi, "</span>")
    .replace(
      /<img\s+([^>]*?)src="(?!data:image\/(?:png|jpeg|gif|webp);base64,)[^"]*"([^>]*)>/gi,
      "",
    );
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><style>body{font:16px/1.65 ui-sans-serif,system-ui,sans-serif;max-width:860px;margin:0 auto;padding:32px;color:#171717;background:#fff}pre,code{font-family:ui-monospace,monospace}pre{overflow:auto;padding:14px;background:#f0f0f0;border-radius:8px}blockquote{border-left:3px solid #a3a3a3;margin-left:0;padding-left:16px;color:#525252}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #d4d4d4;padding:6px 10px}@media ${darkMedia(theme)}{body{color-scheme:dark;background:#191a1e;color:#eee}pre{background:#303136}blockquote{color:#ccc}}@media print{body{padding:0;font:11pt/1.35 system-ui}h1,h2,p{margin:0 0 9pt}h1{font-size:20pt}h2{font-size:14pt}img{max-height:80mm}}@page{margin:14mm}</style></head><body>${rendered}</body></html>`;
}
