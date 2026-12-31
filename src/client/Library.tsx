import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import App from "./App";
import { Button } from "@/components/ui/button";
import {
  connection,
  forgetLibrary,
  installed,
  keepComment,
  keepReading,
  NoAnswer,
  saveLibrary,
  savedLibrary,
  within,
  type Api,
  type OfflineLibrary,
} from "@/lib/offline";

// Changing library would close an open document, or drop a half-filled form.
const busy = () => document.querySelector("[role=dialog]") !== null;

/**
 * Loads the page anew, which also passes the sign-in of a proxy in front. Not
 * twice in a row, in case the page loads but its requests keep failing.
 */
function reload(): boolean {
  const last = Number(sessionStorage.getItem("bibliotheca.reloaded"));
  if (Date.now() - last < 30000) return false;
  sessionStorage.setItem("bibliotheca.reloaded", String(Date.now()));
  location.replace("/" + location.search);
  return true;
}

/** The library from the server or, in the installed app, the copy saved here. */
export function Library() {
  const [saved, setSaved] = useState<OfflineLibrary>();
  const [failure, setFailure] = useState("");
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState("");
  const saving = useRef<{ stop: AbortController; done: Promise<void> }>(null);

  /**
   * Waits for the session, but in the installed app never without an end.
   * Resolves to undefined once something else is shown in place of the library.
   */
  const start = useCallback(async (session: Promise<string>) => {
    if (!installed()) return session;
    let limit = navigator.onLine ? 4000 : 1000;
    for (;;) {
      try {
        return await within(limit, session);
      } catch (error) {
        const silent = error instanceof NoAnswer;
        const state = silent ? "offline" : await connection();
        if (state === "sign-in" && reload()) return undefined;
        if (state !== "offline") throw error;
        const library = await savedLibrary().catch((reason: Error) => reason);
        if (library instanceof Error)
          setFailure(
            `There is no connection, and this device did not open the saved library: ${library.message}.`,
          );
        else if (library) setSaved(library);
        else if (silent && limit < 20_000) {
          // Nothing better to show, so a slow connection gets its time.
          limit = 20_000;
          continue;
        } else
          setFailure(
            "There is no connection, and nothing is saved on this device yet. Open Bibliotheca once with a connection and wait until it says “Ready offline”.",
          );
        return undefined;
      }
    }
  }, []);
  const unreachable = useCallback(async () => {
    if (!installed() || busy()) return false;
    const state = await connection();
    if (state === "sign-in") return reload();
    if (state === "online") return false;
    const library = await savedLibrary().catch(() => undefined);
    if (!library || busy()) return false;
    setSaved(library);
    return true;
  }, []);
  const save = useCallback(async (api: Api, signal: AbortSignal) => {
    setStatus((current) => current || "Saving for offline…");
    try {
      const skipped = await saveLibrary(api, signal);
      setProblem("");
      setStatus(
        skipped === null
          ? ""
          : skipped
            ? "Newest ready offline"
            : "Ready offline",
      );
    } catch (error) {
      // Losing the connection meanwhile is no problem worth a message.
      if (signal.aborted || (await connection()) !== "online") return;
      setStatus("Not ready offline");
      setProblem(error instanceof Error ? error.message : "Saving failed");
    }
  }, []);
  const refreshed = useCallback(
    async (api: Api) => {
      if (!installed() || saving.current) return;
      const stop = new AbortController();
      saving.current = { stop, done: save(api, stop.signal) };
      await saving.current.done;
      saving.current = null;
    },
    [save],
  );
  const forget = useCallback(async () => {
    saving.current?.stop.abort();
    await saving.current?.done;
    await forgetLibrary();
    setStatus("");
  }, []);

  useEffect(() => {
    if (saved) {
      const check = async () => {
        if (document.hidden || busy()) return;
        // Less than a start waits, or a slow connection would bring this back.
        if ((await connection(2000)) !== "offline" && !busy()) reload();
      };
      const timer = setInterval(() => void check(), 15000);
      window.addEventListener("online", check);
      document.addEventListener("visibilitychange", check);
      return () => {
        clearInterval(timer);
        window.removeEventListener("online", check);
        document.removeEventListener("visibilitychange", check);
      };
    }
    const lost = () => void unreachable();
    // The event does not reach an app that was in the background.
    const resumed = () => {
      if (!document.hidden && !navigator.onLine) lost();
    };
    window.addEventListener("offline", lost);
    document.addEventListener("visibilitychange", resumed);
    return () => {
      window.removeEventListener("offline", lost);
      document.removeEventListener("visibilitychange", resumed);
    };
  }, [saved, unreachable]);

  const device = useMemo(
    () => ({
      status,
      problem,
      start,
      refreshed,
      keepReading: installed() ? keepReading : undefined,
      keepComment: installed() ? keepComment : undefined,
      unreachable,
      forget,
    }),
    [status, problem, start, refreshed, unreachable, forget],
  );
  if (failure)
    return (
      <main className="grid min-h-screen place-content-center justify-items-center gap-4 p-6 text-center">
        <p role="alert" className="max-w-sm">
          {failure}
        </p>
        <Button onClick={() => location.reload()}>Try again</Button>
      </main>
    );
  return saved ? (
    <App key="saved" offline={saved} />
  ) : (
    <App key="live" device={device} />
  );
}
