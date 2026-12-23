// Offline copy of the page. This worker has no network code: the CSP that
// covers it says connect-src 'none', like the page's. The browser itself loads
// the page ("navigation preload"); the worker keeps a copy of that response and
// returns it when the browser can't reach the site. Online, the fresh page is
// always used. Lab results never pass through here.
const CACHE = "portal-page";
const HOME = self.registration.scope;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  const page = url.origin + url.pathname;
  if (e.request.mode !== "navigate" || e.request.method !== "GET" || !self.registration.navigationPreload) return;
  if (page !== HOME && page !== `${HOME}index.html`) return;
  e.respondWith(answer(e));
});

async function answer(e) {
  let fresh;
  try {
    fresh = await e.preloadResponse;
  } catch {
    /* offline */
  }
  if (fresh) {
    // Never keep an error, a redirect (hotel Wi-Fi sign-in) or something that isn't a page.
    if (fresh.status === 200 && fresh.type === "basic" && !fresh.redirected && /^text\/html/.test(fresh.headers.get("content-type") ?? "")) {
      const copy = fresh.clone();
      e.waitUntil(
        caches
          .open(CACHE)
          .then((c) => c.put(HOME, copy))
          .catch(() => {}),
      );
    }
    return fresh;
  }
  return (await caches.match(HOME, { cacheName: CACHE })) ?? Response.error();
}
