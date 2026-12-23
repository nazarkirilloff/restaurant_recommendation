// Installing the page as an app, and opening it offline. Only for a hosted
// copy: opened from disk, the page is already offline. Both files come from the
// page's own site; see public/sw.js for why this needs no network access.
export function enableOffline(): void {
  if (!import.meta.env.PROD || !/^https?:$/.test(location.protocol) || window.top !== window.self) return;
  // Added here, not in index.html, because browsers report an error for it on file://.
  const link = document.createElement("link");
  link.rel = "manifest";
  link.href = "manifest.webmanifest";
  document.head.append(link);
  // Optional: a host may serve index.html alone, and private windows may refuse.
  navigator.serviceWorker?.register("sw.js").catch(() => {});
}
