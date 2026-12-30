import { renderShareShell } from "../../server/share-shell";
import { currentTheme } from "@/lib/theme";

/** What the app reads instead of the server: the demo's samples or a saved copy. */
export interface OfflineLibrary {
  label: string;
  readOnly: string;
  logo: string;
  read: (path: string) => unknown;
  preview: (id: string) => string | Promise<string>;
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
  comments: unknown[];
  threads: unknown[];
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
  documents: Record<string, { key: string; hash: string; size: number }>;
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

async function get<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { credentials: "same-origin", signal });
  if (!response.ok) throw Error(`The server answered ${response.status}`);
  return response.json();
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
export async function saveLibrary(signal: AbortSignal): Promise<number | null> {
  const manifest = await get<Manifest>("/api/offline", signal);
  const { frameUrl } = manifest;
  if (!frameUrl) return null;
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
      document = { key, hash, size: html?.length ?? document.size };
      library.documents[artifact.id] = document;
      await save();
    }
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
    read(path) {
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
      return { artifact: { ...artifact, unread: 0 }, comments, share: null };
    },
    async preview(id) {
      const { artifact, threads } = find(id);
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
          artifact,
          comments: threads,
          theme: currentTheme(),
          document: html,
          saved: true,
        },
      });
    },
    signOut() {
      throw Error(needsConnection);
    },
  };
}
