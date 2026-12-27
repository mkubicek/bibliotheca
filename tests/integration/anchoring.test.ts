import { it, expect } from "vitest";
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
  return { ...setup, owner, id, replace, annotation };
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
