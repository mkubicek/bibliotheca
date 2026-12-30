import { useEffect, useRef, useState } from "react";

/** Hands a saved document to the content origin, which shows it isolated. */
export function SavedPreview({
  title,
  frameUrl,
  html,
}: {
  title: string;
  frameUrl: string;
  html: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    const { origin } = new URL(frameUrl);
    const timer = setTimeout(() => setMissing(true), 8000);
    const listen = (event: MessageEvent) => {
      const target = frame.current?.contentWindow;
      if (!target || event.source !== target || event.origin !== origin) return;
      if (event.data?.type !== "bibliotheca:offline-ready") return;
      clearTimeout(timer);
      setMissing(false);
      target.postMessage(
        { type: "bibliotheca:offline-document", html },
        origin,
      );
    };
    window.addEventListener("message", listen);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("message", listen);
    };
  }, [frameUrl, html]);
  return (
    <>
      {missing && (
        <p role="alert" className="absolute inset-x-6 top-1/3 text-center">
          This device no longer has the page that shows saved documents. Open
          Bibliotheca once with a connection to store it again.
        </p>
      )}
      <iframe
        ref={frame}
        title={title}
        className="h-full w-full border-0 bg-white"
        src={frameUrl}
        allow="clipboard-write"
      />
    </>
  );
}
