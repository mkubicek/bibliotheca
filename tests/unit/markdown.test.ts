import { it, expect } from "vitest";
import { renderMarkdown } from "../../src/server/markdown.js";
it("keeps formatting and link text while removing navigation and remote images", () => {
  const result = renderMarkdown(
    "# Report\n\n**Bold** [details](https://example.org) ![external](https://example.org/image.png)",
  );
  expect(result).toContain("<h1>Report</h1>");
  expect(result).toContain("<strong>Bold</strong>");
  expect(result).toContain("<span>details</span>");
  expect(result).not.toContain("example.org");
  expect(result).not.toContain("<img");
});
it("shows inline HTML as text while preserving embedded JPEG figures", () => {
  const result = renderMarkdown(
    "<button>Click</button>\n\n![local](data:image/jpeg;base64,/9j/2Q==)",
  );
  expect(result).toContain("&lt;button&gt;Click&lt;/button&gt;");
  expect(result).toContain('src="data:image/jpeg;base64,/9j/2Q=="');
});
const body = (source: string) =>
  /<body>([\s\S]*)<\/body>/.exec(renderMarkdown(source))![1].trim();
it("shows code, quotes and symbols as they were written", () => {
  expect(body("`if (a < b) print('x')`")).toBe(
    "<p><code>if (a &lt; b) print(&#39;x&#39;)</code></p>",
  );
  expect(body('```\nx = "y" && z\n```')).toBe(
    "<pre><code>x = &quot;y&quot; &amp;&amp; z\n</code></pre>",
  );
  expect(body("> A quoted line")).toBe(
    "<blockquote>\n<p>A quoted line</p>\n</blockquote>",
  );
  expect(body("&copy; it's <https://example.org/?a=1&b=2>")).toBe(
    "<p>&copy; it&#39;s <span>https://example.org/?a=1&amp;b=2</span></p>",
  );
});
it("never lets HTML through, wherever it stands", () => {
  const html = '<img src=x onerror="bad()">';
  for (const source of [
    html,
    `Text ${html} and **${html}**`,
    `> ${html}`,
    `- ${html}`,
    `| ${html} |\n| - |\n| ${html} |`,
    `\`${html}\``,
    `\`\`\`${html}\n${html}\n\`\`\``,
    `[${html}](https://example.org '${html}')`,
    `![${html}](data:image/png;base64,AAAA '${html}')`,
    "[x](javascript:bad())",
    "![x](data:image/svg+xml;base64,AAAA)",
    '![x](data:image/png;base64,AAAA"onerror="bad())',
  ]) {
    const shown = body(source).replace(
      /<img src="data:image\/png;base64,AAAA" alt="[^"<>]*"(?: title="[^"<>]*")?>/,
      "",
    );
    expect(shown).not.toMatch(/<(?:img|a|script)\b/);
  }
});
it("keeps links that open an artifact of the library given, and no others", () => {
  const library = "https://library.example";
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const link = (href: string) =>
    /<p>([\s\S]*)<\/p>/.exec(
      renderMarkdown(`[*Here*](<${href}>)`, undefined, library),
    )![1];
  expect(link(`${library}/?view=${id}&quote=It+"rose"`)).toBe(
    `<a href="${library}/?view=${id}&amp;quote=It+%22rose%22"><em>Here</em></a>`,
  );
  for (const other of [
    `https://library.example.org/?view=${id}`,
    `https://library.example@elsewhere.example/?view=${id}`,
    `${library}/api/artifacts?view=${id}`,
    `${library}/?view=everything`,
    `${library}/`,
    `/?view=${id}`,
    "javascript:alert(1)",
  ])
    expect(link(other)).toBe("<span><em>Here</em></span>");
  expect(renderMarkdown(`[Here](${library}/?view=${id})`)).not.toContain("<a");
});
