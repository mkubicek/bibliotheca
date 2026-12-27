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
    '<package><manifest><item id="a" href="one.xhtml" media-type="application/xhtml+xml"/><item id="b" href="two.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="b"/><itemref idref="a"/></spine></package>',
  "OPS/one.xhtml": "<html><body><p>Final chapter</p></body></html>",
  "OPS/two.xhtml":
    '<html><body><script>bad()</script><p onclick="bad()">First &amp; foremost</p><img src="https://example.org/tracker"/></body></html>',
});
