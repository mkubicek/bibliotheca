import { strToU8, zipSync } from "fflate";
function zip(files: Record<string, string>) {
  return Buffer.from(
    zipSync(
      Object.fromEntries(
        Object.entries(files).map(([key, val]) => [key, strToU8(val)]),
      ),
    ),
  );
}
export const docx = zip({
  "word/document.xml":
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Selectable annotation text</w:t></w:r></w:p></w:body></w:document>',
});
export const epub = zip({
  mimetype: "application/epub+zip",
  "META-INF/container.xml":
    '<container><rootfiles><rootfile full-path="OPS/package.opf"/></rootfiles></container>',
  "OPS/package.opf":
    '<package><manifest><item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/><item id="a" href="one.xhtml" media-type="application/xhtml+xml"/><item id="b" href="two.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="cover"/><itemref idref="b"/><itemref idref="a"/></spine></package>',
  "OPS/cover.xhtml":
    '<html><body><div><svg><image href="cover.png"/></svg></div></body></html>',
  "OPS/one.xhtml": "<html><body><p>Final chapter</p></body></html>",
  "OPS/two.xhtml":
    '<html><body><script>bad()</script><p onclick="bad()">First &amp; foremost</p><img src="https://example.org/tracker"/></body></html>',
});

/** A small text PDF with one line per page. */
export function pdf(...pages: string[]) {
  const font = 3 + pages.length * 2;
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Kids[${pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ")}]/Count ${pages.length}>>`,
    ...pages.flatMap((line, i) => {
      const content = `BT /F 14 Tf 20 100 Td (${line}) Tj ET`;
      return [
        `<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 200]/Resources<</Font<</F ${font} 0 R>>>>/Contents ${4 + i * 2} 0 R>>`,
        `<</Length ${content.length}>>stream\n${content}\nendstream`,
      ];
    }),
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const offset = body.length;
    body += `${i + 1} 0 obj${object}endobj\n`;
    return offset;
  });
  const table = offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  return Buffer.from(
    `${body}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}trailer<</Root 1 0 R/Size ${objects.length + 1}>>\nstartxref\n${body.length}\n%%EOF`,
  );
}
