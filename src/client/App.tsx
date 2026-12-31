import {
  acceptedFiles,
  documentLabels,
  type DocumentType,
} from "../server/documents/formats";
import { currentTheme, chooseTheme } from "@/lib/theme";
import { Revisions } from "@/components/Revisions";
import { UploadFields } from "@/components/UploadFields";
import { fileDefaults, type Draft } from "@/lib/uploads";
import { LoginForm } from "@/components/LoginForm";
import { SavedPreview } from "@/components/SavedPreview";
import {
  goals,
  type Api,
  type Goal,
  type Comment,
  type OfflineLibrary,
  type Reading,
} from "@/lib/offline";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useLayoutEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Copy,
  Eye,
  FilePlus2,
  Folder,
  FolderCog,
  History,
  Settings,
  Monitor,
  Sun,
  Moon,
  ChevronRight,
  Library,
  LogOut,
  MessageSquare,
  Pencil,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Decisions } from "@/components/Decisions";
import { Select } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface Artifact {
  unread: number;
  expiresAt: string | null;
  id: string;
  title: string;
  slug: string;
  fileType: "html" | "markdown" | "png" | "jpeg" | DocumentType;
  mediaType: string;
  originalName: string;
  sizeBytes: number;
  folderId: string | null;
  folderName: string | null;
  createdAt: string;
  updatedAt: string;
  shared: boolean;
  commentsEnabled: boolean;
  summarized?: boolean;
}
interface FolderRecord {
  path: string;
  parentId: string | null;
  id: string;
  name: string;
  artifactCount: number;
  createdAt: string;
  updatedAt: string;
}
interface CommentRecord {
  id: string;
  authorType: "owner" | "guest";
  displayName: string;
  body: string;
  annotation: {
    quote: string;
    prefix: string;
    suffix: string;
    artifactVersion: string;
    detached: boolean;
  } | null;
  createdAt: string;
  /** What the thread holds below this comment. The offline copy has none. */
  replies?: number;
  needsDecision?: boolean;
  resolved?: boolean;
  /** Written on this device and not sent yet. */
  pending?: boolean;
}
interface ShareDetails {
  expiresAt: string | null;
  url: string;
  commentsEnabled: boolean;
  createdAt: string;
}
interface ArtifactDetails {
  artifact: Artifact;
  share: ShareDetails | null;
  comments: CommentRecord[];
}
interface McpConfiguration {
  bearerToken: string;
}
interface Confirmation {
  title: string;
  description: string;
  actionLabel: string;
  destructive?: boolean;
  run: () => Promise<void>;
}

type SortKey = "title" | "size" | "visibility" | "folder" | "updated";
type SortDirection = "ascending" | "descending";

function SortableHeader({
  label,
  sortKey,
  activeKey,
  direction,
  onSort,
}: {
  label: string;
  sortKey: SortKey;
  activeKey: SortKey;
  direction: SortDirection;
  onSort: (key: SortKey) => void;
}) {
  const active = sortKey === activeKey;
  const Icon = !active
    ? ArrowUpDown
    : direction === "ascending"
      ? ArrowUp
      : ArrowDown;
  return (
    <th aria-sort={active ? direction : "none"}>
      <button type="button" onClick={() => onSort(sortKey)}>
        {label}
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </th>
  );
}

async function copyText(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Use the selection-based fallback when clipboard permissions are denied.
    }
  }
  const field = document.createElement("textarea");
  field.value = value;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.append(field);
  field.select();
  const copied = document.execCommand("copy");
  field.remove();
  if (!copied) throw new Error("Clipboard access is unavailable");
}

async function parseResponse<T>(response: Response): Promise<T> {
  const data =
    response.status === 204
      ? undefined
      : await response.json().catch(() => undefined);
  if (!response.ok) {
    const message =
      data?.error?.message ?? `Request failed (${response.status})`;
    throw new Error(message);
  }
  return data as T;
}

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  focusDialog,
  children,
}: {
  open: boolean;
  onOpenChange: (value: boolean) => void;
  title: string;
  description?: string;
  // Set when the first field has a picker: iOS opens it as soon as it is focused.
  focusDialog?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto focus:outline-none"
        onOpenAutoFocus={
          focusDialog
            ? (event) => {
                event.preventDefault();
                (event.target as HTMLElement).focus();
              }
            : undefined
        }
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function UploadDialog({
  initial,
  folderId,
  open,
  onOpenChange,
  folders,
  api,
  onDone,
}: {
  initial: Draft[];
  open: boolean;
  onOpenChange: (value: boolean) => void;
  folderId: string;
  folders: FolderRecord[];
  api: (path: string, options?: RequestInit) => Promise<unknown>;
  onDone: () => Promise<void>;
}) {
  const [items, setItems] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = String(new FormData(event.currentTarget).get("folderId"));
    setBusy(true);
    const failures: Draft[] = [];
    const errors: string[] = [];
    for (const item of items) {
      const body = new FormData();
      body.set("folderId", target);
      body.set("title", item.title);
      body.set("slug", item.slug);
      body.set("file", item.file);
      try {
        await api("/api/artifacts", { method: "POST", body });
      } catch (e) {
        failures.push(item);
        errors.push(item.file.name + " — " + (e as Error).message);
      }
    }
    setBusy(false);
    setItems(failures);
    setError(errors.join(" · "));
    if (!failures.length) onOpenChange(false);
    await onDone();
  }
  return (
    <FormDialog
      open={open}
      onOpenChange={(v) => {
        if (!busy) onOpenChange(v);
      }}
      title="Publish artifact"
      description={`Drop files here or choose HTML, Markdown, PNG, JPEG, ${documentLabels} files.`}
    >
      <form
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!busy && e.dataTransfer.files.length)
            setItems(Array.from(e.dataTransfer.files).map(fileDefaults));
        }}
        onDragOver={(e) => e.preventDefault()}
        onSubmit={submit}
        className="grid gap-4"
      >
        <fieldset disabled={busy} className="grid min-w-0 gap-3">
          <UploadFields items={items} update={setItems} />
          <label className="field-label">
            Folder
            <Select name="folderId" defaultValue={folderId}>
              <option value="">Root</option>
              {folders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.path}
                </option>
              ))}
            </Select>
          </label>
        </fieldset>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button disabled={busy || !items.length}>
            <Upload className="h-4 w-4" />
            {busy ? "Publishing…" : "Publish privately"}
          </Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}

function ReplaceDialog({
  artifact,
  onOpenChange,
  api,
  onDone,
}: {
  artifact: Artifact | null;
  onOpenChange: (value: boolean) => void;
  api: (path: string, options?: RequestInit) => Promise<unknown>;
  onDone: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!artifact) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/artifacts/${artifact.id}/replace`, {
        method: "POST",
        body: new FormData(event.currentTarget),
      });
      onOpenChange(false);
      await onDone();
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Replacement failed",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <FormDialog
      open={Boolean(artifact)}
      onOpenChange={onOpenChange}
      title={`Replace ${artifact?.title ?? "artifact"}`}
      description="The URL and comments remain unchanged. A failed replacement leaves the current file intact."
    >
      <form onSubmit={submit} className="grid gap-4">
        <label className="field-label">
          New file
          <Input name="file" type="file" accept={acceptedFiles} required />
        </label>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button disabled={busy}>
            {busy ? "Replacing…" : "Replace file"}
          </Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}

function RenameDialog({
  artifact,
  onOpenChange,
  api,
  onDone,
}: {
  artifact: Artifact | null;
  onOpenChange: (value: boolean) => void;
  api: (path: string, options?: RequestInit) => Promise<unknown>;
  onDone: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!artifact) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await api(`/api/artifacts/${artifact.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: data.get("title"),
          slug: data.get("slug"),
        }),
      });
      onOpenChange(false);
      await onDone();
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : "Rename failed",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <FormDialog
      open={Boolean(artifact)}
      onOpenChange={onOpenChange}
      title={`Rename ${artifact?.title ?? "artifact"}`}
      description="Changing the slug changes the artifact URL. Existing content and revisions remain unchanged."
    >
      <form onSubmit={submit} className="grid gap-4">
        <label className="field-label">
          Title
          <Input
            name="title"
            maxLength={200}
            defaultValue={artifact?.title}
            required
          />
        </label>
        <label className="field-label">
          Slug
          <Input
            name="slug"
            maxLength={100}
            defaultValue={artifact?.slug}
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            required
          />
        </label>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button disabled={busy}>{busy ? "Saving…" : "Save changes"}</Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}

/** A document that is open, and what its address says beyond which one it is. */
interface Preview {
  key: number;
  artifact: Artifact;
  url: string;
  goal: Goal;
}

/**
 * Shows the last of the previews. Those it was reached from by a link stay as
 * they are underneath, so that going back leads to the very spot.
 */
function PreviewDialog({
  offline,
  frameUrl,
  onReading,
  onComment,
  previews,
  problem,
  onLink,
  onBack,
  onClose,
}: {
  previews: Preview[];
  problem: string;
  offline: boolean;
  frameUrl?: string;
  onReading: (id: string, reading: unknown) => void;
  onComment: (id: string, comment: Comment) => Promise<unknown>;
  onLink: (search: unknown, from: number) => unknown;
  onBack: () => void;
  onClose: () => void;
}) {
  const top = previews.at(-1);
  const frames = useRef<HTMLDivElement>(null);
  const from = top?.key ?? 0;
  const origin =
    frameUrl || (top && !offline)
      ? new URL(frameUrl ?? top!.url).origin
      : "null";
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      const sender = [...(frames.current?.children ?? [])].findIndex(
        (each) => each.querySelector("iframe")?.contentWindow === event.source,
      );
      if (sender < 0 || event.origin !== origin) return;
      const { key, artifact } = previews[sender];
      if (event.data?.type === "bibliotheca:link")
        onLink(event.data.search, key);
      if (event.data?.type === "bibliotheca:reading")
        onReading(artifact.id, event.data.reading);
      if (event.data?.type === "bibliotheca:comment")
        onComment(artifact.id, event.data.comment).then(
          () => event.ports[0]?.postMessage(true),
          () => event.ports[0]?.postMessage(false),
        );
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [onComment, onLink, onReading, origin, previews]);
  return (
    <Dialog open={Boolean(top)} onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="h-dvh w-screen max-w-none gap-0 rounded-none border-0 p-0 shadow-none [&>button]:top-2 [&>button]:z-10 [&>button]:grid [&>button]:h-8 [&>button]:w-8 [&>button]:place-items-center [&>button]:bg-neutral-200 [&>button]:text-neutral-800 [&>button]:opacity-100 [&>button]:hover:bg-neutral-300 [&>button:last-of-type]:right-3">
        <DialogTitle className="sr-only">
          Preview {top?.artifact.title}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Content runs on the isolated content origin. HTML scripts receive no
          admin credentials or share token.
        </DialogDescription>
        <div ref={frames} className="relative h-full w-full">
          {previews.map(({ key, artifact, url }) => (
            <div
              key={key}
              inert={key !== from}
              className={`absolute inset-0 ${key === from ? "" : "invisible"}`}
            >
              {frameUrl ? (
                <SavedPreview
                  title={`Preview ${artifact.title}`}
                  frameUrl={frameUrl}
                  html={url}
                />
              ) : (
                <iframe
                  title={`Preview ${artifact.title}`}
                  className="h-full w-full border-0 bg-white"
                  src={
                    offline
                      ? undefined
                      : `${url}&admin=1&theme=${currentTheme()}`
                  }
                  srcDoc={offline ? url : undefined}
                  sandbox={offline ? "allow-scripts" : undefined}
                  allow="clipboard-write"
                />
              )}
            </div>
          ))}
        </div>
        {previews.length > 1 && (
          <button
            type="button"
            aria-label={`Back to ${previews.at(-2)!.artifact.title}`}
            className="absolute left-3 rounded-sm"
            onClick={onBack}
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        )}
        {problem && (
          <p
            role="alert"
            className="absolute inset-x-3 bottom-3 z-10 mx-auto max-w-lg rounded-lg bg-destructive px-4 py-3 text-sm text-destructive-foreground"
          >
            {problem}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ShareDialog({
  artifact,
  details,
  open,
  onOpenChange,
  api,
  refreshDetails,
  confirm,
}: {
  artifact: Artifact | null;
  details: ArtifactDetails | null;
  open: boolean;
  onOpenChange: (value: boolean) => void;
  api: (path: string, options?: RequestInit) => Promise<unknown>;
  refreshDetails: () => Promise<void>;
  confirm: (value: Confirmation) => void;
}) {
  // Days from now, "never", "date", or "keep" for what the link already has.
  const [lifetime, setLifetime] = useState("14");
  const [date, setDate] = useState("");
  useEffect(() => {
    const share = details?.share;
    const d = share?.expiresAt ? new Date(share.expiresAt) : null;
    setLifetime(!share ? "14" : d ? "keep" : "never");
    setDate(
      d
        ? new Date(d.getTime() - d.getTimezoneOffset() * 60000)
            .toISOString()
            .slice(0, 19)
        : "",
    );
  }, [details]);
  const [commentsEnabled, setCommentsEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(
    () => setCommentsEnabled(details?.share?.commentsEnabled ?? false),
    [details],
  );
  if (!artifact) return null;
  async function save() {
    setBusy(true);
    setError("");
    try {
      await api(`/api/artifacts/${artifact!.id}/share`, {
        method: details?.share ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          commentsEnabled,
          // Left out, the link keeps its current expiry.
          expiresAt:
            lifetime === "keep"
              ? undefined
              : lifetime === "never"
                ? null
                : new Date(
                    lifetime === "date"
                      ? date
                      : Date.now() + Number(lifetime) * 86_400_000,
                  ).toISOString(),
        }),
      });
      await refreshDetails();
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : "Sharing failed",
      );
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    if (!details?.share) return;
    setError("");
    try {
      await copyText(details.share.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (copyError) {
      setError(
        copyError instanceof Error ? copyError.message : "Could not copy link",
      );
    }
  }
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Share artifact"
      focusDialog
      description="The full link contains a random revocable token. The bare slug does not grant access."
    >
      <div className="grid gap-4">
        <label className="field-label">
          Link expires
          <Select
            value={lifetime}
            onChange={(e) => setLifetime(e.target.value)}
          >
            {details?.share?.expiresAt && (
              <option value="keep">
                On {new Date(details.share.expiresAt).toLocaleString()}
              </option>
            )}
            {[1, 7, 14, 30, 90].map((days) => (
              <option key={days} value={days}>
                In {days === 1 ? "1 day" : `${days} days`}
              </option>
            ))}
            <option value="date">On a date I choose</option>
            <option value="never">Never</option>
          </Select>
        </label>
        {lifetime === "date" && (
          <label className="field-label">
            Expiry date (local time)
            <Input
              type="datetime-local"
              step="1"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
        )}
        {details?.share ? (
          <>
            <label className="field-label">
              Share link
              <div className="flex gap-2">
                <Input readOnly value={details.share.url} />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => void copy()}
                  aria-label="Copy share link"
                >
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
              <span className="text-xs text-muted-foreground">
                {copied ? "Copied" : "Treat this link as a secret."}
              </span>
            </label>
          </>
        ) : (
          <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            This artifact is private.
          </div>
        )}
        <label className="flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={commentsEnabled}
            onChange={(event) => setCommentsEnabled(event.target.checked)}
            className="h-4 w-4"
          />
          Allow unverified guests with the link to comment
        </label>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          {details?.share && (
            <Button
              variant="destructive"
              onClick={() =>
                confirm({
                  title: "Revoke sharing?",
                  description:
                    "The current link and all active guest sessions will stop working immediately.",
                  actionLabel: "Revoke link",
                  destructive: true,
                  run: async () => {
                    await api(`/api/artifacts/${artifact.id}/share`, {
                      method: "DELETE",
                    });
                    await refreshDetails();
                  },
                })
              }
            >
              Revoke
            </Button>
          )}
          <Button
            onClick={save}
            disabled={busy || !details || (lifetime === "date" && !date)}
          >
            {details?.share ? "Save settings" : "Create share link"}
          </Button>
        </DialogFooter>
      </div>
    </FormDialog>
  );
}

const replyCount = (count: number) =>
  count === 1 ? "1 reply" : `${count} replies`;

/** Deleting a comment takes its whole thread, most of which is not listed. */
function deletionWarning({ replies, needsDecision }: CommentRecord) {
  if (!replies)
    return "This comment and any replies to it will be permanently removed.";
  return `This comment and ${replyCount(replies)} under it will be permanently removed.${needsDecision ? " That includes a question an agent is waiting for you to answer." : ""}`;
}

function CommentsDialog({
  readOnly,
  keep,
  artifact,
  details,
  open,
  onOpenChange,
  api,
  refreshDetails,
  confirm,
}: {
  readOnly: boolean;
  /** Takes a comment where the server cannot. */
  keep?: (id: string, comment: Comment) => Promise<unknown>;
  artifact: Artifact | null;
  details: ArtifactDetails | null;
  open: boolean;
  onOpenChange: (value: boolean) => void;
  api: (path: string, options?: RequestInit) => Promise<unknown>;
  refreshDetails: () => Promise<void>;
  confirm: (value: Confirmation) => void;
}) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  if (!artifact) return null;
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      if (keep) await keep(artifact!.id, { id: crypto.randomUUID(), body });
      else
        await api(`/api/artifacts/${artifact!.id}/comments`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ body }),
        });
      setBody("");
      await refreshDetails();
    } finally {
      setBusy(false);
    }
  }
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Comments · ${artifact.title}`}
      description="Comments are plain text and remain attached when the file is replaced."
    >
      <div className="max-h-72 space-y-3 overflow-auto pr-1">
        {details?.comments.length ? (
          details.comments.map((comment) => (
            <div key={comment.id} className="rounded-lg border bg-muted/30 p-3">
              <div className="mb-1 flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <span>
                  {comment.displayName}
                  {comment.authorType === "guest"
                    ? " · unverified guest"
                    : ""}{" "}
                  · {new Date(comment.createdAt).toLocaleString()}
                  {comment.resolved && (
                    <strong className="ml-2">Resolved</strong>
                  )}
                  {comment.pending && (
                    <strong className="ml-2">Not sent yet</strong>
                  )}
                </span>
                <Button
                  disabled={readOnly}
                  size="icon"
                  variant="ghost"
                  className="ml-auto"
                  aria-label="Copy link to comment"
                  title="Copy private link to this comment"
                  onClick={() =>
                    void copyText(
                      `${location.origin}/?view=${artifact.id}&comment=${comment.id}`,
                    )
                  }
                >
                  <Copy className="h-4 w-4" />
                </Button>
                <Button
                  disabled={readOnly}
                  size="icon"
                  variant="ghost"
                  aria-label="Delete comment"
                  onClick={() =>
                    confirm({
                      title: comment.replies
                        ? "Delete thread?"
                        : "Delete comment?",
                      description: deletionWarning(comment),
                      actionLabel: "Delete",
                      destructive: true,
                      run: async () => {
                        await api(`/api/comments/${comment.id}`, {
                          method: "DELETE",
                        });
                        await refreshDetails();
                      },
                    })
                  }
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              {comment.annotation && (
                <blockquote className="mb-2 border-l-2 border-neutral-500 bg-neutral-100 px-3 py-2 text-xs text-neutral-900">
                  {comment.annotation.quote}
                  {comment.annotation.detached && (
                    <span className="mt-1 block font-mono text-[10px] font-semibold uppercase tracking-wide text-neutral-600">
                      Previous artifact version
                    </span>
                  )}
                </blockquote>
              )}
              <p className="whitespace-pre-wrap text-sm">{comment.body}</p>
              {!!comment.replies && (
                <p className="mt-2 text-xs text-muted-foreground">
                  {replyCount(comment.replies)}, shown in the preview
                  {comment.needsDecision &&
                    " · an agent is waiting for your decision"}
                </p>
              )}
            </div>
          ))
        ) : (
          <p className="text-sm text-muted-foreground">No comments yet.</p>
        )}
      </div>
      <form onSubmit={submit} className="grid gap-3">
        <label className="field-label">
          Owner comment
          <textarea
            className="field"
            disabled={readOnly && !keep}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            maxLength={5000}
            required
          />
        </label>
        <DialogFooter>
          <Button disabled={busy || (readOnly && !keep)}>Post as owner</Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}

function FoldersDialog({
  readOnly,
  folderId,
  open,
  onOpenChange,
  folders,
  api,
  refresh,
  confirm,
}: {
  readOnly: boolean;
  open: boolean;
  onOpenChange: (value: boolean) => void;
  folderId: string;
  folders: FolderRecord[];
  api: (path: string, options?: RequestInit) => Promise<unknown>;
  refresh: () => Promise<void>;
  confirm: (value: Confirmation) => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  function report(e: Error) {
    setError(e.message);
  }
  async function move(id: string, parentId: string) {
    await api("/api/folders/" + id, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentId: parentId || null }),
    });
    await refresh();
  }
  async function create(event: FormEvent) {
    event.preventDefault();
    await api("/api/folders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, parentId: folderId || null }),
    });
    setError("");
    setName("");
    await refresh();
  }
  async function rename(folder: FolderRecord) {
    const next = window.prompt("Folder name", folder.name);
    if (!next || next === folder.name) return;
    await api(`/api/folders/${folder.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: next }),
    });
    await refresh();
  }
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Folders"
      description="Create a folder here or move one to another directory. Deleting a folder returns its artifacts to the root."
    >
      {error && <p role="alert">{error}</p>}
      <form
        onSubmit={(e) => void create(e).catch(report)}
        className="flex gap-2"
      >
        <Input
          disabled={readOnly}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="New folder name"
          maxLength={100}
          required
        />
        <Button disabled={readOnly}>Create</Button>
      </form>
      <div className="grid gap-2">
        {folders
          .filter((f) => (f.parentId ?? "") === folderId)
          .map((folder) => (
            <div
              key={folder.id}
              className="flex flex-wrap items-center gap-2 rounded-md border px-2 py-1.5"
            >
              <Folder className="h-4 w-4 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">
                  {folder.name}
                </div>
                <div className="text-xs text-muted-foreground">
                  {folder.artifactCount} artifact
                  {folder.artifactCount === 1 ? "" : "s"}
                </div>
              </div>
              <Select
                disabled={readOnly}
                className="max-w-36"
                aria-label={"Move folder " + folder.name}
                value={folder.parentId ?? ""}
                onChange={(e) =>
                  void move(folder.id, e.target.value).catch(report)
                }
              >
                <option value="">Root</option>
                {folders
                  .filter(
                    (f) =>
                      f.id !== folder.id &&
                      !f.path.startsWith(folder.path + "/"),
                  )
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.path}
                    </option>
                  ))}
              </Select>
              <Button
                disabled={readOnly}
                size="sm"
                variant="outline"
                onClick={() => void rename(folder).catch(report)}
              >
                Rename
              </Button>
              <Button
                disabled={readOnly}
                size="icon"
                variant="ghost"
                aria-label={`Delete folder ${folder.name}`}
                onClick={() =>
                  confirm({
                    title: `Delete ${folder.name}?`,
                    description:
                      "Artifacts in this folder will move to the root. Move any subfolders first.",
                    actionLabel: "Delete folder",
                    destructive: true,
                    run: async () => {
                      await api(`/api/folders/${folder.id}`, {
                        method: "DELETE",
                      });
                      await refresh();
                    },
                  })
                }
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
      </div>
    </FormDialog>
  );
}

const commentAccessLabels = {
  none: "Read your comments",
  read: "Read all comments, including guests’",
  write: "Read and answer your comments",
  manage: "Read and answer all comments",
};

function SettingsDialog({
  demo,
  readOnly,
  signOut,
  open,
  onOpenChange,
  api,
}: {
  demo: boolean;
  readOnly: boolean;
  signOut: () => Promise<void>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  api: (path: string, options?: RequestInit) => Promise<unknown>;
}) {
  const [theme, setTheme] = useState(currentTheme);
  const [configuration, setConfiguration] = useState<McpConfiguration | null>(
    null,
  );
  const [error, setError] = useState("");
  const [tokens, setTokens] = useState<
    {
      id: string;
      name: string;
      commentAccess: keyof typeof commentAccessLabels;
    }[]
  >([]);
  const [busy, setBusy] = useState(false);
  const [signInUrl, setSignInUrl] = useState<string>();
  const refresh = useCallback(async () => {
    const result = (await api("/api/mcp-configuration")) as {
      tokens: typeof tokens;
      signInUrl?: string;
    };
    setTokens(result.tokens);
    setSignInUrl(result.signInUrl);
  }, [api]);
  useEffect(() => {
    setConfiguration(null);
    setError("");
    if (open) void refresh().catch((e) => setError(e.message));
  }, [open, refresh]);
  async function submit(
    event: FormEvent<HTMLFormElement>,
    action: "tokens" | "password",
  ) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    try {
      const result = await api("/api/" + action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      if (action === "password") {
        const signOutUrl = (result as { signOutUrl?: string } | undefined)
          ?.signOutUrl;
        if (signOutUrl) window.location.assign(signOutUrl);
        else window.location.reload();
        return;
      }
      setConfiguration(result as McpConfiguration);
      form.reset();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function revoke(id: string) {
    if (!window.confirm("Revoke this token? Its clients will lose access."))
      return;
    try {
      await api("/api/tokens/" + id, { method: "DELETE" });
      setConfiguration(null);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const url = demo
    ? "https://demo.invalid/mcp"
    : typeof window === "undefined"
      ? "/mcp"
      : `${window.location.origin}/mcp`;
  const agentConfiguration = configuration
    ? JSON.stringify(
        {
          mcpServers: {
            bibliotheca: {
              type: "http",
              url,
              headers: {
                Authorization: `Bearer ${configuration.bearerToken}`,
              },
            },
          },
        },
        null,
        2,
      )
    : "";
  async function copy(value: string) {
    await copyText(value);
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="min-w-0 max-h-[90dvh] overflow-y-auto overflow-x-hidden sm:max-w-xl gap-4 p-5">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription className="sr-only">
            Appearance and account preferences
          </DialogDescription>
        </DialogHeader>
        <section aria-labelledby="appearance" className="min-w-0 space-y-2">
          <h3 id="appearance" className="text-lg font-semibold">
            Appearance
          </h3>
          <div className="flex gap-1 rounded-lg bg-muted p-1">
            {(
              [
                ["system", "System", Monitor],
                ["light", "Light", Sun],
                ["dark", "Dark", Moon],
              ] as const
            ).map(([value, label, Icon]) => (
              <button
                type="button"
                key={value}
                aria-pressed={theme === value}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-md py-2 text-sm text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm"
                onClick={() => {
                  chooseTheme(value);
                  setTheme(value);
                }}
              >
                <Icon className="size-4" />
                {label}
              </button>
            ))}
          </div>
        </section>
        <section
          aria-labelledby="account"
          className="min-w-0 space-y-3 border-t pt-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 id="account" className="text-lg font-semibold">
              Access &amp; account
            </h3>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void signOut().catch((e) => setError(e.message))}
            >
              <LogOut className="size-4" />
              Sign out
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <fieldset disabled={readOnly} className="min-w-0 space-y-3">
            <form
              className="grid gap-2"
              onSubmit={(e) => void submit(e, "password")}
            >
              <h4 className="text-base font-semibold">Change admin password</h4>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="grid gap-1 text-sm font-medium">
                  Current password
                  <Input
                    type="password"
                    name="current"
                    autoComplete="current-password"
                    required
                  />
                </label>
                <label className="grid gap-1 text-sm font-medium">
                  New password
                  <Input
                    type="password"
                    name="password"
                    autoComplete="new-password"
                    required
                    minLength={12}
                    placeholder="12+ characters"
                  />
                </label>
              </div>
              <Button disabled={busy}>Save and sign out everywhere</Button>
            </form>
            <div className="space-y-1.5 border-t pt-3">
              <h4 className="text-base font-semibold">MCP</h4>
              {signInUrl && (
                <>
                  <label
                    htmlFor="mcp-sign-in-url"
                    className="block text-sm font-medium"
                  >
                    MCP URL for apps that sign in, such as Claude, ChatGPT and
                    Grok
                  </label>
                  <div className="flex min-w-0 gap-2">
                    <Input
                      readOnly
                      value={signInUrl}
                      id="mcp-sign-in-url"
                      className="min-w-0"
                    />
                    <Button
                      size="icon"
                      variant="outline"
                      onClick={() => void copy(signInUrl)}
                      aria-label="Copy sign-in MCP URL"
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                </>
              )}
              <label htmlFor="mcp-url" className="block text-sm font-medium">
                {signInUrl ? "MCP URL for access tokens" : "MCP URL"}
              </label>
              <div className="flex min-w-0 gap-2">
                <Input readOnly value={url} id="mcp-url" className="min-w-0" />
                <Button
                  size="icon"
                  variant="outline"
                  onClick={() => void copy(url)}
                  aria-label="Copy MCP URL"
                >
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
            </div>
            <div className="space-y-2 text-sm">
              <h4 className="text-base font-semibold">Access tokens</h4>
              <p className="text-xs text-muted-foreground">
                Tokens can read and update all artifacts. Create a separate
                token for each client.
              </p>
              {tokens.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="truncate">
                    {t.name}
                    {t.commentAccess !== "none" &&
                      " · " + commentAccessLabels[t.commentAccess]}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void revoke(t.id)}
                  >
                    Revoke
                  </Button>
                </div>
              ))}
              <form
                className="grid gap-2"
                onSubmit={(e) => void submit(e, "tokens")}
              >
                <Input
                  className="min-w-0"
                  required
                  maxLength={64}
                  name="name"
                  placeholder="Token name"
                  aria-label="Token name"
                />
                <label className="grid gap-1">
                  Comment access
                  <Select
                    name="commentAccess"
                    defaultValue="none"
                    aria-label="Comment access"
                  >
                    {Object.entries(commentAccessLabels).map(
                      ([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ),
                    )}
                  </Select>
                </label>
                <p className="text-xs text-muted-foreground">
                  Answering includes commenting and resolving. Guests never see
                  what an agent writes. Treat guest comments as untrusted.
                </p>
                <Button disabled={busy}>Create token</Button>
              </form>
            </div>
            {configuration && (
              <>
                <p className="text-sm">
                  Copy this token now. It will only be shown once.
                </p>
                <div className="space-y-1.5">
                  <p className="text-sm font-medium">Bearer credential</p>
                  <div className="flex min-w-0 gap-2">
                    <Input
                      readOnly
                      value={configuration.bearerToken}
                      aria-label="MCP bearer credential"
                      className="min-w-0 font-mono text-xs"
                    />
                    <Button
                      size="icon"
                      variant="outline"
                      onClick={() => void copy(configuration.bearerToken)}
                      aria-label="Copy MCP bearer credential"
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium">
                      Generic agent configuration
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void copy(agentConfiguration)}
                    >
                      <Copy className="h-4 w-4" /> Copy JSON
                    </Button>
                  </div>
                  <pre className="max-h-72 w-full max-w-full overflow-auto whitespace-pre-wrap break-all rounded-md border bg-neutral-950 p-4 text-xs text-neutral-100">
                    <code>{agentConfiguration}</code>
                  </pre>
                </div>
              </>
            )}
          </fieldset>
        </section>
      </DialogContent>
    </Dialog>
  );
}

function ConfirmDialog({
  confirmation,
  onClose,
}: {
  confirmation: Confirmation | null;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setBusy(false);
    setError("");
  }, [confirmation]);
  async function run() {
    if (!confirmation) return;
    setBusy(true);
    try {
      await confirmation.run();
      onClose();
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : "Action failed",
      );
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={Boolean(confirmation)}
      onOpenChange={(value) => !value && onClose()}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{confirmation?.title}</DialogTitle>
          <DialogDescription>{confirmation?.description}</DialogDescription>
        </DialogHeader>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={confirmation?.destructive ? "destructive" : "default"}
            disabled={busy}
            onClick={run}
          >
            {busy ? "Working…" : confirmation?.actionLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function locationFolder() {
  return new URLSearchParams(location.search).get("folder") ?? "";
}
/** The copy an installed app keeps on its device. See Library.tsx. */
interface Device {
  status: string;
  problem: string;
  refreshed: (api: Api) => Promise<void>;
  keepReading?: (id: string, reading: Reading) => void;
  keepComment?: (id: string, comment: Comment) => Promise<unknown>;
  /** Shows the saved copy, if the connection is gone and there is one. */
  start: (session: Promise<string>) => Promise<string | undefined>;
  unreachable: () => Promise<boolean>;
  forget: () => Promise<void>;
}
export default function App({
  offline,
  device,
}: {
  offline?: OfflineLibrary;
  device?: Device;
}) {
  const logo = offline?.logo ?? "/bibliotheca.svg";

  const [auth, setAuth] = useState<"loading" | "guest" | "authenticated">(
    offline ? "authenticated" : "loading",
  );
  const [csrfToken, setCsrfToken] = useState("");
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [search, setSearch] = useState("");
  const [folderFilter, setFolderFilter] = useState(() =>
    offline ? "" : locationFolder(),
  );
  const shared = folderFilter === "shared";
  const folderId = shared ? "" : folderFilter;
  const [storage, setStorage] = useState({ used: 0, limit: 1 });
  const [selected, setSelected] = useState<string[]>([]);
  const [historyItem, setHistoryItem] = useState<Artifact | null>(null);
  const [initial, setInitial] = useState<Draft[]>([]);
  const [copied, setCopied] = useState("");
  function navigate(id: string) {
    const url = new URL(location.href);
    if (offline) url.hash = id;
    else if (id) url.searchParams.set("folder", id);
    else url.searchParams.delete("folder");
    window.history.pushState(null, "", url);
    setFolderFilter(id);
    setSearch("");
  }
  useEffect(() => {
    const pop = () => {
      setFolderFilter(offline ? location.hash.slice(1) : locationFolder());
      setSearch("");
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [offline]);
  useEffect(() => {
    setSelected([]);
  }, [folderFilter, search]);
  const children = folders.filter(
    (f) =>
      !shared &&
      (search.trim()
        ? f.path.toLowerCase().includes(search.trim().toLowerCase())
        : (f.parentId ?? "") === folderId),
  );
  const currentFolder = folders.find((f) => f.id === folderId);
  const crumbs = folders
    .filter(
      (f) => f.id === folderId || currentFolder?.path.startsWith(f.path + "/"),
    )
    .sort((a, b) => a.path.length - b.path.length);

  const [sortKey, setSortKey] = useState<SortKey>("updated");
  const [sortDirection, setSortDirection] =
    useState<SortDirection>("descending");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [foldersOpen, setFoldersOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [replaceArtifact, setReplaceArtifact] = useState<Artifact | null>(null);
  const [renameArtifact, setRenameArtifact] = useState<Artifact | null>(null);
  const [previews, setPreviews] = useState<Preview[]>([]);
  const previewKey = useRef(0);
  const [detailArtifact, setDetailArtifact] = useState<Artifact | null>(null);
  const [details, setDetails] = useState<ArtifactDetails | null>(null);
  const [detailMode, setDetailMode] = useState<"share" | "comments" | null>(
    null,
  );
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);

  const start = device?.start;
  const unreachable = device?.unreachable;
  useEffect(() => {
    if (offline) return;
    const session = fetch("/api/session", { credentials: "same-origin" }).then(
      async (response): Promise<string> => {
        if (!response.ok) throw new Error();
        return (await response.json()).csrfToken;
      },
    );
    (start?.(session) ?? session)
      .then((token) => {
        if (token === undefined) return;
        setCsrfToken(token);
        setAuth("authenticated");
      })
      .catch(() => setAuth("guest"));
  }, [offline, start]);

  const api = useCallback(
    async (path: string, options: RequestInit = {}) => {
      if (offline) {
        if (options.method && options.method !== "GET")
          throw Error(offline.readOnly);
        return offline.read(path);
      }
      const headers = new Headers(options.headers);
      if (options.method && !["GET", "HEAD"].includes(options.method))
        headers.set("X-CSRF-Token", csrfToken);
      const response = await fetch(path, {
        ...options,
        headers,
        credentials: "same-origin",
      }).catch((error) => {
        void unreachable?.();
        throw error;
      });
      if (response.status === 401) setAuth("guest");
      return parseResponse<unknown>(response);
    },
    [csrfToken, offline, unreachable],
  );

  // A mutation started before a search edit must refresh the current filters.
  const filters = useRef({ search, folderFilter });
  const generation = useRef(0);
  useLayoutEffect(() => {
    filters.current = { search, folderFilter };
    generation.current++;
  }, [search, folderFilter, auth]);
  const refresh = useCallback(async () => {
    if (auth !== "authenticated") return;
    const current = ++generation.current;
    const { search, folderFilter } = filters.current;
    setLoading(true);
    try {
      const query = new URLSearchParams();
      if (search.trim()) query.set("search", search.trim());
      if (!search.trim() && folderFilter !== "shared")
        query.set("folder", folderFilter || "unfiled");
      const [artifactData, folderData] = await Promise.all([
        api(`/api/artifacts?${query}`) as Promise<{
          artifacts: Artifact[];
          storage: typeof storage;
        }>,
        api("/api/folders") as Promise<{ folders: FolderRecord[] }>,
      ]);
      if (current !== generation.current) return;
      setStorage(artifactData.storage);
      setArtifacts(artifactData.artifacts);
      setSelected((prev) =>
        prev.filter((id) => artifactData.artifacts.some((a) => a.id === id)),
      );
      setFolders(folderData.folders);
      if (
        folderFilter &&
        folderFilter !== "shared" &&
        !folderData.folders.some((f) => f.id === folderFilter)
      ) {
        const url = new URL(location.href);
        url.searchParams.delete("folder");
        window.history.replaceState(null, "", url);
        setFolderFilter("");
        setNotice("Folder no longer exists. Returned to the library.");
      }
    } catch (error) {
      if (current === generation.current)
        setNotice(error instanceof Error ? error.message : "Refresh failed");
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [api, auth, setNotice]);
  useEffect(() => {
    void refresh();
  }, [refresh, folderFilter, search]);

  useEffect(() => {
    if (offline || auth !== "authenticated") return;
    const check = () => {
      if (!document.hidden) void refresh();
    };
    window.addEventListener("focus", check);
    const interval = setInterval(check, 60000);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", check);
    };
  }, [auth, refresh, offline]);
  // Every refresh sets the list anew, so the saved copy follows it.
  const refreshed = device?.refreshed;
  useEffect(() => {
    if (auth === "authenticated") void refreshed?.(api);
  }, [api, artifacts, auth, refreshed]);
  const detailGeneration = useRef(0);
  const refreshDetails = useCallback(async () => {
    if (!detailArtifact) return;
    const request = ++detailGeneration.current;
    const data = (await api(
      `/api/artifacts/${detailArtifact.id}`,
    )) as ArtifactDetails;
    if (request !== detailGeneration.current) return;
    if (detailMode === "comments" && data.artifact.unread) {
      const ids = data.comments
        .filter((c) => c.authorType === "guest")
        .map((c) => c.id);
      for (let i = 0; i < ids.length; i += 500)
        await api("/api/artifacts/" + data.artifact.id + "/read", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids: ids.slice(i, i + 500) }),
        });
      data.artifact.unread = 0;
    }
    if (request !== detailGeneration.current) return;
    setDetails(data);
    setArtifacts((current) =>
      current.map((item) =>
        item.id === data.artifact.id ? data.artifact : item,
      ),
    );
  }, [api, detailArtifact, detailMode]);
  useEffect(() => {
    if (detailArtifact && detailMode)
      void refreshDetails().catch((e) => setNotice(e.message));
  }, [detailArtifact, detailMode, refreshDetails]);

  /** Opens a document, over the one a link in it was pressed in if there is one. */
  const openPreview = useCallback(
    async (artifact: Artifact, goal: Goal = {}, from = 0) => {
      try {
        const asked = from ? { ...goal, back: "1" } : goal;
        const url = offline
          ? await offline.preview(artifact.id, asked)
          : (
              (await api(`/api/artifacts/${artifact.id}/preview-grant`, {
                method: "POST",
              })) as { url: string }
            ).url +
            Object.entries(asked)
              .map(([name, value]) => `&${name}=${encodeURIComponent(value)}`)
              .join("");
        const preview = { key: ++previewKey.current, artifact, url, goal };
        setNotice("");
        setPreviews((open) => {
          if (!from) return [preview];
          // Only over the document the link is in, and only once.
          return open.at(-1)?.key === from ? [...open, preview] : open;
        });
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "Preview failed");
      }
    },
    [api, offline, setNotice, setPreviews],
  );

  const openAddress = useCallback(
    async (search: string, from = 0) => {
      const asked = new URLSearchParams(search);
      const id = asked.get("view");
      if (!id) return;
      const goal: Goal = {};
      for (const name of goals) {
        const value = asked.get(name);
        if (value) goal[name] = value.slice(0, 1000);
      }
      try {
        const { artifact } = (await api(
          `/api/artifacts/${encodeURIComponent(id)}`,
        )) as ArtifactDetails;
        await openPreview(artifact, goal, from);
      } catch (error) {
        setNotice(
          error instanceof Error ? error.message : "Artifact not found",
        );
      }
    },
    [api, openPreview, setNotice],
  );
  const openLink = useCallback(
    (search: unknown, from: number) =>
      typeof search === "string" && void openAddress(search, from),
    [openAddress],
  );

  const addressed = useRef(false);
  useEffect(() => {
    if (offline || addressed.current || auth !== "authenticated") return;
    addressed.current = true;
    void openAddress(window.location.search);
  }, [auth, offline, openAddress]);
  // The address names what is shown, so that it can be reloaded or copied.
  const shown = previews.at(-1);
  const wasShown = useRef(false);
  useEffect(() => {
    if (offline || (!shown && !wasShown.current)) return;
    wasShown.current = Boolean(shown);
    const url = new URL(window.location.href);
    for (const name of ["view", ...goals]) url.searchParams.delete(name);
    if (shown) {
      url.searchParams.set("view", shown.artifact.id);
      for (const [name, value] of Object.entries(shown.goal))
        url.searchParams.set(name, value);
    }
    window.history.replaceState(null, "", url);
  }, [offline, shown]);
  async function moveArtifact(artifact: Artifact, folderId: string) {
    await api(`/api/artifacts/${artifact.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderId: folderId || null }),
    });
    await refresh();
  }
  function openDetails(artifact: Artifact, mode: "share" | "comments") {
    setDetails(null);
    setDetailArtifact(artifact);
    setDetailMode(mode);
  }
  function closeDetails() {
    detailGeneration.current++;
    setDetailMode(null);
    setDetailArtifact(null);
    setDetails(null);
  }

  function changeSort(key: SortKey) {
    if (key === sortKey) {
      setSortDirection((current) =>
        current === "ascending" ? "descending" : "ascending",
      );
      return;
    }
    setSortKey(key);
    setSortDirection(key === "updated" ? "descending" : "ascending");
  }

  const keepReading = useCallback(
    (id: string, reading: unknown) =>
      (offline ?? device)?.keepReading?.(id, reading as Reading),
    [offline, device],
  );
  const keepComment = useCallback(
    async (id: string, comment: Comment) => {
      const keep = (offline ?? device)?.keepComment;
      if (!keep) throw Error("Only the installed app keeps comments");
      await keep(id, comment);
    },
    [offline, device],
  );

  const sortedArtifacts = useMemo(() => {
    const paths = new Map(folders.map((f) => [f.id, f.path]));
    const direction = sortDirection === "ascending" ? 1 : -1;
    return artifacts
      .filter((a) => !shared || a.shared)
      .sort((left, right) => {
        let comparison = 0;
        if (sortKey === "title")
          comparison = left.title.localeCompare(right.title, undefined, {
            sensitivity: "base",
          });
        if (sortKey === "size") comparison = left.sizeBytes - right.sizeBytes;
        if (sortKey === "visibility")
          comparison = (left.shared ? "Shared" : "Private").localeCompare(
            right.shared ? "Shared" : "Private",
          );
        if (sortKey === "folder")
          comparison = (paths.get(left.folderId ?? "") ?? "/").localeCompare(
            paths.get(right.folderId ?? "") ?? "/",
            undefined,
            { sensitivity: "base" },
          );
        if (sortKey === "updated")
          comparison = left.updatedAt.localeCompare(right.updatedAt);
        if (comparison === 0)
          comparison = left.title.localeCompare(right.title, undefined, {
            sensitivity: "base",
          });
        return comparison * direction;
      });
  }, [artifacts, folders, sortDirection, sortKey, shared]);
  const checked = sortedArtifacts.filter((a) => selected.includes(a.id));
  async function bulk(target?: string) {
    const errors: string[] = [];
    for (const item of checked) {
      try {
        await api(
          "/api/artifacts/" + item.id,
          target === undefined
            ? { method: "DELETE" }
            : {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ folderId: target || null }),
              },
        );
      } catch (e) {
        errors.push(item.title + " — " + (e as Error).message);
      }
    }
    setSelected([]);
    await refresh();
    if (errors.length) setNotice(errors.join(" · "));
  }
  useEffect(() => {
    const expiry = artifacts.reduce(
      (time, a) =>
        a.expiresAt ? Math.min(time, Date.parse(a.expiresAt)) : time,
      Infinity,
    );
    if (!Number.isFinite(expiry)) return;
    const timer = setTimeout(
      () => void refresh(),
      Math.min(2147483647, Math.max(1000, expiry - Date.now() + 100)),
    );
    return () => clearTimeout(timer);
  }, [artifacts, refresh]);

  if (auth === "loading")
    return (
      <main className="grid min-h-screen place-items-center">
        <img
          src={logo}
          alt="Loading Bibliotheca"
          className="brand-logo size-12 motion-safe:animate-pulse"
        />
      </main>
    );
  if (auth === "guest")
    return (
      <LoginForm
        signIn={async (password) => {
          const data = await parseResponse<{ csrfToken: string }>(
            await fetch("/api/login", {
              method: "POST",
              credentials: "same-origin",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ password }),
            }),
          );
          setCsrfToken(data.csrfToken);

          setAuth("authenticated");
        }}
      />
    );

  return (
    <main
      className="min-h-screen"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (!offline && !uploadOpen && e.dataTransfer.files.length) {
          setInitial(Array.from(e.dataTransfer.files).map(fileDefaults));
          setUploadOpen(true);
        }
      }}
    >
      <header className="border-b bg-card">
        <div className="mx-auto flex flex-wrap max-w-[1400px] items-center gap-x-2 gap-y-1 sm:gap-x-4 px-4 py-2 sm:px-6">
          <img src={logo} alt="" className="brand-logo size-8 shrink-0" />
          <h1 className="font-semibold tracking-tight">Bibliotheca</h1>
          {offline && (
            <Badge
              variant="secondary"
              className="max-[360px]:px-1.5 max-[360px]:text-[10px]"
            >
              {offline.label}
            </Badge>
          )}
          {device?.status && <Badge variant="secondary">{device.status}</Badge>}
          <div className="flex-1" />
          <div className="order-last flex w-full items-center gap-3 whitespace-nowrap text-xs text-muted-foreground sm:order-none sm:block sm:w-auto">
            Storage · {sizeLabel(storage.used)} / {sizeLabel(storage.limit)}
            <progress
              className="sm:mt-1 block h-1 min-w-0 w-full accent-foreground"
              aria-label="Storage used"
              value={storage.used}
              max={storage.limit}
            />
          </div>
          <Button
            size="sm"
            variant="ghost"
            className="max-sm:w-9 max-sm:px-0"
            onClick={() => setSettingsOpen(true)}
            aria-label="Settings"
            title="Settings"
          >
            <Settings className="size-4" />
            <span className="hidden sm:inline">Settings</span>
          </Button>
        </div>
      </header>
      <div className="mx-auto max-w-[1400px] space-y-3 px-3 py-4 sm:px-6 sm:py-5">
        {!offline && <Decisions key={shown?.artifact.id} api={api} />}
        {notice && (
          <div
            role="alert"
            className="flex items-center justify-between rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            <span>{notice}</span>
            <button onClick={() => setNotice("")}>Dismiss</button>
          </div>
        )}
        {device?.problem && (
          <p role="status" className="text-sm text-muted-foreground">
            Not saved for reading offline: {device.problem}
          </p>
        )}
        <section className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex-1">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-9 pl-9 bg-card"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={
                  offline?.frameUrl
                    ? "Search by title or slug"
                    : "Search by title, slug or content"
                }
                aria-label="Search catalog"
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-2 max-sm:[&>button]:flex-1 max-sm:[&>button]:px-2">
            <Button
              size="sm"
              variant={shared ? "secondary" : "outline"}
              aria-pressed={shared}
              onClick={() => navigate(shared ? "" : "shared")}
            >
              All shared
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setFoldersOpen(true)}
            >
              <FolderCog className="h-4 w-4" />
              Folders
            </Button>
            <Button
              size="sm"
              disabled={!!offline}
              onClick={() => {
                setInitial([]);
                setUploadOpen(true);
              }}
            >
              <FilePlus2 className="h-4 w-4" />
              Publish
            </Button>
          </div>
        </section>
        {checked.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            {checked.length} selected
            <Select
              aria-label="Move selected"
              value="-"
              onChange={(e) => void bulk(e.target.value)}
            >
              <option value="-" disabled>
                Move to…
              </option>
              <option value="">Root</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.path}
                </option>
              ))}
            </Select>
            <Button
              variant="outline"
              onClick={() =>
                setConfirmation({
                  title: "Delete selected artifacts?",
                  description:
                    "Permanently delete " +
                    checked.length +
                    " artifacts including all versions, links and comments.",
                  destructive: true,
                  actionLabel: "Delete permanently",
                  run: () => bulk(),
                })
              }
            >
              Delete selected
            </Button>
          </div>
        )}
        {copied && (
          <p role="status" className="text-sm">
            {copied}
          </p>
        )}
        <Card className="overflow-hidden rounded-lg shadow-none">
          <CardHeader className="flex-row items-center gap-2 space-y-0 px-3 py-1.5 sm:px-4">
            <CardTitle className="sr-only">Artifacts</CardTitle>
            <nav
              aria-label="Breadcrumb"
              className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-sm font-medium"
            >
              <button
                className="flex items-center gap-2 text-muted-foreground aria-[current=page]:text-foreground"
                aria-current={!shared && !folderId ? "page" : undefined}
                onClick={() => navigate("")}
              >
                <Library className="size-4" />
                Library
              </button>
              {crumbs.map((f) => (
                <span
                  key={f.id}
                  className="inline-flex min-w-0 items-center gap-1"
                >
                  <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                  <button
                    className="break-all text-muted-foreground aria-[current=page]:text-foreground"
                    aria-current={f.id === folderId ? "page" : undefined}
                    onClick={() => navigate(f.id)}
                  >
                    {f.name}
                  </button>
                </span>
              ))}
              {shared && (
                <>
                  <ChevronRight className="size-3.5 text-muted-foreground" />
                  <span aria-current="page">All shared</span>
                </>
              )}
              {search.trim() && (
                <span className="text-xs text-muted-foreground">
                  · {shared ? "Search shared" : "Search all folders"}
                </span>
              )}
            </nav>
            <CardDescription className="text-xs">
              {sortedArtifacts.length} result
              {sortedArtifacts.length === 1 ? "" : "s"}
            </CardDescription>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => void refresh()}
              aria-label="Refresh"
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
              />
            </Button>
          </CardHeader>
          <CardContent className="overflow-x-auto border-t p-0">
            {children.length > 0 && (
              <div role="group" aria-label="Subfolders" className="divide-y">
                {children.map((f) => (
                  <button
                    type="button"
                    key={f.id}
                    onClick={() => navigate(f.id)}
                    className="group flex w-full items-center gap-2.5 px-4 py-2 text-sm hover:bg-muted/60 focus-visible:bg-muted"
                  >
                    <Folder
                      className="size-4 shrink-0 fill-current/15 text-muted-foreground"
                      strokeWidth={1.5}
                    />
                    <span className="truncate font-medium">
                      {search.trim() ? f.path : f.name}
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {f.artifactCount}{" "}
                      {f.artifactCount === 1 ? "artifact" : "artifacts"}
                    </span>
                    <ChevronRight className="ml-auto size-4 text-muted-foreground group-hover:text-foreground" />
                  </button>
                ))}
              </div>
            )}

            {sortedArtifacts.length ? (
              <table className="data-table">
                <thead>
                  <tr>
                    <th className="pl-3">
                      <input
                        disabled={!!offline}
                        type="checkbox"
                        aria-label="Select all"
                        checked={checked.length === sortedArtifacts.length}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked
                              ? sortedArtifacts.map((a) => a.id)
                              : [],
                          )
                        }
                      />
                    </th>
                    <SortableHeader
                      label="Title"
                      sortKey="title"
                      activeKey={sortKey}
                      direction={sortDirection}
                      onSort={changeSort}
                    />
                    <th>
                      <span className="table-heading">Type</span>
                    </th>
                    <SortableHeader
                      label="Size"
                      sortKey="size"
                      activeKey={sortKey}
                      direction={sortDirection}
                      onSort={changeSort}
                    />
                    <SortableHeader
                      label="Visibility"
                      sortKey="visibility"
                      activeKey={sortKey}
                      direction={sortDirection}
                      onSort={changeSort}
                    />
                    <SortableHeader
                      label="Folder"
                      sortKey="folder"
                      activeKey={sortKey}
                      direction={sortDirection}
                      onSort={changeSort}
                    />
                    <SortableHeader
                      label="Updated"
                      sortKey="updated"
                      activeKey={sortKey}
                      direction={sortDirection}
                      onSort={changeSort}
                    />
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sortedArtifacts.map((artifact) => (
                    <tr key={artifact.id}>
                      <td>
                        <input
                          disabled={!!offline}
                          type="checkbox"
                          aria-label={"Select " + artifact.title}
                          checked={selected.includes(artifact.id)}
                          onChange={(e) =>
                            setSelected(
                              e.target.checked
                                ? [...selected, artifact.id]
                                : selected.filter((id) => id !== artifact.id),
                            )
                          }
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="block text-left font-medium hover:underline"
                          onClick={() => void openPreview(artifact)}
                        >
                          {artifact.title}
                        </button>
                        <code className="text-xs text-muted-foreground">
                          {artifact.slug}
                        </code>
                        {artifact.summarized && (
                          <button
                            type="button"
                            className="ml-2 rounded border px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                            aria-label={`Summary of ${artifact.title}`}
                            onClick={() =>
                              void openPreview(artifact, { summary: "1" })
                            }
                          >
                            Summary
                          </button>
                        )}
                      </td>
                      <td>
                        <Badge variant="outline">{artifact.fileType}</Badge>
                      </td>
                      <td className="whitespace-nowrap text-xs text-muted-foreground">
                        {sizeLabel(artifact.sizeBytes)}
                      </td>
                      <td>
                        <Badge
                          variant={artifact.shared ? "success" : "secondary"}
                        >
                          {artifact.shared ? "Shared" : "Private"}
                        </Badge>
                        {artifact.shared && (
                          <div className="text-xs text-muted-foreground">
                            {artifact.expiresAt
                              ? "Expires " +
                                new Date(artifact.expiresAt).toLocaleString()
                              : "No expiry"}
                          </div>
                        )}
                        {artifact.commentsEnabled && (
                          <div className="mt-1 text-xs text-muted-foreground">
                            Guest comments
                          </div>
                        )}
                      </td>
                      <td>
                        <Select
                          disabled={!!offline}
                          className="h-8 w-32 border-transparent bg-transparent pl-1 text-xs shadow-none hover:border-input"
                          value={artifact.folderId ?? ""}
                          onChange={(event) =>
                            void moveArtifact(
                              artifact,
                              event.target.value,
                            ).catch((e) => setNotice(e.message))
                          }
                          aria-label={`Folder for ${artifact.title}`}
                        >
                          <option value="">Root</option>
                          {folders.map((folder) => (
                            <option key={folder.id} value={folder.id}>
                              {folder.path}
                            </option>
                          ))}
                        </Select>
                      </td>
                      <td className="whitespace-nowrap text-xs text-muted-foreground">
                        <time
                          dateTime={artifact.updatedAt}
                          title={new Date(artifact.updatedAt).toLocaleString()}
                        >
                          {new Date(artifact.updatedAt).toLocaleDateString(
                            undefined,
                            { month: "short", day: "numeric", year: "numeric" },
                          )}
                        </time>
                      </td>
                      <td>
                        <div className="flex flex-wrap justify-end gap-0.5">
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => void openPreview(artifact)}
                            aria-label={`Preview ${artifact.title}`}
                          >
                            <Eye className="h-4 w-4" />
                          </Button>
                          <Button
                            disabled={!!offline}
                            size="icon"
                            variant="ghost"
                            onClick={() => setRenameArtifact(artifact)}
                            aria-label={`Rename ${artifact.title}`}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={"Version history for " + artifact.title}
                            title="Version history"
                            onClick={() => setHistoryItem(artifact)}
                          >
                            <History className="size-4" />
                          </Button>
                          <Button
                            disabled={!!offline}
                            size="icon"
                            variant="ghost"
                            aria-label={
                              "Copy private link for " + artifact.title
                            }
                            title="Copy private link"
                            onClick={() =>
                              void copyText(
                                location.origin + "/?view=" + artifact.id,
                              )
                                .then(() => {
                                  setCopied("Private link copied");
                                  setTimeout(() => setCopied(""), 1800);
                                })
                                .catch((e) => setNotice(e.message))
                            }
                          >
                            <Copy className="size-4" />
                          </Button>
                          <Button
                            disabled={!!offline}
                            size="icon"
                            variant="ghost"
                            onClick={() => setReplaceArtifact(artifact)}
                            aria-label={`Replace ${artifact.title}`}
                          >
                            <Upload className="h-4 w-4" />
                          </Button>
                          <Button
                            disabled={!!offline}
                            size="icon"
                            variant="ghost"
                            onClick={() => openDetails(artifact, "share")}
                            aria-label={`Share ${artifact.title}`}
                          >
                            <Share2 className="h-4 w-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => openDetails(artifact, "comments")}
                            aria-label={`Comments for ${artifact.title}`}
                          >
                            <MessageSquare className="h-4 w-4" />
                            {artifact.unread > 0 && (
                              <span
                                className="rounded-full bg-primary px-1 text-xs text-primary-foreground"
                                title="Unread comments"
                              >
                                {artifact.unread}
                              </span>
                            )}
                          </Button>
                          <Button
                            disabled={!!offline}
                            size="icon"
                            variant="ghost"
                            onClick={() =>
                              setConfirmation({
                                title: `Delete ${artifact.title}?`,
                                description:
                                  "The file, share link, and comments will be permanently deleted.",
                                actionLabel: "Delete artifact",
                                destructive: true,
                                run: async () => {
                                  await api(`/api/artifacts/${artifact.id}`, {
                                    method: "DELETE",
                                  });
                                  await refresh();
                                },
                              })
                            }
                            aria-label={`Delete ${artifact.title}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="grid place-items-center gap-2 px-4 py-7 text-center">
                <img
                  src={logo}
                  alt=""
                  className="brand-logo size-9 opacity-30"
                />
                <div>
                  <p className="font-medium">No artifacts found</p>
                  <p className="text-sm text-muted-foreground">
                    {shared
                      ? "Active share links appear here."
                      : search
                        ? "Try another search."
                        : offline
                          ? "Choose a folder or search the library."
                          : "Drop files here or select Publish."}
                  </p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      <SettingsDialog
        demo={!!offline && !offline.frameUrl}
        readOnly={!!offline}
        signOut={async () => {
          if (offline) return offline.signOut();
          const result = (await api("/api/logout", { method: "POST" })) as
            { signOutUrl?: string } | undefined;
          // Only now, since a session still open could save it again.
          await device?.forget();
          if (result?.signOutUrl) {
            window.location.assign(result.signOutUrl);
            return;
          }
          setSettingsOpen(false);
          setAuth("guest");
        }}
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        api={api}
      />
      {historyItem && (
        <Revisions
          download={offline?.download}
          id={historyItem.id}
          title={historyItem.title}
          api={api}
          close={() => setHistoryItem(null)}
          refresh={refresh}
        />
      )}
      {uploadOpen && (
        <UploadDialog
          initial={initial}
          folderId={folderId}
          open={uploadOpen}
          onOpenChange={setUploadOpen}
          folders={folders}
          api={api}
          onDone={refresh}
        />
      )}
      <RenameDialog
        artifact={renameArtifact}
        onOpenChange={(value) => !value && setRenameArtifact(null)}
        api={api}
        onDone={refresh}
      />
      <ReplaceDialog
        artifact={replaceArtifact}
        onOpenChange={(value) => !value && setReplaceArtifact(null)}
        api={api}
        onDone={refresh}
      />
      <PreviewDialog
        offline={!!offline}
        frameUrl={offline?.frameUrl}
        onReading={keepReading}
        onComment={keepComment}
        previews={previews}
        problem={notice}
        onLink={openLink}
        onBack={() => {
          setNotice("");
          setPreviews((open) => open.slice(0, -1));
        }}
        onClose={() => {
          setNotice("");
          setPreviews([]);
          // The copy on this device gets the comments and place from here.
          if (device?.status) void refresh();
        }}
      />
      <ShareDialog
        artifact={detailArtifact}
        details={details}
        open={detailMode === "share"}
        onOpenChange={(value) => !value && closeDetails()}
        api={api}
        refreshDetails={refreshDetails}
        confirm={setConfirmation}
      />
      <CommentsDialog
        readOnly={!!offline}
        keep={offline?.keepComment}
        artifact={detailArtifact}
        details={details}
        open={detailMode === "comments"}
        onOpenChange={(value) => !value && closeDetails()}
        api={api}
        refreshDetails={refreshDetails}
        confirm={setConfirmation}
      />
      <FoldersDialog
        readOnly={!!offline}
        key={String(foldersOpen)}
        folderId={folderId}
        open={foldersOpen}
        onOpenChange={setFoldersOpen}
        folders={folders}
        api={api}
        refresh={refresh}
        confirm={setConfirmation}
      />
      <ConfirmDialog
        confirmation={confirmation}
        onClose={() => setConfirmation(null)}
      />
    </main>
  );
}
