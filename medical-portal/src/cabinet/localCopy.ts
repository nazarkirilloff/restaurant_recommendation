// What a device keeps of a cabinet. If the person chose to stay signed in: an
// encrypted copy ("me") with its key as a CryptoKey the browser won't export.
// If that session ends while something is unsaved, the encrypted copy stays
// without the key ("left/…"), so only the next sign-in can open it.

export interface LocalCopy {
  id: string;
  key?: CryptoKey;
  /** `sealDoc` of { login, rev, dirty, doc }. */
  sealed?: string;
}
export type Slot = "me" | `left/${string}` | "bye";

export interface LocalStore {
  get(k: Slot): Promise<LocalCopy | null>;
  put(k: Slot, v: LocalCopy): Promise<void>;
  del(k: Slot): Promise<void>;
  /** Replaces (or with null deletes) a copy only if it is still the one that was read; other tabs write here too. */
  swap(k: Slot, was: LocalCopy, v: LocalCopy | null): Promise<boolean>;
}

const DB = "analiznyk-cabinet";
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no storage"));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("copy");
    r.onsuccess = () => resolve(r.result);
    r.onerror = r.onblocked = () => reject(r.error ?? new Error("blocked"));
  });
}
async function use<T>(mode: IDBTransactionMode, act: (s: IDBObjectStore, done: (v: T) => void) => void): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction("copy", mode);
      let out: T;
      act(t.objectStore("copy"), (v) => (out = v));
      t.oncomplete = () => resolve(out);
      t.onerror = t.onabort = () => reject(t.error ?? new Error("storage"));
    });
  } finally {
    db.close();
  }
}
const read = (s: IDBObjectStore, k: Slot, then: (v: LocalCopy | null) => void) => {
  const r = s.get(k) as IDBRequest<LocalCopy | undefined>;
  r.onsuccess = () => then(r.result ?? null);
};

export const localStore: LocalStore = {
  get: (k) => use("readonly", (s, done) => read(s, k, done)),
  put: (k, v) => use("readwrite", (s) => void s.put(v, k)),
  del: (k) => use("readwrite", (s) => void s.delete(k)),
  swap: (k, was, v) =>
    use("readwrite", (s, done) =>
      read(s, k, (now) => {
        const same = now?.id === was.id && now.sealed === was.sealed;
        if (same) v ? s.put(v, k) : s.delete(k);
        done(same);
      }),
    ),
};
