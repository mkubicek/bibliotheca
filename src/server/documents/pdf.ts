import { isSea, getAsset } from "node:sea";
import { readFile } from "node:fs/promises";
import { darkMedia } from "../markdown.js";

// The document moves under a fixed bar; contents sit beside it, or over it on a
// narrow screen.
const style = `
 html{overflow-anchor:none}body{margin:0;background:#eee;font:15px/1.4 system-ui,sans-serif;color:#171717}
 nav{position:fixed;z-index:3;top:0;left:0;right:0;height:52px;display:flex;justify-content:center;align-items:center;gap:14px;background:#fff;border-bottom:1px solid #ddd;white-space:nowrap}
 nav span{display:flex;align-items:center;gap:4px}nav button{min-width:34px;height:34px;padding:0 10px;border:1px solid #ccc;border-radius:6px;background:#fff;color:inherit;font:inherit;cursor:pointer}nav button:disabled{opacity:.4;cursor:default}nav [aria-expanded=true]{background:#e5e5e5}
 input{width:3.2em;height:32px;box-sizing:border-box;border:1px solid #ccc;border-radius:6px;text-align:center;font:inherit;font-size:16px}
 @media(pointer:coarse){nav button{min-width:44px;height:44px}input{height:44px}}@media(max-width:460px){nav{gap:4px}nav button{min-width:30px;padding:0 6px}#fit{display:none}}
 p{margin:0;padding:76px 1em;text-align:center}.opening{animation:late 0s 1s backwards}@keyframes late{from{visibility:hidden}}
 main{padding:64px 0 12px;min-width:min-content}main[hidden]{display:none}
 #contents{position:fixed;z-index:2;top:53px;bottom:0;left:0;width:min(270px,85vw);box-sizing:border-box;overflow:auto;overscroll-behavior:contain;padding:8px;background:#f7f7f7;border-right:1px solid #ddd}
 #contents[hidden]{display:none}#contents ul{margin:0;padding:0;list-style:none}#contents ul ul{padding-left:14px}
 #contents button{display:block;width:100%;padding:6px 8px;border:0;border-radius:5px;background:none;color:inherit;font:inherit;font-size:.85rem;text-align:left;cursor:pointer}#contents button:hover{background:#e5e5e5}#contents button[aria-current]{background:#3b82f630;box-shadow:inset 3px 0 0 #3b82f6}
 @media(min-width:700px){.with-contents main{margin-left:270px}}@media(max-width:699px){#contents{box-shadow:12px 0 30px #0003}}
 .sheet{position:relative;margin:0 auto 12px;background:#fff;--scale-round-x:1px;--scale-round-y:1px}canvas{display:block;width:100%;height:100%}
 .textLayer{position:absolute;inset:0;overflow:clip;line-height:1;text-align:initial;transform-origin:0 0;forced-color-adjust:none;z-index:1;--min-font-size:1;--text-scale-factor:calc(var(--total-scale-factor) * var(--min-font-size));--min-font-size-inv:calc(1 / var(--min-font-size))}.textLayer span,.textLayer br{color:transparent;position:absolute;white-space:pre;cursor:text;transform-origin:0 0}.textLayer>:not(.markedContent),.textLayer .markedContent span:not(.markedContent){--font-height:0;font-size:calc(var(--text-scale-factor) * var(--font-height));--scale-x:1;--rotate:0deg;transform:rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv))}.textLayer .markedContent{display:contents}.textLayer ::selection{background:rgba(0,0,255,.25)}
 /* The canvas shows the glyphs, so a highlight here must not cover them. */
 .textLayer mark[data-artifact-annotation]{position:static;transform:none;font-size:inherit;background:rgba(250,204,21,.4);color:transparent;padding:0;box-shadow:none}
`;

// The bars and lists follow the theme; the pages stay paper.
const dark = `
 html{color-scheme:dark}body{background:#121316;color:#eee}
 nav,#contents{background:#222328;border-color:#3a3b41}
 nav button,input{background:#2c2d33;border-color:#4a4b52;color:#eee}nav [aria-expanded=true]{background:#45464e}
 #contents button:hover{background:#34353c}#contents button[aria-current]{background:#3b82f640}
`;

// An encrypted or damaged PDF still uploads and downloads; it just has no text.
async function pages(bytes: Buffer) {
  try {
    // Loaded on first use: pdf.js is large and most requests never need it.
    const { pdfPages } = await import("./pdf-text.js");
    return await pdfPages(bytes);
  } catch {
    return [];
  }
}

export const pdf = {
  scripted: true,
  text: async (bytes: Buffer) => (await pages(bytes)).join("\n"),
  sections: async (bytes: Buffer) =>
    (await pages(bytes)).map((text, index) => ({
      title: "Page " + (index + 1),
      text,
    })),
  async validate(bytes: Buffer) {
    return (
      bytes.subarray(0, 5).toString("ascii") === "%PDF-" &&
      bytes.subarray(-1024).includes("%%EOF")
    );
  },
  async preview(bytes: Buffer, theme?: unknown) {
    const script = isSea()
      ? Buffer.from(getAsset("pdf-reader.js"))
      : await readFile("dist/client/pdf-reader.js");
    // The document is inert base64. No document strings are interpolated into code.
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${style}@media ${darkMedia(theme)}{${dark}}</style><script type="application/octet-stream" id="data">${bytes.toString("base64")}</script><script type="module">${script.toString().replace(/<\/script/gi, "<\\/script")}</script></head><body><nav id="bar"><button id="toggle" type="button" hidden aria-expanded="false" aria-controls="contents">Contents</button><span><button id="prev" type="button" aria-label="Previous" disabled>‹</button><input id="number" aria-label="Page" inputmode="numeric" autocomplete="off" disabled><output></output><button id="next" type="button" aria-label="Next" disabled>›</button></span><span><button id="out" type="button" aria-label="Zoom out" disabled>−</button><button id="fit" type="button" aria-label="Fit width" disabled>Fit</button><button id="in" type="button" aria-label="Zoom in" disabled>+</button></span></nav><aside id="contents" aria-label="Contents" hidden></aside><p class="opening">Opening PDF…</p><main data-annotation-root data-annotation-paged></main></body></html>`;
  },
};
