import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { ArtifactError } from "./artifacts.js";
import type { SqliteDatabase } from "./database.js";
import type { SharingService } from "./sharing.js";

/**
 * Where the owner stopped reading, in terms of the document and not of the
 * screen: the page or paragraph at the top, and how far down it.
 */
export const placeSchema = z
  .object({
    at: z.number().int().min(1).max(10_000_000),
    part: z.number().min(0).max(1),
    /** How the paragraph begins, to find it again in a new revision. */
    text: z.string().max(200).optional(),
  })
  .strict();
export const readingSchema = z
  .object({ place: placeSchema, readAt: z.iso.datetime() })
  .strict();
export type Reading = z.infer<typeof readingSchema>;

export class ReadingPlaces {
  constructor(private readonly database: SqliteDatabase) {}

  get(artifactId: string): Reading | null {
    const row = this.database
      .prepare(
        "SELECT place, read_at FROM reading_places WHERE artifact_id = ?",
      )
      .get(artifactId);
    return row
      ? { place: JSON.parse(String(row.place)), readAt: String(row.read_at) }
      : null;
  }

  /** The latest reading counts: a phone may report one long after it happened. */
  save(artifactId: string, { place, readAt }: Reading): void {
    const now = new Date().toISOString();
    const time = new Date(readAt).toISOString();
    this.database
      .prepare(
        `INSERT INTO reading_places (artifact_id, place, read_at) VALUES (?, ?, ?)
         ON CONFLICT(artifact_id) DO UPDATE SET
           place = excluded.place, read_at = excluded.read_at
         WHERE excluded.read_at >= read_at`,
      )
      .run(artifactId, JSON.stringify(place), time < now ? time : now);
  }
}

const saveSchema = readingSchema.extend({
  grant: z.string().min(20).max(200),
});

/** Takes the grant that annotating needs too, which guests never receive. */
export function registerReadingRoutes(
  app: Express,
  sharing: SharingService,
  places: ReadingPlaces,
  ...guards: RequestHandler[]
): void {
  app.post("/a/:slug/reading-place", ...guards, (request, response) => {
    const parsed = saveSchema.safeParse(request.body);
    if (!parsed.success)
      throw new ArtifactError("invalid_request", "Request body is invalid");
    const { grant, ...reading } = parsed.data;
    const artifact = sharing.authorizeOwnerAnnotationGrant(
      String(request.params.slug),
      grant,
    );
    places.save(artifact.id, reading);
    response.status(204).end();
  });
}
