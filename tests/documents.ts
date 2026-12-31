import { strToU8, zipSync } from "fflate";
function zip(files: Record<string, string | Uint8Array>) {
  return Buffer.from(
    zipSync(
      Object.fromEntries(
        Object.entries(files).map(([key, val]) => [
          key,
          typeof val === "string" ? strToU8(val) : val,
        ]),
      ),
    ),
  );
}
/** A one-pixel PNG. */
const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * A book of three long chapters with a picture cover, a figure, and contents
 * in either of the two forms EPUB has.
 */
export function chapteredEpub(form: "nav" | "ncx" | "none") {
  const filler = "<p>More of the same argument follows here.</p>".repeat(40);
  const page = (body: string) =>
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>${body}</body></html>`;
  const item = (id: string, href: string, extra = "") =>
    `<item id="${id}" href="${href}" media-type="application/xhtml+xml" ${extra}/>`;
  return zip({
    mimetype: "application/epub+zip",
    "META-INF/container.xml":
      '<container><rootfiles><rootfile full-path="OPS/package.opf"/></rootfiles></container>',
    "OPS/package.opf": `<package><manifest>${item("cover", "cover.xhtml")}${item("one", "text/one.xhtml")}${item("two", "text/two.xhtml")}${form === "nav" ? item("nav", "nav.xhtml", 'properties="nav"') : ""}${form === "ncx" ? '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>' : ""}</manifest><spine><itemref idref="cover"/><itemref idref="one"/><itemref idref="two"/></spine></package>`,
    "OPS/cover.xhtml": page(
      '<div><svg><image xlink:href="images/cover.png"/></svg></div>',
    ),
    "OPS/text/one.xhtml": page(
      `<h1>Beginnings</h1>${filler}<h2 id="later">A later turn</h2><figure><img src="../images/figure%201.png" alt='A "small" figure > here'/><figcaption>Figure 1</figcaption></figure><img src="https://example.org/remote.png"/><img src="../images/not-a-picture.png"/><figure><img src="../images/drawing.svg" alt="A drawing"/></figure><p>Where <math xmlns="http://www.w3.org/1998/Math/MathML" display="block" onclick="bad()"><semantics><msup><mi>x</mi><mn>2</mn></msup><annotation encoding="application/x-tex">x^{2}</annotation></semantics></math> grows.</p>${filler}`,
    ),
    "OPS/text/two.xhtml": page(
      `<h1>Endings</h1><table><tr><td>Dimension</td><td>${"A long account of what to record. ".repeat(12)}</td></tr></table><math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mrow>${"<mi>a</mi><mo>+</mo>".repeat(40)}</mrow></math><p>So <math xmlns="http://www.w3.org/1998/Math/MathML"><mrow>${"<mi>b</mi><mo>-</mo>".repeat(40)}</mrow></math> follows.</p>${filler}`,
    ),
    "OPS/images/cover.png": pixel,
    "OPS/images/figure 1.png": pixel,
    "OPS/images/not-a-picture.png": "<html onload='bad()'/>",
    // Sized by its view box alone, as many books' figures are.
    "OPS/images/drawing.svg":
      '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" onload="bad()"><script>bad()</script><rect width="200" height="100"/></svg>',
    ...(form === "nav" && {
      "OPS/nav.xhtml": page(
        '<nav epub:type="toc"><ol><li><a href="text/one.xhtml">The <em>start</em></a><ol><li><a href="text/one.xhtml#later">Turning point</a></li></ol></li><li><a href="text/two.xhtml">The end</a></li></ol></nav>',
      ),
    }),
    ...(form === "ncx" && {
      "OPS/toc.ncx":
        '<ncx><navMap><navPoint><navLabel><text>The start</text></navLabel><content src="text/one.xhtml"/><navPoint><navLabel><text>Turning point</text></navLabel><content src="text/one.xhtml#later"/></navPoint></navPoint><navPoint><navLabel><text>The end</text></navLabel><content src="text/two.xhtml"/></navPoint></navMap></ncx>',
    }),
  });
}
/** One chapter of these paragraphs. */
export function book(paragraphs: string[]) {
  return zip({
    mimetype: "application/epub+zip",
    "META-INF/container.xml":
      '<container><rootfiles><rootfile full-path="package.opf"/></rootfiles></container>',
    "package.opf":
      '<package><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>',
    "a.xhtml": `<html><body>${paragraphs.map((text) => `<p>${text}</p>`).join("")}</body></html>`,
  });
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
  return write(pages, []);
}
/** The same, with a bookmark to each of the pages named. */
export function bookmarkedPdf(
  pages: string[],
  bookmarks: [title: string, page: number][],
) {
  return write(pages, bookmarks);
}
/** The same, with these heights instead of 200 for each page in turn. */
export function unevenPdf(pages: string[], heights: number[]) {
  return write(pages, [], heights);
}

function write(
  pages: string[],
  bookmarks: [string, number][],
  heights: number[] = [],
) {
  const font = 3 + pages.length * 2;
  const outline = font + 1;
  const item = (i: number) => outline + 1 + i;
  const objects = [
    `<</Type/Catalog/Pages 2 0 R${bookmarks.length ? `/Outlines ${outline} 0 R` : ""}>>`,
    `<</Type/Pages/Kids[${pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ")}]/Count ${pages.length}>>`,
    ...pages.flatMap((line, i) => {
      const content = `BT /F 14 Tf 20 100 Td (${line}) Tj ET`;
      return [
        `<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 ${heights[i] ?? 200}]/Resources<</Font<</F ${font} 0 R>>>>/Contents ${4 + i * 2} 0 R>>`,
        `<</Length ${content.length}>>stream\n${content}\nendstream`,
      ];
    }),
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ];
  if (bookmarks.length)
    objects.push(
      `<</Type/Outlines/First ${item(0)} 0 R/Last ${item(bookmarks.length - 1)} 0 R/Count ${bookmarks.length}>>`,
      ...bookmarks.map(
        ([title, page], i) =>
          `<</Title(${title})/Parent ${outline} 0 R/Dest[${3 + (page - 1) * 2} 0 R/Fit]${i ? `/Prev ${item(i - 1)} 0 R` : ""}${i < bookmarks.length - 1 ? `/Next ${item(i + 1)} 0 R` : ""}>>`,
      ),
    );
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
