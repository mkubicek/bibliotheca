import { it, expect } from "vitest";
import { findQuote, readableText } from "../../src/server/anchoring.js";

const claim = {
  quote: "revenue grew twelve percent",
  prefix: "This quarter ",
  suffix: " over the last one.",
};

it.each([
  [
    "moved",
    "New intro.\nThis quarter revenue grew twelve percent over the last one.",
  ],
  [
    "rewrapped",
    "This quarter revenue\n  grew twelve percent over the last one.",
  ],
  ["alone, with new surroundings", "Overall, revenue grew twelve percent."],
])("finds a quote that was %s", (_name, text) => {
  expect(findQuote(text, claim)?.quote.replace(/\s+/g, " ")).toBe(claim.quote);
});

it.each([
  ["removed", "This quarter revenue fell."],
  ["changed", "This quarter revenue grew two percent over the last one."],
  [
    "now twice with the same surroundings",
    "This quarter revenue grew twelve percent over the last one. This quarter revenue grew twelve percent over the last one.",
  ],
])("leaves a quote that was %s", (_name, text) => {
  expect(findQuote(text, claim)).toBeNull();
});

it("uses the surrounding text to pick between repeats", () => {
  const found = findQuote(
    "Last year revenue grew twelve percent overall. This quarter revenue grew twelve percent over the last one.",
    claim,
  );
  expect(found?.prefix.endsWith("This quarter ")).toBe(true);
});

it("does not trust a short quote whose surroundings are all new", () => {
  const short = { quote: "twelve", prefix: "grew ", suffix: " percent" };
  expect(findQuote("Chapter twelve", short)).toBeNull();
  expect(findQuote("It grew twelve percent", short)).not.toBeNull();
});

it("reads Markdown and HTML as the preview shows them", async () => {
  // Markdown shows an entity as typed; HTML renders it.
  expect(
    await readableText("markdown", Buffer.from("## C# &mdash; **bold** _tea_")),
  ).toContain("C# &mdash; bold tea");
  expect(
    await readableText(
      "html",
      Buffer.from("<p>One &amp; two&hellip;</p><script>hidden()</script>"),
    ),
  ).toBe("One & two…");
  expect(await readableText("png", Buffer.from("x"))).toBe("");
});
