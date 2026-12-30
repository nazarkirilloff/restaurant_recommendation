// Copies of the site's files for fast and offline opening; see public/sw.js.
export function enableOffline(): void {
  if (!import.meta.env.PROD || window.top !== window.self) return;
  // Private windows may refuse; the page works the same without it.
  navigator.serviceWorker?.register("/sw.js").catch(() => {});
}
