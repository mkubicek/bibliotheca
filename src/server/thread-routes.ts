import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { ArtifactError } from "./artifacts.js";
import type { SharingService } from "./sharing.js";
import type { ThreadedComments } from "./threads.js";

const grant = z.string().min(20).max(200);
const id = z.string().uuid();
const actionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("reply"),
      grant,
      id: id.optional(),
      threadId: id,
      body: z.string().min(1).max(5000),
    })
    .strict(),
  z
    .object({
      action: z.literal("resolve"),
      grant,
      threadId: id,
      resolved: z.boolean(),
    })
    .strict(),
  z.object({ action: z.literal("delete"), grant, entryId: id }).strict(),
]);

/**
 * What the owner does with a thread from the preview. It needs the same
 * short-lived grant as annotating, which guests never receive.
 */
export function registerThreadRoutes(
  app: Express,
  sharing: SharingService,
  comments: ThreadedComments,
  ...guards: RequestHandler[]
): void {
  app.post("/a/:slug/owner-threads", ...guards, (request, response) => {
    const parsed = actionSchema.safeParse(request.body);
    if (!parsed.success)
      throw new ArtifactError("invalid_request", "Request body is invalid");
    const input = parsed.data;
    const artifact = sharing.authorizeOwnerAnnotationGrant(
      String(request.params.slug),
      input.grant,
    );
    if (input.action === "reply")
      comments.reply(
        artifact.id,
        input.threadId,
        { type: "owner" },
        input.body,
        false,
        input.id,
      );
    else if (input.action === "resolve")
      comments.resolve(artifact.id, input.threadId, input.resolved);
    else comments.deleteEntry(artifact.id, input.entryId);
    response.json({ comments: comments.threads(artifact.id) });
  });
}
