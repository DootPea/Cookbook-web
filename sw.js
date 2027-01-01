/* Lets the app open with no signal. This is a "service worker": a small helper that the phone's browser keeps
   running behind the app, and which can answer when the internet can't.

   It stores a copy of the app's own files only (the list below). Your recipes, plans, lists and ratings are never
   kept here; app.js keeps its own copy of those in the phone's storage. */
// The name of the store of files. Changing the number makes phones throw the old store away and start a fresh one.
// Any new file added to the app also needs adding to this list.
const CACHE = "cookbook-v8";
const FILES = ["./", "index.html", "styles.css", "logic.js", "app.js", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png"];

// When the helper is first set up: save a copy of every file, then take over without waiting.
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

// When it takes over: delete any older stores left from earlier versions.
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Whenever the app asks for a file, this decides where it comes from.
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin || event.request.method !== "GET") return; // GitHub calls go straight out
  // Try the network first so updates arrive; fall back to the saved copy when offline.
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request).then((hit) => hit || caches.match("index.html")))
  );
});
