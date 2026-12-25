// The cabinet wired to this browser.
import { call } from "./api";
import { Cabinet } from "./cabinet";
import type { Bytes, RunKdf } from "./crypto";
import KdfWorker from "./kdf.worker?worker";
import { localStore } from "./localCopy";

/** One worker per password: its 64 MiB are given back as soon as it is done. */
const kdf: RunKdf = (job) =>
  new Promise((resolve, reject) => {
    const w = new KdfWorker();
    w.onmessage = (e: MessageEvent<Bytes>) => {
      w.terminate();
      resolve(e.data);
    };
    w.onerror = (e) => {
      e.preventDefault();
      w.terminate();
      reject(new Error("password hashing failed"));
    };
    w.postMessage(job);
  });

/** "Chrome, Windows": enough to recognise a device in the list of sign-ins. */
export function deviceName(ua: string): string {
  const browser = /Edg/.test(ua) ? "Edge" : /OPR|Opera/.test(ua) ? "Opera" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /Firefox|FxiOS/.test(ua) ? "Firefox" : /Chrome|CriOS/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : "";
  const system = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "Mac" : /CrOS/.test(ua) ? "Chromebook" : /Linux/.test(ua) ? "Linux" : "";
  return [system, browser].filter(Boolean).join(", ");
}

export const cabinet = new Cabinet({ call, kdf, store: localStore, device: deviceName(navigator.userAgent) });
