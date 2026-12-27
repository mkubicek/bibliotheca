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
 body{margin:0;background:#eee;font:16px system-ui}nav{display:flex;justify-content:center;align-items:center;gap:1em;position:sticky;top:0;background:white;padding:8px;z-index:2}button{padding:8px 14px}canvas[hidden]{display:none}canvas{display:block;margin:12px auto;max-width:100%;height:auto;background:white}p{padding:1em;text-align:center}
 </style><script type="application/octet-stream" id="data">${bytes.toString("base64")}</script><script type="module">${script.toString().replace(/<\/script/gi, "<\\/script")}</script></head><body><nav><button disabled id="prev">Previous</button><output></output><button disabled id="next">Next</button></nav><p>Opening PDF…</p><canvas hidden></canvas></body></html>`;
  },
};
