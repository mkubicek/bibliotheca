import { it, expect, vi } from "vitest";
import { strToU8, zipSync } from "fflate";
import { setupApplication, adminHost, adminOrigin } from "./fixtures.js";
import { pdf } from "../documents.js";

async function library(filename: string, contents: Buffer, quote: string) {
  const setup = await setupApplication();
  const owner = (url: string) =>
    setup.admin
      .post(url)
      .set("Host", adminHost)
      .set("Origin", adminOrigin)
      .set("X-CSRF-Token", setup.csrfToken);
  const published = await owner("/api/artifacts")
    .field("title", "Report")
    .field("slug", "report")
    .attach("file", contents, { filename })
    .expect(201);
  const { id } = published.body.artifact;
  setup.application.comments.add(id, "owner", "Owner", "Sure?", {
    quote,
    prefix: "",
    suffix: "",
  });
  const replace = (next: Buffer) =>
    owner(`/api/artifacts/${id}/replace`)
      .attach("file", next, { filename })
      .expect(200);
  const annotation = () => setup.application.comments.list(id)[0].annotation!;
  const comment = (text: string) =>
    setup.application.comments.add(id, "owner", "Owner", "Check", {
      quote: text,
      prefix: "",
      suffix: "",
    });
  /** Which quotes show as belonging to a previous version. */
  const detached = () =>
    Object.fromEntries(
      setup.application.comments
        .list(id)
        .map(({ annotation }) => [annotation!.quote, annotation!.detached]),
    );
  return { ...setup, owner, id, replace, annotation, comment, detached };
}

it("moves a comment along, leaves it detached, and finds it again on restore", async () => {
  const first = Buffer.from("# Plan\n\nWe will ship the report on Friday.");
  const { owner, id, replace, annotation } = await library(
    "report.md",
    first,
    "ship the report on Friday",
  );
  await replace(
    Buffer.from("# New plan\n\nAs agreed, we will ship the report on Friday."),
  );
  expect(annotation().detached).toBe(false);
  expect(annotation().prefix).toContain("As agreed");

  await replace(Buffer.from("# Plan\n\nThe date is open."));
  expect(annotation().detached).toBe(true);

  await owner(`/api/artifacts/${id}/revisions/1/restore`).expect(204);
  expect(annotation().detached).toBe(false);
});

it("follows a quote to another page of a new PDF", async () => {
  const { replace, annotation } = await library(
    "report.pdf",
    pdf("Demand should hold", "Appendix"),
    "Demand should hold",
  );
  await replace(pdf("Preface", "Demand should hold"));
  expect(annotation().detached).toBe(false);
});

it("saves the revision even if comments cannot be moved", async () => {
  const { application, replace, annotation } = await library(
    "report.md",
    Buffer.from("A claim that stays here"),
    "A claim that stays here",
  );
  application.artifacts.onRevision = async () => {
    throw new Error("broken");
  };
  await replace(Buffer.from("A claim that stays here, again"));
  expect(annotation().detached).toBe(true);
});

const zip = (files: Record<string, string>) =>
  Buffer.from(
    zipSync(
      Object.fromEntries(
        Object.entries(files).map(([name, text]) => [name, strToU8(text)]),
      ),
    ),
  );

const paragraphs = (lines: string[], tag = "p") =>
  lines.map((line) => `<${tag}>${line}</${tag}>`).join("\n");

const formats: [string, (lines: string[]) => Buffer][] = [
  ["report.html", (lines) => Buffer.from(paragraphs(lines))],
  ["report.md", (lines) => Buffer.from(lines.join("\n\n"))],
  ["report.pdf", (lines) => pdf(...lines)],
  [
    "report.docx",
    (lines) =>
      zip({
        "word/document.xml": `<w:document xmlns:w="x"><w:body>${lines.map((line) => `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`).join("")}</w:body></w:document>`,
      }),
  ],
  [
    "report.epub",
    (lines) =>
      zip({
        mimetype: "application/epub+zip",
        "META-INF/container.xml":
          '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>',
        "book.opf":
          '<package><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>',
        "a.xhtml": `<html><body>${paragraphs(lines)}</body></html>`,
      }),
  ],
];

it.each(formats)(
  "follows edits and moves, and takes no other copy, in %s",
  async (filename, file) => {
    const intro = "The board met in March to review the yearly plan.";
    const sales = "In the north revenue grew twelve percent on exports.";
    const other = "In the south revenue grew twelve percent on tourism.";
    const hiring = "Hiring stays frozen until the autumn review is done.";
    const { replace, annotation, application, id } = await library(
      filename,
      file([intro, sales, hiring, other]),
      "revenue grew twelve percent on exports",
    );
    // Moved and reworded around the quote.
    await replace(
      file([
        intro,
        hiring,
        other,
        sales.replace("In the north", "Up in the far north"),
      ]),
    );
    expect(annotation().detached).toBe(false);
    expect(annotation().prefix).toContain("far north");

    // Its sentence goes; the look-alike elsewhere must not take the comment.
    application.comments.delete(application.comments.list(id)[0].id);
    application.comments.add(id, "owner", "Owner", "Sure?", {
      quote: "revenue grew twelve percent",
      prefix: "In the north ",
      suffix: " on exports.",
    });
    await replace(file([intro, hiring, other]));
    expect(annotation().detached).toBe(true);
  },
);

it("compares each comment with the version it was last placed in", async () => {
  const first = "# Plan\n\nWe will ship the report on Friday.";
  const second = "# Plan\n\nThe launch moves to the spring.";
  const { replace, comment, detached } = await library(
    "report.md",
    Buffer.from(first),
    "ship the report on Friday",
  );
  await replace(Buffer.from(second));
  comment("launch moves to the spring");
  await replace(Buffer.from(`${second}\n\nAnother note.`));
  expect(detached()).toEqual({
    "ship the report on Friday": true,
    "launch moves to the spring": false,
  });

  await replace(Buffer.from(`${first}\n\n${second}`));
  expect(Object.values(detached())).toEqual([false, false]);
});

it("moves only on intact surroundings when the old file is unreadable", async () => {
  const text = "We will ship the report on Friday, as agreed with sales.";
  const { replace, application, id, detached } = await library(
    "report.md",
    Buffer.from(text),
    "as agreed with sales",
  );
  application.comments.add(id, "owner", "Owner", "When?", {
    quote: "ship the report",
    prefix: "We will ",
    suffix: " on Friday",
  });
  vi.spyOn(application.artifacts, "readArtifactRevision").mockRejectedValue(
    new Error("ENOENT"),
  );
  await replace(Buffer.from(`# Plan\n\n${text}`));
  // The first comment stored no surroundings, so nothing vouches for it.
  expect(detached()).toEqual({
    "as agreed with sales": true,
    "ship the report": false,
  });
});

it("does not let an older run overwrite a newer one", async () => {
  const text = "# Plan\n\nWe will ship the report on Friday.";
  const { application, replace, annotation } = await library(
    "report.md",
    Buffer.from(text),
    "ship the report on Friday",
  );
  const run = application.artifacts.onRevision!;
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let calls = 0;
  application.artifacts.onRevision = async (...revision) => {
    if (++calls === 1) await held;
    await run(...revision);
  };
  const older = replace(Buffer.from(`Draft two.\n\n${text}`)).then();
  await vi.waitFor(() => expect(calls).toBe(1));
  await replace(Buffer.from(`Draft three.\n\n${text}`));
  expect(annotation().prefix).toContain("Draft three");
  release();
  await older;
  expect(annotation().detached).toBe(false);
  expect(annotation().prefix).toContain("Draft three");
});
