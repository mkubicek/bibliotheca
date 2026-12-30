"use strict";
// Keeps the last library page that loaded, and the files it names, so that the
// installed app opens without a connection. It never touches the API: what the
// page shows then comes from src/client/lib/offline.ts.
const name = "bibliotheca-app";
const page = "/";
// The page shows it while it starts, but does not name it.
const logo = "/bibliotheca.svg";

async function keep(response) {
  const html = await response.clone().text();
  const files = [...html.matchAll(/(?:src|href)="(\/[^"/][^"]*)"/g)]
    .map((match) => match[1])
    .filter((file) => !file.startsWith("/cdn-cgi/"))
    .concat(logo);
  const cache = await caches.open(name);
  const known = (await cache.keys()).map(({ url }) => new URL(url).pathname);
  await cache.addAll(files.filter((file) => !known.includes(file)));
  await cache.put(page, response);
  for (const file of known)
    if (file !== page && !files.includes(file)) await cache.delete(file);
}
// A sign-in page or an error must not replace the library.
const isLibrary = (response) =>
  response.ok && !response.redirected && response.type === "basic";

addEventListener("install", (event) =>
  event.waitUntil(
    fetch(page, { cache: "reload" })
      .then((response) => {
        if (!isLibrary(response)) throw Error("The library did not load");
        return keep(response);
      })
      .then(() => skipWaiting()),
  ),
);
addEventListener("activate", (event) => event.waitUntil(clients.claim()));

async function open(event) {
  const loading = fetch(event.request);
  event.waitUntil(
    loading
      .then((response) => isLibrary(response) && keep(response.clone()))
      .catch(() => {}),
  );
  return answer(loading, page);
}

/** What the server says or, when it cannot be asked in time, what is saved. */
async function answer(loading, path) {
  // A connection that barely works is worse than none, and without one iOS may
  // not even say so. It can also be wrong about that, hence the short wait.
  const patience = navigator.onLine ? 4000 : 500;
  const saved = new Promise((resolve) => setTimeout(resolve, patience)).then(
    () => caches.match(path),
  );
  try {
    return (await Promise.race([loading, saved])) ?? (await loading);
  } catch (error) {
    const copy = await caches.match(path);
    if (copy) return copy;
    throw error;
  }
}

addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== location.origin) return;
  if (request.mode === "navigate") {
    if (pathname === page) event.respondWith(open(event));
  } else if (pathname.startsWith("/assets/")) {
    // Named after their contents, so a saved one is never out of date.
    event.respondWith(
      caches.match(request).then((saved) => saved ?? fetch(request)),
    );
  } else if (["image", "manifest"].includes(request.destination)) {
    event.respondWith(answer(fetch(request), pathname));
  }
});
