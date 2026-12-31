import { createHash } from "node:crypto";
import type express from "express";
import type { AppConfig } from "./config.js";
import { acceptedOrigins } from "./http.js";

const framePath = "/offline/";

/**
 * Where the installed app shows its saved documents, or null where artifacts
 * have no origin of their own to keep their scripts away from the library.
 */
export function offlineFrameUrl(config: AppConfig): string | null {
  return config.contentOrigin.origin === config.adminOrigin.origin
    ? null
    : new URL(framePath, config.contentOrigin).href;
}

/**
 * An empty page that stores itself on the device and shows the document the
 * library hands it, in a sandboxed frame. It holds no artifact and no
 * credential. The frame inherits this page's policy, so a saved document can
 * reach as little as one that is served.
 */
function framePage(libraryOrigins: string[]): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Saved artifact</title><style>html,body,iframe{display:block;width:100%;height:100%;margin:0;border:0;overflow:hidden}</style></head><body><script>(() => {
  "use strict";
  const say = (type) => parent.postMessage({ type }, "*");
  let frame;
  addEventListener("message", (event) => {
    // Where the reader is, what they wrote, and a pressed link into the library.
    if (frame && event.source === frame.contentWindow && ["bibliotheca:reading", "bibliotheca:comment", "bibliotheca:link"].includes(event.data?.type))
      return parent.postMessage(event.data, "*", event.ports);
    if (event.source !== parent || !${JSON.stringify(libraryOrigins)}.includes(event.origin)) return;
    if (event.data?.type !== "bibliotheca:offline-document" || typeof event.data.html !== "string") return;
    frame = document.createElement("iframe");
    // Its comment forms are read by its script; the policy lets none be sent.
    frame.setAttribute("sandbox", "allow-scripts allow-forms");
    frame.title = "Saved artifact";
    frame.srcdoc = event.data.html;
    document.body.replaceChildren(frame);
  });
  say("bibliotheca:offline-ready");
  const workers = navigator.serviceWorker;
  if (!workers) return say("bibliotheca:offline-refused");
  workers.register("${framePath}worker.js").then(() => workers.ready).then(
    () => say("bibliotheca:offline-stored"),
    () => say("bibliotheca:offline-refused"),
  );
})()</script></body></html>`;
}

/** Named after the page it keeps, so that a changed page is stored again. */
function frameWorker(page: string): string {
  const version = createHash("sha256").update(page).digest("hex").slice(0, 16);
  return `"use strict";
const name = "bibliotheca-offline-${version}";
const page = "${framePath}";
addEventListener("install", (event) => event.waitUntil(
  caches.open(name)
    .then((cache) => cache.add(new Request(page, { cache: "reload" })))
    .then(() => skipWaiting()),
));
addEventListener("activate", (event) => event.waitUntil(
  caches.keys().then((names) => Promise.all(
    names.filter((other) => other !== name).map((other) => caches.delete(other)),
  )),
));
addEventListener("fetch", (event) => {
  if (new URL(event.request.url).pathname === page)
    event.respondWith(caches.match(page).then((saved) => saved || fetch(event.request)));
});
`;
}

export function registerOfflineFrame(
  app: express.Application,
  config: AppConfig,
): void {
  const libraryOrigins = acceptedOrigins(
    config.adminOrigin,
    !config.cookieSecure,
  );
  const page = framePage(libraryOrigins);
  const worker = frameWorker(page);
  const policy = [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data:",
    "media-src data: blob:",
    "connect-src 'none'",
    "frame-src 'none'",
    "worker-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${libraryOrigins.join(" ")}`,
  ].join("; ");
  app.get(framePath, (_request, response) => {
    response.setHeader("Content-Security-Policy", policy);
    // Its own worker comes from this origin. Nothing else is reachable.
    response.setHeader("Connection-Allowlist", "(response-origin)");
    response.type("html").send(page);
  });
  app.get(`${framePath}worker.js`, (_request, response) => {
    response.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; connect-src 'self'",
    );
    response.type("js").send(worker);
  });
}
