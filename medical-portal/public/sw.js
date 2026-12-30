// Makes repeat visits fast and the page available offline. It keeps copies of
// the site's own files only: never of /api/ answers, so nothing about a
// cabinet passes through here. The build fills in the list and version.
const FILES = /* files */ [];
const CACHE = "site-/* version */";

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: f === "/" ? "reload" : "default" }))))
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      // The previous version stays for tabs that are still open on it.
      const old = (await caches.keys()).filter((k) => k !== CACHE);
      await Promise.all(old.slice(0, -1).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (e.request.mode === "navigate" && url.pathname === "/") e.respondWith(page(e));
  else if (url.pathname.startsWith("/assets/")) e.respondWith(asset(e));
});

/** Fresh when the site answers in time, so fixes arrive at once; else the copy. */
async function page(e) {
  const copy = await caches.match("/", { cacheName: CACHE });
  const fresh = fetch(e.request).then((r) => {
    // Never keep an error, a redirect (hotel Wi-Fi sign-in) or something that isn't a page.
    if (r.status === 200 && r.type === "basic" && !r.redirected && /^text\/html/.test(r.headers.get("content-type") ?? "")) {
      const put = r.clone();
      e.waitUntil(caches.open(CACHE).then((c) => c.put("/", put)).catch(() => {}));
    }
    return r;
  });
  if (!copy) return fresh;
  return Promise.race([fresh.catch(() => copy), new Promise((ok) => setTimeout(ok, 2500, copy))]);
}

/** The name contains a hash of the content, so a copy is always right. */
async function asset(e) {
  const copy = await caches.match(e.request.url);
  if (copy) return copy;
  const r = await fetch(e.request);
  if (r.status === 200 && r.type === "basic") {
    const put = r.clone();
    e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request.url, put)).catch(() => {}));
  }
  return r;
}
