import { it, expect } from "vitest";
import { readableText } from "../../src/server/anchoring.js";
import { relocate, type Anchor } from "../../src/server/relocate.js";

/** A comment on the nth appearance of a quote, stored as the preview does. */
function comment(text: string, quote: string, nth = 0): Anchor {
  let at = text.indexOf(quote);
  for (let i = 0; i < nth; i += 1) at = text.indexOf(quote, at + 1);
  expect(at).toBeGreaterThanOrEqual(0);
  const end = at + quote.length;
  return {
    quote,
    prefix: text.slice(Math.max(0, at - 120), at),
    suffix: text.slice(end, end + 120),
    version: "1",
  };
}

/** Where the comment ends up: the new text around it, or nothing. */
async function follow(
  before: string | undefined,
  after: string,
  anchor: Anchor,
) {
  const [moved] = await relocate([anchor], after, async () => before);
  if (!moved) return null;
  return `${moved.prefix.slice(-30)}[${moved.quote}]${moved.suffix.slice(0, 30)}`;
}

const intro = "Our board met in March to review the plan for the coming year. ";
const sales =
  "This quarter revenue grew twelve percent over the last one, helped by exports. ";
const hiring =
  "Hiring stays frozen until the autumn review has been completed in full. ";
const outlook =
  "Looking ahead, management expects demand to remain broadly stable. ";
const annex = "An annex lists every supplier and the value of each contract. ";

it("follows a repeated phrase when words change around it", async () => {
  const before = `${intro}In the north, revenue grew twelve percent thanks to exports. In the south, revenue grew twelve percent thanks to tourism. ${hiring}`;
  const after = `${intro}In the north, revenue grew twelve percent thanks to exports. Across the southern region, revenue grew twelve percent mostly due to tourism. ${hiring}`;
  expect(
    await follow(
      before,
      after,
      comment(before, "revenue grew twelve percent", 1),
    ),
  ).toContain("southern region, [revenue grew twelve percent] mostly");
});

it("follows a short quote when words change around it", async () => {
  const before = `${intro}The total was 12 units last May. ${hiring}`;
  const after = `${intro}Overall the total came to 12 units in May. ${hiring}`;
  expect(await follow(before, after, comment(before, "12 units"))).toContain(
    "came to [12 units] in May",
  );
});

it.each([
  ["unchanged", outlook],
  ["edited itself", outlook.replace("management", "the board")],
])(
  "never takes a copy elsewhere, %s, when the sentence is deleted",
  async (_name, after) => {
    const copy =
      "In a footnote, management expects demand to remain broadly stable for tyres. ";
    const before = `${intro}${outlook}${hiring}${annex}${copy}`;
    const edited = `${intro}${hiring}${annex}${copy.replace("management expects demand", after.includes("board") ? "the board expects demand" : "management expects demand")}`;
    expect(
      await follow(
        before,
        edited,
        comment(before, "demand to remain broadly stable"),
      ),
    ).toBeNull();
  },
);

it("does not take an identical sentence elsewhere for the deleted one", async () => {
  const note = "See the appendix for details. ";
  const before = `${intro}${note}${sales}${hiring}${annex}${note}${outlook}`;
  const after = `${intro}${sales}${hiring}${annex}${note}${outlook}`;
  expect(
    await follow(before, after, comment(before, "See the appendix")),
  ).toBeNull();
});

it("follows a moved paragraph", async () => {
  const before = `${intro}${sales}${hiring}${outlook}${annex}`;
  const after = `${intro}${hiring}${outlook}${annex}${sales}`;
  expect(
    await follow(before, after, comment(before, "revenue grew twelve")),
  ).toContain("This quarter [revenue grew twelve] percent");
});

it("follows a moved paragraph that was also edited", async () => {
  const before = `${intro}${sales}${hiring}${outlook}${annex}`;
  const after = `${intro}${hiring}${outlook}${annex}${sales.replace("helped by exports", "driven by new exports")}`;
  expect(await follow(before, after, comment(before, "twelve"))).toContain(
    "grew [twelve] percent",
  );
});

it("leaves a comment whose quoted words were changed", async () => {
  const before = `${intro}${sales.replace("percent", "pecrent")}`;
  const after = `${intro}${sales}`;
  expect(
    await follow(before, after, comment(before, "grew twelve pecrent over")),
  ).toBeNull();
});

it("finds a quote again however its lines are wrapped", async () => {
  const before = `${intro}${sales}`;
  const after = `New heading\n${intro}\n${sales.replaceAll(" ", "\n  ")}`;
  expect(
    (await follow(before, after, comment(before, "revenue grew twelve")))
      ?.replace(/\s+/g, " ")
      .includes("[revenue grew twelve]"),
  ).toBe(true);
});

it("keeps repeats apart in a text that did not change around them", async () => {
  const row = "Status: open. ";
  const before = `${intro}${row.repeat(8)}${hiring}`;
  const after = `${before}${annex}`;
  const [moved] = await relocate(
    [comment(before, "Status: open", 5)],
    after,
    async () => before,
  );
  expect(moved.prefix.match(/Status/g)).toHaveLength(5);
});

it("takes a long quote from rewritten text, but not a short one", async () => {
  const before = `${intro}${sales}${hiring}`;
  const after = `Entirely different words open this page. Nobody expected it: revenue grew twelve percent, say auditors who saw twelve files.`;
  expect(
    await follow(before, after, comment(before, "revenue grew twelve percent")),
  ).not.toBeNull();
  expect(
    await follow(before, `Chapter twelve.`, comment(before, "twelve")),
  ).toBeNull();
});

it("takes nothing when new text holds the quote twice", async () => {
  const before = `${intro}${sales}`;
  const added = "Apparently revenue grew twelve percent. ";
  expect(
    await follow(
      before,
      `Rewritten. ${added}${added}`,
      comment(before, "revenue grew twelve percent"),
    ),
  ).toBeNull();
});

it("follows a very common quote only while one side of it is intact", async () => {
  const rows = Array.from({ length: 80 }, (_, i) => `Row ${i} is open. `);
  const before = rows.join("");
  const after = `${annex}${before
    .replace("Row 40 is open. ", "Line forty is open! ")
    .replace("Row 41 ", "Then forty-one ")
    .replace("Row 60 ", "Line sixty ")}`;
  const row = (nth: number) =>
    follow(before, after, comment(before, "open", nth));
  expect(await row(7)).toContain("Row 7 is [open]");
  expect(await row(60)).toContain("Line sixty is [open]. Row 61");
  expect(await row(40)).toBeNull();
});

it("needs both sides intact when the old text cannot be read", async () => {
  const anchor = comment(`${intro}${sales}`, "revenue grew twelve percent");
  expect(
    await follow(undefined, `${annex}${intro}${sales}`, anchor),
  ).not.toBeNull();
  // One side changed, or a copy of the words elsewhere: not enough.
  expect(
    await follow(undefined, `${intro}${sales.replace("over", "on")}`, anchor),
  ).toBeNull();
  expect(
    await follow(undefined, "Elsewhere revenue grew twelve percent.", anchor),
  ).toBeNull();
  const failing = await relocate([anchor], `${intro}${sales}`, async () => {
    throw new Error("unreadable");
  });
  expect(failing).toHaveLength(1);
});

it("treats a quote without stored context as standing at the edges", async () => {
  const anchor = { quote: "twelve", prefix: "", suffix: "", version: "1" };
  expect(await follow(undefined, "twelve", anchor)).not.toBeNull();
  expect(await follow(undefined, "twelve angry", anchor)).toBeNull();
  expect(await follow(undefined, "the twelve", anchor)).toBeNull();
});

it("reads each old version once, and only for quotes still there", async () => {
  const before = `${intro}${sales}${hiring}`;
  const asked: (string | null)[] = [];
  const anchors = [
    comment(before, "board met in March"),
    comment(before, "Hiring stays frozen"),
    { ...comment(before, "revenue grew twelve percent"), version: "2" },
    { ...comment(before, "helped by exports"), version: "3" },
  ];
  const moved = await relocate(
    anchors,
    `${intro}${hiring}Now revenue grew twelve percent.`,
    async (version) => {
      asked.push(version);
      return before;
    },
  );
  expect(asked).toEqual(["1", "2"]);
  expect(moved.map((item) => item.quote)).toEqual([
    "board met in March",
    "Hiring stays frozen",
    "revenue grew twelve percent",
  ]);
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
