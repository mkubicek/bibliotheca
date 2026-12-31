import { renderShareShell } from "../../server/share-shell";
import { currentTheme } from "@/lib/theme";

/** Where the owner is in a document. See src/server/reading-places.ts. */
export interface Reading {
  place: object;
  readAt: string;
}

/** What the owner writes: a comment, on a passage or not, or a reply. */
export interface Comment {
  /** Chosen here, so that sending it twice does not save it twice. */
  id: string;
  body: string;
  threadId?: string;
  annotation?: { quote: string; prefix: string; suffix: string };
  /** The version of the document the passage was taken from. */
  version?: string;
}
interface KeptComment extends Comment {
  artifactId: string;
  createdAt: string;
}

/** What a link asks an opened document to show, named as in its address. */
export const goals = ["comment", "summary", "quote", "page"] as const;
export type Goal = Partial<Record<(typeof goals)[number] | "back", string>>;

/** What the app reads instead of the server: the demo's samples or a saved copy. */
export interface OfflineLibrary {
  label: string;
  readOnly: string;
  logo: string;
  read: (path: string) => unknown;
  preview: (id: string, goal?: Goal) => string | Promise<string>;
  /** Remembers where the reader is, until the server can be told. */
  keepReading?: (id: string, reading: Reading) => void;
  /** Keeps a comment until it can be sent. Resolves once it is stored. */
  keepComment?: (id: string, comment: Comment) => Promise<unknown>;
  /** A page on the content origin that shows a preview isolated from this one. */
  frameUrl?: string;
  download?: (id: string, revision: number) => string;
  signOut: () => void;
}

interface SavedArtifact {
  artifact: {
    id: string;
    title: string;
    slug: string;
    originalName: string;
    folderId: string | null;
    sha256: string;
    updatedAt: string;
  };
  comments: { id: string }[];
  threads: { id: string }[];
  reading: Reading | null;
  summary: object | null;
}
interface Manifest {
  frameUrl: string | null;
  started: string;
  storage: { used: number; limit: number };
  folders: unknown[];
  artifacts: SavedArtifact[];
}
interface SavedLibrary extends Manifest {
  frameUrl: string;
  logo: string;
  /** Which version of each document is stored. The pages are kept apart. */
  documents: Record<
    string,
    { key: string; hash: string; size: number; version?: string }
  >;
}

// Characters of saved pages, newest first. A phone also holds other things.
const room = 300_000_000;

/** Opened from the Home Screen, which is what asks for a copy on this device. */
export function installed(): boolean {
  return (
    "serviceWorker" in navigator &&
    (matchMedia("(display-mode: standalone)").matches ||
      (navigator as { standalone?: boolean }).standalone === true)
  );
}

/** Neither a result nor an error arrived in time. */
export class NoAnswer extends Error {}

/** On iOS a request, or the database, can stay without any answer at all. */
export function within<T>(limit: number, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new NoAnswer("There was no answer in time")),
      limit,
    );
    void work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

function openOnce(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open("bibliotheca", 1);
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore("library");
      opening.result.createObjectStore("documents");
    };
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
}
/** The first attempt after a start may never be answered, the next one is. */
async function open(): Promise<IDBDatabase> {
  for (let attempt = 1; ; attempt += 1) {
    const opening = openOnce();
    try {
      return await within(1500, opening);
    } catch (error) {
      void opening.then(
        (late) => late.close(),
        () => {},
      );
      if (attempt === 4) throw error;
    }
  }
}
async function store<T>(
  name: "library" | "documents",
  run: (store: IDBObjectStore) => IDBRequest<T>,
  mode: IDBTransactionMode = "readwrite",
  limit = 60_000,
): Promise<T> {
  const database = await open();
  try {
    return await within(
      limit,
      new Promise<T>((resolve, reject) => {
        const transaction = database.transaction(name, mode);
        const request = run(transaction.objectStore(name));
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () =>
          reject(transaction.error ?? Error("This device has no room left"));
      }),
    );
  } finally {
    database.close();
  }
}
async function readLibrary(): Promise<SavedLibrary | undefined> {
  const read = () =>
    store<SavedLibrary | undefined>(
      "library",
      (saved) => saved.get("current"),
      "readonly",
      3000,
    );
  return read().catch(read);
}

export type Api = (path: string, options?: RequestInit) => Promise<unknown>;
async function get<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { credentials: "same-origin", signal });
  if (!response.ok) throw Error(`The server answered ${response.status}`);
  return response.json();
}

// Kept one by one beside the library, which is replaced as a whole.
const readingKey = "reading:";
const readReading = (id: string) =>
  store<Reading | undefined>(
    "library",
    (saved) => saved.get(readingKey + id),
    "readonly",
  );
/** The document stays readable if this one place cannot be kept. */
export const keepReading = (id: string, reading: Reading) =>
  void store("library", (saved) => saved.put(reading, readingKey + id)).catch(
    () => {},
  );
/** Unless reading has gone on since the time given. */
const forgetReading = (id: string, readAt?: string) =>
  store<Reading | undefined>("library", (saved) => {
    const request = saved.get(readingKey + id);
    request.onsuccess = () => {
      if (!readAt || request.result?.readAt === readAt)
        saved.delete(readingKey + id);
    };
    return request;
  });
/** The documents read here that the server does not know about yet. */
async function keptReadings() {
  const keys = await store(
    "library",
    (saved) => saved.getAllKeys(),
    "readonly",
  );
  return keys
    .map(String)
    .filter((key) => key.startsWith(readingKey))
    .map((key) => key.slice(readingKey.length));
}
/**
 * Tells the server what was read meanwhile. It keeps whatever is later. What it
 * does not take now stays here for the next time.
 */
async function sendReadings(api: Api, signal: AbortSignal) {
  const sent: [id: string, readAt: string][] = [];
  for (const id of await keptReadings()) {
    const reading = await readReading(id);
    if (!reading) continue;
    try {
      await within(
        20_000,
        api(`/api/artifacts/${id}/reading-place`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(reading),
          signal,
        }),
      );
      sent.push([id, reading.readAt]);
    } catch {
      signal.throwIfAborted();
    }
  }
  return sent;
}

const commentKey = "comment:";
export async function keepComment(artifactId: string, comment: Comment) {
  // The server refuses it, so it would stay here for good.
  if (!comment.body.trim()) throw Error("The comment is empty");
  const createdAt = new Date().toISOString();
  const kept: KeptComment = { ...comment, artifactId, createdAt };
  await store("library", (saved) => saved.put(kept, commentKey + comment.id));
}
/** The comments written here that may not have reached the server, in order. */
async function keptComments(): Promise<KeptComment[]> {
  const kept = await store<KeptComment[]>(
    "library",
    (saved) => saved.getAll(IDBKeyRange.bound(commentKey, commentKey + "~")),
    "readonly",
  );
  return kept.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
/** Resolves to those it tried. What is not taken now stays for the next time. */
async function sendComments(api: Api, signal: AbortSignal) {
  const kept = await keptComments();
  for (const comment of kept)
    await within(
      20_000,
      api(`/api/artifacts/${comment.artifactId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...comment,
          artifactId: undefined,
          createdAt: undefined,
        }),
        signal,
      }),
    ).catch(() => signal.throwIfAborted());
  return kept;
}
/**
 * Those the server has by now, and those whose document or thread is gone. Only
 * a comment older than the manifest can be judged by what is missing there.
 */
async function forgetComments(tried: KeptComment[], { artifacts }: Manifest) {
  for (const { id, artifactId, threadId } of tried) {
    const threads = artifacts.find(
      ({ artifact }) => artifact.id === artifactId,
    )?.threads;
    const has = (wanted: string) => threads?.some(({ id }) => id === wanted);
    if (!threads || has(id) || (threadId && !has(threadId)))
      await store("library", (saved) => saved.delete(commentKey + id));
  }
}
/** The comments of a document, with those that were not sent yet. */
async function withKept(artifactId: string, comments: { id: string }[]) {
  const kept = (await keptComments()).filter(
    (comment) =>
      comment.artifactId === artifactId &&
      !comments.some(({ id }) => id === comment.id),
  );
  return [
    ...comments,
    ...kept.map((comment) => ({
      ...comment,
      displayName: "Owner",
      pending: true,
    })),
  ];
}

let prepared: Promise<unknown> | undefined;
/** Both origins store the page they need to open without a connection. */
async function preparePages(frameUrl: string) {
  await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  await new Promise<void>((resolve, reject) => {
    const frame = document.createElement("iframe");
    const finish = (error?: Error) => {
      clearTimeout(timer);
      window.removeEventListener("message", listen);
      frame.remove();
      if (error) reject(error);
      else resolve();
    };
    const refuse = () =>
      finish(Error("The page for saved documents could not be stored"));
    const listen = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      if (event.data?.type === "bibliotheca:offline-stored") finish();
      if (event.data?.type === "bibliotheca:offline-refused") refuse();
    };
    const timer = setTimeout(refuse, 20000);
    window.addEventListener("message", listen);
    frame.hidden = true;
    frame.src = frameUrl;
    document.body.append(frame);
  });
  // Asks not to be cleared when the device runs low.
  await navigator.storage?.persist?.().catch(() => false);
}

/**
 * Brings the copy on this device up to date. Resolves to how many artifacts did
 * not fit, or to null where the server cannot isolate saved documents.
 */
export async function saveLibrary(
  api: Api,
  signal: AbortSignal,
): Promise<number | null> {
  const sent = await sendReadings(api, signal);
  const tried = await sendComments(api, signal);
  const manifest = await get<Manifest>("/api/offline", signal);
  const { frameUrl } = manifest;
  // Not before the copy here has them too, or a lost connection would undo them.
  const forgetSent = async () => {
    for (const [id, readAt] of sent) await forgetReading(id, readAt);
    await forgetComments(tried, manifest);
  };
  if (!frameUrl) {
    await forgetSent();
    return null;
  }
  prepared ??= preparePages(frameUrl);
  await prepared.catch((error) => {
    prepared = undefined;
    throw error;
  });
  const logo =
    "data:image/svg+xml," +
    encodeURIComponent(await (await fetch("/bibliotheca.svg")).text());
  const previous = (await readLibrary())?.documents ?? {};
  const library: SavedLibrary = { ...manifest, frameUrl, logo, documents: {} };
  // Until its turn comes, a document stays readable in the version stored.
  for (const { artifact } of library.artifacts)
    if (previous[artifact.id])
      library.documents[artifact.id] = previous[artifact.id];
  const save = async () => {
    signal.throwIfAborted();
    await store("library", (saved) => saved.put(library, "current"));
  };
  await save();
  await forgetSent();

  let left = room;
  let skipped = 0;
  const newest = [...library.artifacts].sort((a, b) =>
    b.artifact.updatedAt.localeCompare(a.artifact.updatedAt),
  );
  for (const { artifact } of newest) {
    const theme = currentTheme();
    const key = [artifact.sha256, theme, manifest.started].join();
    let document = library.documents[artifact.id];
    if (left <= 0) {
      delete library.documents[artifact.id];
      skipped += 1;
      continue;
    }
    if (document?.key !== key) {
      const { hash, html } = await get<{ hash: string; html?: string }>(
        `/api/artifacts/${artifact.id}/document?theme=${theme}&have=${document?.hash ?? ""}`,
        signal,
      );
      if (html !== undefined)
        await store("documents", (saved) => saved.put(html, artifact.id));
      const version = artifact.updatedAt;
      document = { key, hash, size: html?.length ?? document.size, version };
      library.documents[artifact.id] = document;
      await save();
    }
    document.version = artifact.updatedAt;
    left -= document.size;
  }
  await save();
  const stored = await store(
    "documents",
    (saved) => saved.getAllKeys(),
    "readonly",
  );
  for (const id of stored)
    if (!library.documents[String(id)])
      await store("documents", (saved) => saved.delete(id));
  const known = new Set(library.artifacts.map(({ artifact }) => artifact.id));
  for (const id of await keptReadings())
    if (!known.has(id)) await forgetReading(id);
  return skipped;
}

export async function forgetLibrary(): Promise<void> {
  await store("library", (saved) => saved.clear());
  await store("documents", (saved) => saved.clear());
}

/** "sign-in" when Cloudflare Access, or the like, wants to see its owner again. */
export async function connection(
  limit = 5000,
): Promise<"online" | "offline" | "sign-in"> {
  try {
    const response = await within(
      limit,
      fetch("/healthz", { redirect: "manual", cache: "no-store" }),
    );
    return response.type === "opaqueredirect" ? "sign-in" : "online";
  } catch {
    return "offline";
  }
}

const needsConnection = "This needs a connection";

/** The copy saved on this device, in the shape the library page reads. */
export async function savedLibrary(): Promise<OfflineLibrary | undefined> {
  const saved = await readLibrary();
  if (!saved) return undefined;
  const find = (id: string) => {
    const item = saved.artifacts.find(({ artifact }) => artifact.id === id);
    if (!item) throw Error("This artifact is not saved on this device");
    return item;
  };
  return {
    label: "Offline",
    readOnly: needsConnection,
    logo: saved.logo,
    frameUrl: saved.frameUrl,
    async read(path) {
      const { pathname, searchParams } = new URL(path, location.origin);
      if (pathname === "/api/folders") return { folders: saved.folders };
      if (pathname === "/api/artifacts") {
        const folder = searchParams.get("folder");
        const search = searchParams.get("search")?.trim().toLowerCase() ?? "";
        return {
          storage: saved.storage,
          artifacts: saved.artifacts
            .map(({ artifact }) => artifact)
            .filter(
              (artifact) =>
                (!folder || (artifact.folderId ?? "unfiled") === folder) &&
                [artifact.title, artifact.slug, artifact.originalName].some(
                  (value) => value.toLowerCase().includes(search),
                ),
            ),
        };
      }
      const [, , kind, id, more] = pathname.split("/");
      if (kind !== "artifacts" || !id || more) throw Error(needsConnection);
      const { artifact, comments } = find(id);
      // Reading here cannot tell the server, so nothing is marked as read.
      return {
        artifact: { ...artifact, unread: 0 },
        // Replies are shown in the document, as for those that were sent.
        comments: (await withKept(id, comments)).filter(
          (comment) => !("threadId" in comment),
        ),
        share: null,
      };
    },
    async preview(id, goal) {
      const { artifact, threads, reading, summary } = find(id);
      const kept = await readReading(id);
      const html = await store<string | undefined>(
        "documents",
        (documents) => documents.get(id),
        "readonly",
      );
      if (html === undefined)
        throw Error(`“${artifact.title}” is not saved on this device`);
      return renderShareShell({
        logo: saved.logo,
        data: {
          // The document may still be the version before the newest one.
          artifact: {
            ...artifact,
            updatedAt: saved.documents[id]?.version ?? artifact.updatedAt,
          },
          comments: await withKept(id, threads),
          theme: currentTheme(),
          document: html,
          reading:
            kept && kept.readAt > (reading?.readAt ?? "") ? kept : reading,
          summary,
          goal,
          libraryUrl: location.origin,
          saved: true,
        },
      });
    },
    keepReading,
    keepComment,
    signOut() {
      throw Error(needsConnection);
    },
  };
}
