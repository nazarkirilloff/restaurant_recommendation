// The copy kept on a device where the person chose to stay signed in. The key
// is stored as a CryptoKey the browser won't export; the results are stored
// encrypted with it. Signing out deletes the whole database.

export interface LocalCopy {
  id: string;
  key: CryptoKey;
  /** `sealDoc` of { login, rev, dirty, doc }. */
  sealed: string;
}
const DB = "analiznyk-cabinet";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("copy");
    r.onsuccess = () => resolve(r.result);
    r.onerror = r.onblocked = () => reject(r.error ?? new Error("blocked"));
  });
}
async function use<T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction("copy", mode);
      const r = act(t.objectStore("copy"));
      t.oncomplete = () => resolve(r.result);
      t.onerror = t.onabort = () => reject(t.error ?? new Error("storage"));
    });
  } finally {
    db.close();
  }
}

export interface LocalStore {
  read(): Promise<LocalCopy | null>;
  write(copy: LocalCopy): Promise<void>;
  clear(): Promise<void>;
}
export const localStore: LocalStore = {
  read: async () => (typeof indexedDB === "undefined" ? null : ((await use<LocalCopy | undefined>("readonly", (s) => s.get("me"))) ?? null)),
  write: async (copy) => void (await use("readwrite", (s) => s.put(copy, "me"))),
  clear: async () => void (await use("readwrite", (s) => s.clear())),
};
