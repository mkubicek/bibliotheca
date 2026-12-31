import { randomUUID } from "node:crypto";
import { ArtifactError, type ArtifactRepository } from "./artifacts.js";
import type { SqliteDatabase } from "./database.js";
import { CommentRepository, type CommentRecord } from "./sharing.js";

export interface ThreadComment extends Omit<CommentRecord, "authorType"> {
  authorType: CommentRecord["authorType"] | "agent";
  /** The comment that started the thread; its own id for that one. */
  threadId: string;
  needsDecision?: boolean;
  resolved?: boolean;
  /** The model and reasoning effort an agent reported for this entry. */
  model?: string;
  effort?: string;
}

export interface Author {
  type: "owner" | "agent";
  /** Shown for an agent. */
  name?: string;
  /** As the agent reports them. */
  model?: string;
  effort?: string;
}

const ENTRY_LIMIT = 500;

interface EntryRow {
  id: string;
  artifact_id: string;
  thread_id: string;
  author: "owner" | "agent";
  agent_name: string | null;
  agent_model: string | null;
  agent_effort: string | null;
  body: string;
  annotation_quote: string | null;
  annotation_prefix: string | null;
  annotation_suffix: string | null;
  annotation_version: string | null;
  created_at: string;
}

interface StateRow {
  thread_id: string;
  needs_decision: number;
  resolved_at: string | null;
}

/**
 * Comments with replies, and comments agents started. Both live in tables of
 * their own, so `list()`, which serves guests, cannot return them.
 */
export class ThreadedComments extends CommentRepository {
  constructor(
    private readonly store: SqliteDatabase,
    private readonly library: ArtifactRepository,
  ) {
    super(store, library);
  }

  /** Everything, for the owner and the owner's agents. Never for guests. */
  threads(artifactId: string): ThreadComment[] {
    const comments: ThreadComment[] = this.list(artifactId).map((comment) => ({
      ...comment,
      threadId: comment.id,
    }));
    const version = this.library.getArtifact(artifactId)!.updatedAt;
    const entries = this.store
      .prepare("SELECT * FROM thread_entries WHERE artifact_id = ?")
      .all(artifactId) as unknown as EntryRow[];
    const states = new Map(
      (
        this.store
          .prepare("SELECT * FROM thread_state WHERE artifact_id = ?")
          .all(artifactId) as unknown as StateRow[]
      ).map((state) => [state.thread_id, state]),
    );
    return [...comments, ...entries.map((row) => entry(row, version))]
      .map((comment) => {
        if (comment.id !== comment.threadId) return comment;
        const state = states.get(comment.id);
        return {
          ...comment,
          needsDecision: Boolean(state?.needs_decision),
          resolved: Boolean(state?.resolved_at),
        };
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** The library's list shows no replies, so each comment says what it holds. */
  listWithReplies(artifactId: string) {
    const all = this.threads(artifactId);
    return this.list(artifactId).map((comment) => {
      const root = all.find((other) => other.id === comment.id);
      return {
        ...comment,
        replies: all.filter(
          (other) => other.threadId === comment.id && other.id !== comment.id,
        ).length,
        needsDecision: Boolean(root?.needsDecision),
        resolved: Boolean(root?.resolved),
      };
    });
  }

  /** A comment an agent makes of its own accord. Guests never see it. */
  start(
    artifactId: string,
    name: string,
    body: string,
    annotation?: { quote: string; prefix: string; suffix: string },
    needsDecision = false,
    ran: Pick<Author, "model" | "effort"> = {},
  ): string {
    if (!this.library.getArtifact(artifactId))
      throw new ArtifactError("artifact_not_found", "Artifact not found", 404);
    const id = randomUUID();
    this.store.transaction(() => {
      const author: Author = { type: "agent", name, ...ran };
      this.insert(id, artifactId, id, author, body, annotation);
      this.setState(artifactId, id, needsDecision);
    })();
    return id;
  }

  /** Adds to a thread. The owner answering settles what was asked. */
  reply(
    artifactId: string,
    threadId: string,
    author: Author,
    body: string,
    needsDecision = false,
    id: string = randomUUID(),
  ): string {
    this.requireThread(artifactId, threadId);
    // Sent again, because the answer to the first time was lost.
    if (this.store.prepare("SELECT 1 FROM thread_entries WHERE id = ?").get(id))
      return id;
    this.store.transaction(() => {
      this.insert(id, artifactId, threadId, author, body);
      if (author.type === "owner" || needsDecision)
        this.setState(artifactId, threadId, needsDecision);
    })();
    return id;
  }

  /** Open threads in which an agent is waiting for the owner. */
  decisions() {
    return this.store
      .prepare(
        `SELECT s.artifact_id AS artifactId, a.title AS artifactTitle,
           s.thread_id AS threadId,
           (SELECT body FROM thread_entries WHERE thread_id = s.thread_id
              AND author = 'agent' ORDER BY created_at DESC LIMIT 1) AS question
         FROM thread_state s JOIN artifacts a ON a.id = s.artifact_id
         WHERE s.needs_decision = 1 AND s.resolved_at IS NULL
         ORDER BY a.updated_at DESC`,
      )
      .all();
  }

  resolve(artifactId: string, threadId: string, resolved: boolean) {
    this.requireThread(artifactId, threadId);
    this.setState(artifactId, threadId, false, resolved);
  }

  /** Deletes a reply, or a whole thread an agent started. */
  deleteEntry(artifactId: string, id: string) {
    const removed = this.store
      .prepare(
        "DELETE FROM thread_entries WHERE artifact_id = ? AND (id = ? OR thread_id = ?)",
      )
      .run(artifactId, id, id);
    if (!removed.changes)
      throw new ArtifactError("comment_not_found", "Comment not found", 404);
    this.store.prepare("DELETE FROM thread_state WHERE thread_id = ?").run(id);
  }

  private insert(
    id: string,
    artifactId: string,
    threadId: string,
    author: Author,
    bodyValue: string,
    annotation?: { quote: string; prefix: string; suffix: string },
  ) {
    const body = bodyValue.trim();
    if (!body || body.length > 5000)
      throw new ArtifactError(
        "invalid_comment",
        "Comment must be between 1 and 5000 characters",
      );
    // A runaway agent must not be able to fill the database.
    const { total } = this.store
      .prepare(
        "SELECT COUNT(*) AS total FROM thread_entries WHERE artifact_id = ?",
      )
      .get(artifactId)!;
    if (author.type === "agent" && Number(total) >= ENTRY_LIMIT)
      throw new ArtifactError(
        "comment_limit",
        "This artifact has too many comments; delete some first",
        409,
      );
    const version = this.library.getArtifact(artifactId)!.updatedAt;
    this.store
      .prepare(
        `INSERT INTO thread_entries
           (id, artifact_id, thread_id, author, agent_name, body,
            annotation_quote, annotation_prefix, annotation_suffix,
            annotation_version, created_at, agent_model, agent_effort)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        artifactId,
        threadId,
        author.type,
        author.name?.trim().slice(0, 80) || null,
        body,
        annotation?.quote ?? null,
        annotation?.prefix ?? null,
        annotation?.suffix ?? null,
        annotation ? version : null,
        new Date().toISOString(),
        label(author.model),
        label(author.effort),
      );
  }

  private setState(
    artifactId: string,
    threadId: string,
    needsDecision: boolean,
    resolved?: boolean,
  ) {
    this.store
      .prepare(
        `INSERT INTO thread_state (thread_id, artifact_id, needs_decision, resolved_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET needs_decision = excluded.needs_decision,
           resolved_at = CASE WHEN ? THEN excluded.resolved_at ELSE resolved_at END`,
      )
      .run(
        threadId,
        artifactId,
        Number(needsDecision),
        resolved ? new Date().toISOString() : null,
        Number(resolved !== undefined),
      );
  }

  private requireThread(artifactId: string, threadId: string) {
    const found = this.store
      .prepare(
        `SELECT 1 FROM comments WHERE id = ? AND artifact_id = ?
         UNION SELECT 1 FROM thread_entries WHERE id = ? AND thread_id = id AND artifact_id = ?`,
      )
      .get(threadId, artifactId, threadId, artifactId);
    if (!found)
      throw new ArtifactError("comment_not_found", "Comment not found", 404);
  }
}

/** One short line, whatever the agent sent. */
export function label(value: string | undefined): string | null {
  return value?.replace(/\s+/g, " ").trim().slice(0, 60) || null;
}

/** How an agent is shown: its name, and the model it said it ran as. */
export function agentName(name: unknown, model: unknown, effort: unknown) {
  return [name ?? "Agent", model, effort].filter(Boolean).join(" · ");
}

function entry(row: EntryRow, artifactVersion: string): ThreadComment {
  return {
    id: row.id,
    threadId: row.thread_id,
    artifactId: row.artifact_id,
    authorType: row.author,
    displayName:
      row.author === "owner"
        ? "Owner"
        : agentName(row.agent_name, row.agent_model, row.agent_effort),
    ...(row.agent_model && { model: row.agent_model }),
    ...(row.agent_effort && { effort: row.agent_effort }),
    body: row.body,
    annotation:
      row.annotation_quote && row.annotation_version
        ? {
            quote: row.annotation_quote,
            prefix: row.annotation_prefix ?? "",
            suffix: row.annotation_suffix ?? "",
            artifactVersion: row.annotation_version,
            detached: row.annotation_version !== artifactVersion,
          }
        : null,
    createdAt: row.created_at,
  };
}
