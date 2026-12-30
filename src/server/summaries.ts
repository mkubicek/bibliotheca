import { randomUUID } from "node:crypto";
import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { ArtifactError, type ArtifactRecord } from "./artifacts.js";
import type { SqliteDatabase } from "./database.js";
import type { Section } from "./documents/index.js";
import { passageFinder, type Passage, type Unplaced } from "./passages.js";
import type { SharingService } from "./sharing.js";
import { agentName, label, type Author } from "./threads.js";

/** A statement, what in the document it rests on, and what supports it. */
export interface Point<Source> {
  text: string;
  sources: Source[];
  points?: Point<Source>[];
}
/** The pyramid: the answer first, then the points that carry it. */
export interface Pyramid<Source> {
  question?: string;
  answer: string;
  points: Point<Source>[];
}
export interface SourceQuote {
  quote: string;
  prefix?: string;
  suffix?: string;
}
export interface Source extends Passage {
  /** The current version no longer contains the passage. */
  detached: boolean;
}
export interface Summary extends Pyramid<string> {
  sources: Record<string, Source>;
  /** The revision it was written for. */
  revision: number;
  author: string;
  createdAt: string;
}
export interface UnplacedQuote {
  /** Which point it belongs to, counted as in "2.1". */
  point: string;
  quote: string;
  problem: Unplaced;
}

const SOURCE_LIMIT = 200;

/**
 * One summary per artifact, written by an agent for the owner. Guests are never
 * sent it: it may repeat what the agent read elsewhere in the library.
 */
export class Summaries {
  constructor(private readonly database: SqliteDatabase) {}

  /** The artifacts that have one. */
  summarized(): Set<string> {
    return new Set(
      this.database
        .prepare("SELECT artifact_id FROM summaries")
        .all()
        .map((row) => String(row.artifact_id)),
    );
  }

  get({
    id,
    updatedAt,
  }: Pick<ArtifactRecord, "id" | "updatedAt">): Summary | null {
    const row = this.database
      .prepare("SELECT * FROM summaries WHERE artifact_id = ?")
      .get(id);
    if (!row) return null;
    const sources = this.database
      .prepare("SELECT * FROM summary_sources WHERE artifact_id = ?")
      .all(id)
      .map((source) => [
        String(source.id),
        {
          label: String(source.label),
          quote: String(source.annotation_quote),
          prefix: String(source.annotation_prefix),
          suffix: String(source.annotation_suffix),
          detached: source.annotation_version !== updatedAt,
        },
      ]);
    return {
      ...(JSON.parse(String(row.pyramid)) as Pyramid<string>),
      sources: Object.fromEntries(sources) as Record<string, Source>,
      revision: Number(row.revision),
      author: agentName(row.agent_name, row.agent_model, row.agent_effort),
      createdAt: String(row.created_at),
    };
  }

  /**
   * Replaces the artifact's summary, unless a quote cannot be found: then
   * nothing is saved and all such quotes are returned.
   */
  save(
    { id, revision, updatedAt }: ArtifactRecord,
    sections: Section[],
    pyramid: Pyramid<SourceQuote>,
    author: Omit<Author, "type">,
  ): UnplacedQuote[] {
    const find = passageFinder(sections);
    const placed: [string, Passage][] = [];
    const unplaced: UnplacedQuote[] = [];
    const place = (
      points: Point<SourceQuote>[],
      above: string,
    ): Point<string>[] =>
      points.map((point, index) => {
        const number = above + (index + 1);
        return {
          text: point.text.trim(),
          sources: point.sources.map((source) => {
            const passage = find(source);
            const key = randomUUID();
            if (typeof passage === "string")
              unplaced.push({
                point: number,
                quote: source.quote,
                problem: passage,
              });
            else placed.push([key, passage]);
            return key;
          }),
          ...(point.points?.length && {
            points: place(point.points, number + "."),
          }),
        };
      });
    const question = pyramid.question?.trim();
    const stored: Pyramid<string> = {
      ...(question && { question }),
      answer: pyramid.answer.trim(),
      points: place(pyramid.points, ""),
    };
    if (unplaced.length) return unplaced;
    if (placed.length > SOURCE_LIMIT)
      throw new ArtifactError(
        "too_many_sources",
        `Nothing was saved: a summary can have ${SOURCE_LIMIT} sources, this one has ${placed.length}`,
      );
    this.database.transaction(() => {
      const current = this.database
        .prepare("SELECT revision FROM artifacts WHERE id = ?")
        .get(id);
      if (current?.revision !== revision)
        throw new ArtifactError(
          "revision_conflict",
          "Nothing was saved: the artifact changed meanwhile. Read it again",
          409,
        );
      this.delete(id);
      this.database
        .prepare("INSERT INTO summaries VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(
          id,
          revision,
          JSON.stringify(stored),
          author.name?.trim().slice(0, 80) || null,
          label(author.model),
          label(author.effort),
          new Date().toISOString(),
        );
      const insert = this.database.prepare(
        `INSERT INTO summary_sources
           (id, artifact_id, label, annotation_quote, annotation_prefix,
            annotation_suffix, annotation_version)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const [key, { label, quote, prefix, suffix }] of placed)
        insert.run(key, id, label, quote, prefix, suffix, updatedAt);
    })();
    return [];
  }

  delete(artifactId: string): void {
    // The sources go with it.
    this.database
      .prepare("DELETE FROM summaries WHERE artifact_id = ?")
      .run(artifactId);
  }

  /** Names pages and chapters anew once the sources moved to a new revision. */
  async relabel(
    { id, updatedAt }: Pick<ArtifactRecord, "id" | "updatedAt">,
    sections: () => Promise<Section[]>,
  ): Promise<void> {
    const sources = this.database
      .prepare(
        `SELECT id, annotation_quote AS quote, annotation_prefix AS prefix,
           annotation_suffix AS suffix
         FROM summary_sources WHERE artifact_id = ? AND annotation_version = ?`,
      )
      .all(id, updatedAt) as unknown as (Passage & { id: string })[];
    if (!sources.length) return;
    const find = passageFinder(await sections());
    const update = this.database.prepare(
      "UPDATE summary_sources SET label = ? WHERE id = ?",
    );
    this.database.transaction(() => {
      for (const source of sources) {
        const passage = find(source);
        if (typeof passage !== "string") update.run(passage.label, source.id);
      }
    })();
  }
}

const deleteSchema = z
  .object({
    action: z.literal("delete"),
    grant: z.string().min(20).max(200),
    createdAt: z.string().max(40),
  })
  .strict();

/** Takes the grant that annotating needs too, which guests never receive. */
export function registerSummaryRoutes(
  app: Express,
  sharing: SharingService,
  summaries: Summaries,
  ...guards: RequestHandler[]
): void {
  app.post("/a/:slug/owner-summary", ...guards, (request, response) => {
    const parsed = deleteSchema.safeParse(request.body);
    if (!parsed.success)
      throw new ArtifactError("invalid_request", "Request body is invalid");
    const artifact = sharing.authorizeOwnerAnnotationGrant(
      String(request.params.slug),
      parsed.data.grant,
    );
    // An agent may have saved another one since this one was shown.
    if (summaries.get(artifact)?.createdAt !== parsed.data.createdAt)
      throw new ArtifactError(
        "summary_conflict",
        "The summary changed meanwhile",
        409,
      );
    summaries.delete(artifact.id);
    response.status(204).end();
  });
}
