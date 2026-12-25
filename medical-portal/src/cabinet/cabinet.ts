// The signed-in cabinet: holds the open vault, saves it, and keeps it in step
// with the person's other devices. No React in here (see useCabinet.ts).
import * as api from "./api";
import { ApiError } from "./api";
import * as C from "./crypto";
import type { LocalStore } from "./localCopy";
import { emptyDoc, mergeDocs, readDoc, sameDoc, type VaultDoc } from "./vaultDoc";

export type SyncState =
  | "saved"
  | "saving"
  /** Changes wait for a connection. */
  | "waiting"
  /** The vault has reached the server's size limit. */
  | "full"
  /** The server's copy can't be opened by this version of the page, so nothing is overwritten. */
  | "unreadable";

export type CabinetState =
  | { status: "starting" }
  | { status: "none" }
  /** Signed out from another device, or the password was changed there. */
  | { status: "ended"; login: string }
  | { status: "open"; login: string; doc: VaultDoc; sync: SyncState; stay: boolean; merged: number };

export interface Device {
  sid: string;
  name: string | null;
  seen: number;
  here: boolean;
}

interface Open {
  id: string;
  login: string;
  key: CryptoKey;
  doc: VaultDoc;
  /** Server revision that `doc` already contains. */
  rev: number;
  dirty: boolean;
  stay: boolean;
  sync: SyncState;
  /** How many times changes from another device were merged with unsaved ones here. */
  merged: number;
}

export interface Deps {
  call: typeof api.call;
  kdf: C.RunKdf;
  store: LocalStore;
  /** Name of this device for the list of sign-ins, e.g. "Chrome, Android". */
  device: string;
  /** Milliseconds before a failed save is tried again. */
  retry?: number;
}

export class Cabinet {
  #deps: Deps;
  #open: Open | null = null;
  #state: CabinetState = { status: "starting" };
  #listeners = new Set<() => void>();
  #pushing: Promise<void> | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** Unsaved work of a session that was ended elsewhere; joins the vault at the next sign-in. */
  #orphan: { id: string; doc: VaultDoc } | null = null;

  constructor(deps: Deps) {
    this.#deps = deps;
  }

  get state(): CabinetState {
    return this.#state;
  }
  subscribe = (f: () => void) => {
    this.#listeners.add(f);
    return () => void this.#listeners.delete(f);
  };
  #show(state?: CabinetState) {
    const o = this.#open;
    this.#state = state ?? (o ? { status: "open", login: o.login, doc: o.doc, sync: o.sync, stay: o.stay, merged: o.merged } : { status: "none" });
    this.#listeners.forEach((f) => f());
  }

  // --- getting in ----------------------------------------------------------------

  /** At page start: opens the copy kept on this device, if there is one. */
  async start(): Promise<void> {
    try {
      const copy = await this.#deps.store.read();
      if (copy) {
        const saved = await this.#readCopy(copy);
        if (saved) {
          this.#open = { id: copy.id, key: copy.key, stay: true, sync: saved.dirty ? "saving" : "saved", merged: 0, ...saved };
          this.#show();
          void this.pull();
          return;
        }
        await this.#deps.store.clear();
      }
    } catch {
      /* no storage in this browser or window: sign in as usual */
    }
    this.#show();
  }

  /** Creates the cabinet and returns its recovery key, which exists nowhere else. */
  async create(login: string, password: string, stay: boolean, doc: VaultDoc = emptyDoc()): Promise<string> {
    const pw = await C.fromPassword(login, password, this.#deps.kdf);
    const text = C.newRecoveryKey();
    const rec = await C.fromRecoveryKey(pw.id, C.readRecoveryKey(text)!);
    const raw = C.newVaultKey();
    const key = await C.usable(raw);
    await this.#deps.call("create", {
      id: pw.id,
      auth: pw.auth,
      recAuth: rec.auth,
      keyPw: await C.wrapKey(pw, raw),
      keyRec: await C.wrapKey(rec, raw),
      vault: await C.sealDoc(key, pw.id, 1, doc),
      stay,
    });
    raw.fill(0);
    await this.#enter({ id: pw.id, login: login.trim(), key, doc, rev: 1, dirty: false, stay, sync: "saved", merged: 0 });
    return text;
  }

  async signIn(login: string, password: string, stay: boolean): Promise<void> {
    const pw = await C.fromPassword(login, password, this.#deps.kdf);
    const r = await this.#deps.call("login", { id: pw.id, auth: pw.auth, stay });
    await this.#unlock(pw, login, stay, String(r.key), r);
  }

  /** A new password by recovery key. Every other device is signed out. */
  async recover(login: string, recoveryKey: string, password: string, stay: boolean): Promise<void> {
    const bytes = C.readRecoveryKey(recoveryKey);
    if (!bytes) throw new ApiError("wrong");
    const pw = await C.fromPassword(login, password, this.#deps.kdf);
    const rec = await C.fromRecoveryKey(pw.id, bytes);
    const step = await this.#deps.call("recover", { id: pw.id, recAuth: rec.auth });
    const raw = await C.unwrapKey(rec, String(step.key));
    if (!raw) throw new ApiError("server");
    const keyPw = await C.wrapKey(pw, raw);
    raw.fill(0);
    const r = await this.#deps.call("recover", { id: pw.id, recAuth: rec.auth, auth: pw.auth, keyPw, stay });
    await this.#unlock(pw, login, stay, keyPw, r);
  }

  async #unlock(pw: C.Credentials, login: string, stay: boolean, wrapped: string, r: Record<string, unknown>) {
    const raw = await C.unwrapKey(pw, wrapped);
    if (!raw) throw new ApiError("server");
    const key = await C.usable(raw);
    raw.fill(0);
    const rev = Number(r.rev);
    const doc = readDoc(await C.openDoc(key, pw.id, rev, String(r.vault)));
    // Never replace a vault this page can't read, e.g. one written by a newer version.
    if (!doc) throw new ApiError("server", { unreadable: true });
    await this.#enter({ id: pw.id, login: login.trim(), key, doc, rev, dirty: false, stay, sync: "saved", merged: 0 });
  }

  async #enter(o: Open) {
    this.#open = o;
    const orphan = this.#orphan;
    this.#orphan = null;
    await this.#persist(true);
    void C.sealText(o.key, o.id, this.#deps.device)
      .then((label) => this.#deps.call("label", { label }))
      .catch(() => {});
    if (orphan?.id === o.id) this.save(mergeDocs(o.doc, orphan.doc));
    else this.#show();
  }

  // --- saving ----------------------------------------------------------------------

  /** Shows the change at once, then saves it in the background. */
  save(doc: VaultDoc): void {
    const o = this.#open;
    if (!o || sameDoc(doc, o.doc)) return;
    o.doc = doc;
    o.dirty = true;
    if (o.sync !== "unreadable") o.sync = "saving";
    this.#show();
    void this.#persist();
    void this.push();
  }

  /** Sends unsaved changes, merging first if another device was faster. */
  push(): Promise<void> {
    return (this.#pushing ??= this.#push().finally(() => {
      this.#pushing = null;
      // A change made while the last one was being sent.
      if (this.#open?.dirty && this.#open.sync === "saving") void this.push();
    }));
  }
  async #push() {
    clearTimeout(this.#timer);
    const o = this.#open;
    if (!o || !o.dirty || o.sync === "unreadable") return;
    for (let i = 0; i < 8; i++) {
      const doc = o.doc;
      const base = o.rev;
      o.sync = "saving";
      this.#show();
      try {
        const vault = await C.sealDoc(o.key, o.id, base + 1, doc);
        const r = await this.#deps.call("vault", { base, vault });
        if (this.#open !== o) return;
        o.rev = Number(r.rev);
        if (o.doc === doc) {
          o.dirty = false;
          o.sync = "saved";
          await this.#persist();
          if (this.#open === o) this.#show();
          return;
        }
      } catch (e) {
        if (this.#open !== o) return;
        if (e instanceof ApiError && e.code === "changed") {
          if (!(await this.#take(o, Number(e.data.rev), String(e.data.vault)))) return;
          continue;
        }
        return this.#failed(o, e);
      }
    }
    // Eight other devices in a row were faster: let them finish.
    this.#failed(o, new ApiError("offline"));
  }

  /** Fetches what other devices saved. */
  async pull(): Promise<void> {
    const o = this.#open;
    if (!o || this.#pushing) return;
    try {
      const r = await this.#deps.call(`vault?rev=${o.rev}`);
      if (this.#open !== o || this.#pushing) return;
      if (typeof r.vault === "string" && !(await this.#take(o, Number(r.rev), r.vault))) return;
      if (o.dirty) await this.push();
      else {
        o.sync = "saved";
        await this.#persist();
        this.#show();
      }
    } catch (e) {
      if (this.#open === o) this.#failed(o, e);
    }
  }

  /** Joins the server's revision with what is open here. */
  async #take(o: Open, rev: number, sealed: string): Promise<boolean> {
    const theirs = readDoc(await C.openDoc(o.key, o.id, rev, sealed));
    if (this.#open !== o) return false;
    if (!theirs) {
      o.sync = "unreadable";
      this.#show();
      return false;
    }
    const joined = mergeDocs(theirs, o.doc);
    const mine = !sameDoc(joined, theirs);
    if (mine && o.dirty && !sameDoc(joined, o.doc)) o.merged++;
    o.dirty = mine;
    o.doc = joined;
    o.rev = rev;
    await this.#persist();
    this.#show();
    return true;
  }

  #failed(o: Open, e: unknown) {
    if (e instanceof ApiError && e.code === "signed_out") return this.#ended(o);
    if (e instanceof ApiError && e.code === "too_large") o.sync = "full";
    else if (o.dirty) {
      o.sync = "waiting";
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => void this.push(), this.#deps.retry ?? 30_000);
    }
    this.#show();
  }

  #ended(o: Open) {
    if (o.dirty) this.#orphan = { id: o.id, doc: o.doc };
    this.#open = null;
    clearTimeout(this.#timer);
    void this.#deps.store.clear().catch(() => {});
    this.#show({ status: "ended", login: o.login });
  }
  /** From "ended" to the page without a cabinet. */
  leaveEnded(): void {
    this.#orphan = null;
    this.#show();
  }

  // --- the copy on this device --------------------------------------------------------
  async #readCopy(copy: { id: string; key: CryptoKey; sealed: string }) {
    const x = (await C.openDoc(copy.key, `${copy.id}/device`, 0, copy.sealed)) as { login: string; rev: number; dirty: boolean; doc: unknown } | null;
    const doc = x && readDoc(x.doc);
    return x && doc ? { login: x.login, rev: x.rev, dirty: x.dirty, doc } : null;
  }
  async #persist(first = false): Promise<void> {
    const o = this.#open;
    if (!o) return;
    try {
      if (!o.stay) {
        if (first) await this.#deps.store.clear();
        return;
      }
      if (!first) {
        const now = await this.#deps.store.read();
        // Signed out in another tab: don't bring the copy back.
        if (!now || now.id !== o.id) return;
        const saved = await this.#readCopy(now);
        // Another tab may have written something this one hasn't seen.
        if (saved?.dirty && !sameDoc(saved.doc, o.doc)) {
          const joined = mergeDocs(saved.doc, o.doc);
          if (!sameDoc(joined, o.doc)) {
            o.doc = joined;
            o.dirty = true;
          }
        }
      }
      const { login, rev, dirty, doc } = o;
      const sealed = await C.sealDoc(o.key, `${o.id}/device`, 0, { login, rev, dirty, doc });
      if (this.#open === o) await this.#deps.store.write({ id: o.id, key: o.key, sealed });
    } catch {
      // Storage is full or forbidden: the cabinet still works, only from the server.
      if (first) o.stay = false;
    }
  }

  // --- the account ----------------------------------------------------------------------
  #need(): Open {
    if (!this.#open) throw new ApiError("signed_out");
    return this.#open;
  }
  /** Runs an account request; if it turns out this device was signed out, the whole page learns it. */
  async #ask(path: string, body?: object) {
    const o = this.#need();
    try {
      return await this.#deps.call(path, body);
    } catch (e) {
      if (e instanceof ApiError && e.code === "signed_out" && this.#open === o) this.#ended(o);
      throw e;
    }
  }

  async devices(): Promise<Device[]> {
    const { key, id } = this.#need();
    const r = await this.#ask("sessions");
    const rows = r.sessions as { sid: string; label: string; seen: number }[];
    return Promise.all(rows.map(async (s) => ({ sid: s.sid, seen: s.seen, here: s.sid === r.sid, name: s.label ? await C.openText(key, id, s.label) : null })));
  }
  async signOutDevice(sid: string): Promise<void> {
    await this.#ask("logout", { sid });
  }
  async signOutOthers(): Promise<void> {
    await this.#ask("logout", { others: true });
  }

  /** Leaves the cabinet on this device. Works offline too: the local copy goes at once. */
  async signOut(): Promise<void> {
    this.#open = null;
    this.#orphan = null;
    clearTimeout(this.#timer);
    await this.#deps.store.clear().catch(() => {});
    this.#show();
    await this.#deps.call("logout", {}).catch(() => {});
  }

  async #rawKey(password: string): Promise<{ pw: C.Credentials; raw: C.Bytes }> {
    const o = this.#need();
    const pw = await C.fromPassword(o.login, password, this.#deps.kdf);
    const raw = await C.unwrapKey(pw, String((await this.#ask("key", { auth: pw.auth })).key));
    if (!raw) throw new ApiError("server");
    return { pw, raw };
  }
  async changePassword(old: string, next: string): Promise<void> {
    const { pw, raw } = await this.#rawKey(old);
    const fresh = await C.fromPassword(this.#need().login, next, this.#deps.kdf);
    const keyPw = await C.wrapKey(fresh, raw);
    raw.fill(0);
    await this.#ask("password", { auth: pw.auth, newAuth: fresh.auth, keyPw });
  }
  async replaceRecoveryKey(password: string): Promise<string> {
    const { pw, raw } = await this.#rawKey(password);
    const text = C.newRecoveryKey();
    const rec = await C.fromRecoveryKey(pw.id, C.readRecoveryKey(text)!);
    const keyRec = await C.wrapKey(rec, raw);
    raw.fill(0);
    await this.#ask("recovery-key", { auth: pw.auth, recAuth: rec.auth, keyRec });
    return text;
  }
  /** Deletes the cabinet from the server and this device; other devices lose it at their next contact. */
  async erase(password: string): Promise<void> {
    const pw = await C.fromPassword(this.#need().login, password, this.#deps.kdf);
    await this.#ask("erase", { auth: pw.auth });
    this.#open = null;
    clearTimeout(this.#timer);
    await this.#deps.store.clear().catch(() => {});
    this.#show();
  }
}
