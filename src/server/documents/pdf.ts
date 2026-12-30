import { isSea, getAsset } from "node:sea";
import { readFile } from "node:fs/promises";

export const pdf = {
  scripted: true,
  // An encrypted or damaged PDF still uploads and downloads; it just has no text.
  async text(bytes: Buffer) {
    try {
      // Loaded on first use: pdf.js is large and most requests never need it.
      const { pdfText } = await import("./pdf-text.js");
      return await pdfText(bytes);
    } catch {
      return "";
    }
  },
  async validate(bytes: Buffer) {
    return (
      bytes.subarray(0, 5).toString("ascii") === "%PDF-" &&
      bytes.subarray(-1024).includes("%%EOF")
    );
  },
  async preview(bytes: Buffer) {
    const script = isSea()
      ? Buffer.from(getAsset("pdf-reader.js"))
      : await readFile("dist/client/pdf-reader.js");
    // The document is inert base64. No document strings are interpolated into code.
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>
 body{margin:0;background:#eee;font:16px system-ui}nav{display:flex;justify-content:center;align-items:center;gap:1em;position:sticky;top:0;background:white;padding:8px;z-index:2}button{padding:8px 14px}@media(pointer:coarse){button{min-height:44px;min-width:96px}}p{padding:1em;text-align:center}#sheet[hidden]{display:none}#sheet{position:relative;margin:12px auto;width:fit-content;background:white;--scale-round-x:1px;--scale-round-y:1px}canvas{display:block}
 .textLayer{position:absolute;inset:0;overflow:clip;line-height:1;text-align:initial;transform-origin:0 0;forced-color-adjust:none;z-index:1;--min-font-size:1;--text-scale-factor:calc(var(--total-scale-factor) * var(--min-font-size));--min-font-size-inv:calc(1 / var(--min-font-size))}.textLayer span,.textLayer br{color:transparent;position:absolute;white-space:pre;cursor:text;transform-origin:0 0}.textLayer>:not(.markedContent),.textLayer .markedContent span:not(.markedContent){--font-height:0;font-size:calc(var(--text-scale-factor) * var(--font-height));--scale-x:1;--rotate:0deg;transform:rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv))}.textLayer .markedContent{display:contents}.textLayer ::selection{background:rgba(0,0,255,.25)}
 /* The canvas shows the glyphs, so a highlight here must not cover them. */
 .textLayer mark[data-artifact-annotation]{position:static;transform:none;font-size:inherit;background:rgba(250,204,21,.4);color:transparent;padding:0;box-shadow:none}
 </style><script type="application/octet-stream" id="data">${bytes.toString("base64")}</script><script type="module">${script.toString().replace(/<\/script/gi, "<\\/script")}</script></head><body><nav><button disabled id="prev">Previous</button><output></output><button disabled id="next">Next</button></nav><p>Opening PDF…</p><div id="sheet" hidden><canvas></canvas><div class="textLayer" data-annotation-root data-annotation-paged></div></div></body></html>`;
  },
};
