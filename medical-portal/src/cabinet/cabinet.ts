// The signed-in cabinet: holds the open vault, saves it, and keeps it in step
// with the person's other devices. No React in here (see useCabinet.ts).
import { CONSENT } from "./consent";
import * as api from "./api";
import { ApiError } from "./api";
import * as C from "./crypto";
import type { LocalCopy, LocalStore } from "./localCopy";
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
  | { status: "ended"; login: string; unsaved: boolean }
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
  /** The copy put aside on this device ("left/…") that `doc` contains; goes once the server has it. */
  aside?: string;
  /** This device couldn't keep the last copy (its storage is full): unsent changes are only in this page. */
  unkept?: boolean;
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
  #orphans = new Map<string, { doc: VaultDoc; stored: boolean }>();
  /** A cabinet whose creation got no answer: trying again must give the same recovery key. */
  #attempt: { id: string; auth: string; code: string; raw: C.Bytes } | null = null;
  /** Changes of what this device keeps, one after another. */
  #disk: Promise<unknown> = Promise.resolve();

  constructor(deps: Deps) {
    this.#deps = deps;
  }

  get state(): CabinetState {
    return this.#state;
  }
  /** Closing the page now would lose changes. */
  get atRisk(): boolean {
    const o = this.#open;
    return (!!o && o.sync !== "saved" && (!o.stay || !!o.unkept || o.sync === "full")) || [...this.#orphans.values()].some((x) => !x.stored);
  }
  subscribe = (f: () => void) => {
    this.#listeners.add(f);
    return () => void this.#listeners.delete(f);
  };
  #show(state?: CabinetState) {
    const o = this.#open;
    this.#state = state ?? (o ? { status: "open", login: o.login, doc: o.doc, sync: o.sync, stay: o.stay && !o.unkept, merged: o.merged } : { status: "none" });
    this.#listeners.forEach((f) => f());
  }

  // --- getting in ----------------------------------------------------------------

  /** At page start: opens the copy kept on this device, if there is one. */
  async start(): Promise<void> {
    try {
      const copy = await this.#deps.store.get("me");
      const saved = copy && (await this.#readCopy(copy, copy.key));
      if (saved) {
        this.#open = { id: copy.id, key: copy.key!, stay: true, sync: saved.dirty ? "saving" : "saved", merged: 0, ...saved };
        this.#show();
        void this.pull();
        return;
      }
      // Written by a newer version of the site, perhaps: wait without the key for the next sign-in.
      if (copy?.sealed && !(await this.#deps.store.get(`left/${copy.id}`))) await this.#deps.store.put(`left/${copy.id}`, { id: copy.id, sealed: copy.sealed });
      if (copy) await this.#deps.store.swap("me", copy, null);
    } catch {
      /* no storage in this browser or window: sign in as usual */
    }
    this.#show();
    await this.#goodbye();
  }

  /** Creates the cabinet and returns its recovery key, which exists nowhere else. */
  async create(login: string, password: string, stay: boolean, doc: VaultDoc = emptyDoc()): Promise<string> {
    await this.#goodbye();
    const pw = await C.fromPassword(login, password, this.#deps.kdf);
    const old = this.#attempt;
    const again = old?.id === pw.id && old.auth === pw.auth;
    const { code, raw } = (this.#attempt = again ? old : { id: pw.id, auth: pw.auth, code: C.newRecoveryKey(), raw: C.newVaultKey() });
    const rec = await C.fromRecoveryKey(pw.id, C.readRecoveryKey(code)!);
    const key = await C.usable(raw);
    try {
      await this.#deps.call("create", {
        id: pw.id,
        auth: pw.auth,
        recAuth: rec.auth,
        keyPw: await C.wrapKey(pw, raw),
        keyRec: await C.wrapKey(rec, raw),
        vault: await C.sealDoc(key, pw.id, 1, doc),
        stay,
        consent: CONSENT,
      });
      await this.#enter({ id: pw.id, login: login.trim(), key, doc, rev: 1, dirty: false, stay, sync: "saved", merged: 0 });
    } catch (e) {
      // Only an unanswered request may have worked after all.
      if (!(e instanceof ApiError) || e.code !== "taken" || !again) {
        if (!(e instanceof ApiError) || (e.code !== "offline" && e.code !== "server")) this.#attempt = null;
        throw e;
      }
      const r = await this.#deps.call("login", { id: pw.id, auth: pw.auth, stay }).catch((x) => {
        throw x instanceof ApiError && x.code === "wrong" ? e : x;
      });
      await this.#unlock(pw, login, stay, String(r.key), r);
      this.save(doc);
    }
    this.#attempt = null;
    raw.fill(0);
    return code;
  }

  async signIn(login: string, password: string, stay: boolean): Promise<void> {
    await this.#goodbye();
    const pw = await C.fromPassword(login, password, this.#deps.kdf);
    const r = await this.#deps.call("login", { id: pw.id, auth: pw.auth, stay });
    await this.#unlock(pw, login, stay, String(r.key), r);
  }

  /** A new password by recovery key. Every other device is signed out. */
  async recover(login: string, recoveryKey: string, password: string, stay: boolean): Promise<void> {
    const bytes = C.readRecoveryKey(recoveryKey);
    if (!bytes) throw new ApiError("wrong");
    await this.#goodbye();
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
    const kept = await this.#moveIn(o);
    // Signed in over an open cabinet: what it hadn't sent waits like that of an ended session.
    if (this.#open?.dirty) this.#orphan(this.#open);
    this.#open = o;
    const orphan = this.#orphans.get(o.id);
    if (orphan) kept.push(orphan.doc);
    this.#orphans.delete(o.id);
    void C.sealText(o.key, o.id, this.#deps.device)
      .then((label) => this.#call(o, "label", { label }))
      .catch(() => {});
    this.#show();
    this.save(kept.reduce(mergeDocs, o.doc));
    // Everything that waited here has reached the server before.
    if (o.aside && !o.dirty) void this.#settled(o);
  }

  // --- saving ----------------------------------------------------------------------

  /** Changes what is open now, whatever another device has added since the screen was drawn. */
  update(change: (doc: VaultDoc) => VaultDoc): void {
    if (this.#open) this.save(change(this.#open.doc));
  }
  /** Shows the change at once, then saves it in the background. Joins, never replaces: `doc` may be older than what is open. */
  save(doc: VaultDoc): void {
    const o = this.#open;
    if (!o) return;
    doc = mergeDocs(o.doc, doc);
    if (sameDoc(doc, o.doc)) return;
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
        const r = await this.#call(o, "vault", { base, vault });
        if (this.#open !== o) return;
        o.rev = Number(r.rev);
        if (o.doc === doc) {
          o.dirty = false;
          return await this.#settled(o);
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
    if (!o) return this.#goodbye();
    if (await this.#leftInOtherTab(o)) return this.#goodbye();
    if (this.#pushing) return;
    await this.#gather(o);
    if (this.#open !== o || this.#pushing) return;
    try {
      const r = await this.#call(o, `vault?rev=${o.rev}`);
      if (this.#open !== o || this.#pushing) return;
      if (typeof r.vault === "string" && !(await this.#take(o, Number(r.rev), r.vault))) return;
      if (o.dirty) await this.push();
      else await this.#settled(o);
    } catch (e) {
      if (this.#open === o) this.#failed(o, e);
    }
  }

  /** The server has everything this page knows of. Unless another tab has left something on this device: then that goes too. */
  async #settled(o: Open) {
    await this.#persist();
    if (this.#open !== o) return;
    if (o.dirty) {
      o.sync = "saving";
      this.#show();
      void this.push();
      return;
    }
    const { aside } = o;
    if (aside) {
      o.aside = undefined;
      await this.#queue(async (disk) => void (await disk.swap(`left/${o.id}`, { id: o.id, sealed: aside }, null)));
      if (this.#open !== o || o.dirty) return;
    }
    o.sync = "saved";
    this.#show();
  }
  /** Before signing out: sends what can be sent, and tells whether nothing on this device would be lost. */
  async allSent(): Promise<boolean> {
    const o = this.#open;
    if (!o) return true;
    await this.#pushing;
    await this.#gather(o);
    await this.#persist();
    if (o.dirty) await this.push();
    return this.#open !== o || !o.dirty;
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
    if (e instanceof C.TooLarge || (e instanceof ApiError && e.code === "too_large")) o.sync = "full";
    else if (o.dirty) {
      o.sync = "waiting";
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => void this.push(), this.#deps.retry ?? 30_000);
    }
    this.#show();
  }

  #orphan({ id, doc }: Open) {
    const there = this.#orphans.get(id);
    this.#orphans.set(id, { doc: there ? mergeDocs(there.doc, doc) : doc, stored: false });
  }
  #ended(o: Open) {
    if (o.dirty) this.#orphan(o);
    this.#open = null;
    clearTimeout(this.#timer);
    void this.#queue(async (disk) => {
      if (!o.stay) return;
      for (let i = 0; i < 5; i++) {
        // Another tab, maybe closed by now, may have written what this one hasn't seen.
        const copy = await disk.get("me");
        const saved = copy?.id === o.id ? await this.#readCopy(copy, o.key) : null;
        const docs = [...(o.dirty ? [o.doc] : []), ...(saved?.dirty ? [saved.doc] : [])];
        if (docs.length) {
          await this.#putAside(disk, o, docs);
          const orphan = this.#orphans.get(o.id);
          if (orphan) orphan.stored = true;
          else if (this.#state.status === "ended") this.#state = { ...this.#state, unsaved: true };
        }
        if (copy?.id !== o.id || (await disk.swap("me", copy, null))) return;
      }
    }).then(() => this.#state.status === "ended" && this.#show(this.#state));
    this.#show({ status: "ended", login: o.login, unsaved: o.dirty });
  }
  /** From "ended" to the page without a cabinet. Unsaved changes still wait for the next sign-in. */
  leaveEnded(): void {
    this.#show();
  }

  // --- the copy on this device --------------------------------------------------------
  #queue(act: (disk: LocalStore) => Promise<void>): Promise<void> {
    const run = this.#disk.then(() => act(this.#deps.store)).catch(() => {});
    this.#disk = run;
    return run;
  }
  #sealCopy({ id, key, login, rev, dirty, doc }: Pick<Open, "id" | "key" | "login" | "rev" | "dirty" | "doc">): Promise<string> {
    return C.sealDoc(key, `${id}/device`, 0, { login, rev, dirty, doc });
  }
  /** Keeps unsent work on this device without its key, together with what already waits there. Returns the copy. */
  async #putAside(disk: LocalStore, o: Pick<Open, "id" | "key" | "login" | "rev">, docs: VaultDoc[]): Promise<string> {
    const there = await this.#readCopy(await disk.get(`left/${o.id}`), o.key);
    const doc = [...docs, ...(there ? [there.doc] : [])].reduce(mergeDocs);
    const sealed = await this.#sealCopy({ id: o.id, key: o.key, login: o.login, rev: o.rev, dirty: true, doc });
    await disk.put(`left/${o.id}`, { id: o.id, sealed });
    return sealed;
  }
  /** Joins what an ended session of this cabinet, in another tab, put aside here. */
  #gather(o: Open): Promise<void> {
    return this.#queue(async (disk) => {
      const copy = await disk.get(`left/${o.id}`);
      if (!copy?.sealed || copy.sealed === o.aside) return;
      const there = await this.#readCopy(copy, o.key);
      if (!there || this.#open !== o) return;
      const joined = mergeDocs(o.doc, there.doc);
      if (!sameDoc(joined, o.doc)) {
        o.doc = joined;
        o.dirty = true;
      }
      o.aside = copy.sealed;
    });
  }
  async #readCopy(copy: LocalCopy | null, key: CryptoKey | undefined) {
    if (!copy?.sealed || !key) return null;
    const x = (await C.openDoc(key, `${copy.id}/device`, 0, copy.sealed)) as { login: string; rev: number; dirty: boolean; doc: unknown } | null;
    const doc = x && readDoc(x.doc);
    return x && doc ? { login: x.login, rev: x.rev, dirty: x.dirty, doc } : null;
  }
  /** Takes over this device's storage. Returns what an earlier session of the same cabinet left unsaved here. */
  async #moveIn(o: Open): Promise<VaultDoc[]> {
    const left: VaultDoc[] = [];
    await this.#queue(async (disk) => {
      const before = await disk.get("me");
      const saved = await this.#readCopy(before, before?.key);
      if (before && saved?.dirty) {
        if (before.id === o.id) left.push(saved.doc);
        // Someone else's: put aside, without the key, for when they sign in.
        else await this.#putAside(disk, { id: before.id, key: before.key!, login: saved.login, rev: saved.rev }, [saved.doc]);
      }
      const copy = await disk.get(`left/${o.id}`);
      const there = await this.#readCopy(copy, o.key);
      if (there) {
        left.push(there.doc);
        o.aside = copy!.sealed;
      }
      await disk.del("bye");
      if (o.stay) {
        const all = { ...o, doc: left.reduce(mergeDocs, o.doc), dirty: left.length > 0 };
        // Storage may be full or forbidden: the cabinet still works, only from the server.
        await this.#sealCopy(all).then((sealed) => disk.put("me", { id: o.id, key: o.key, sealed })).catch(() => (o.stay = false));
      }
      if (!o.stay) {
        // Until the server has it, unsent work stays here without its key.
        if (before?.id === o.id && saved?.dirty) o.aside = await this.#putAside(disk, o, [saved.doc]).catch(() => undefined);
        await disk.del("me");
      }
    });
    return left;
  }
  /** Signed out without a connection in another tab of this browser: this one closes too. */
  async #leftInOtherTab(o: Open): Promise<boolean> {
    const bye = await this.#deps.store.get("bye").catch(() => null);
    if (bye?.id !== o.id || this.#open !== o) return false;
    this.#ended(o);
    return true;
  }
  async #persist(): Promise<void> {
    const o = this.#open;
    if (!o?.stay) return;
    let kept = false;
    await this.#queue(async (disk) => {
      kept = await this.#write(disk, o);
    });
    if (this.#open !== o || !!o.unkept === !kept) return;
    o.unkept = !kept;
    this.#show();
  }
  /** False if this device can't keep the copy. */
  async #write(disk: LocalStore, o: Open): Promise<boolean> {
    for (let i = 0; i < 5; i++) {
      const now = await disk.get("me");
      // Signed out in another tab: don't bring the copy back.
      if (this.#open !== o || now?.id !== o.id) return this.#open !== o || !o.dirty;
      const saved = await this.#readCopy(now, o.key);
      // Another tab may have written something this one hasn't seen.
      if (saved?.dirty) {
        const joined = mergeDocs(saved.doc, o.doc);
        if (!sameDoc(joined, o.doc)) {
          o.doc = joined;
          o.dirty = true;
        }
      }
      if (await disk.swap("me", now, { id: o.id, key: o.key, sealed: await this.#sealCopy(o) })) return true;
    }
    return false;
  }
  /** Removes everything this device keeps of a cabinet. */
  #wipe(id: string): Promise<void> {
    return this.#queue(async (disk) => {
      await disk.del(`left/${id}`);
      const copy = await disk.get("me");
      if (copy?.id === id) await disk.swap("me", copy, null);
    });
  }
  /** Signing out offline leaves the session open on the server: this ends it at the next contact. */
  async #goodbye(): Promise<void> {
    await this.#queue(async (disk) => {
      const bye = await disk.get("bye");
      if (!bye) return;
      try {
        await this.#deps.call("logout", {}, bye.id);
      } catch (e) {
        if (!(e instanceof ApiError) || e.code !== "signed_out") return;
      }
      await disk.del("bye");
    });
  }

  // --- the account ----------------------------------------------------------------------
  #need(): Open {
    if (!this.#open) throw new ApiError("signed_out");
    return this.#open;
  }
  /** A request of a signed-in page: names its cabinet, because the browser may be signed in to another by now. */
  #call(o: Open, path: string, body?: object) {
    return this.#deps.call(path, body, o.id);
  }
  /** Runs an account request; if it turns out this device was signed out, the whole page learns it. */
  async #ask(path: string, body?: object) {
    const o = this.#need();
    try {
      return await this.#call(o, path, body);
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
    const o = this.#open;
    if (!o) return;
    this.#open = null;
    clearTimeout(this.#timer);
    await this.#wipe(o.id);
    this.#show();
    try {
      await this.#call(o, "logout", {});
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== "signed_out") await this.#queue((disk) => disk.put("bye", { id: o.id }));
    }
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
  /** Makes a new recovery key. The old one works until `use` succeeds, so the person can save the new one first. */
  async newRecoveryKey(password: string): Promise<{ code: string; use: () => Promise<void> }> {
    const { pw, raw } = await this.#rawKey(password);
    const code = C.newRecoveryKey();
    const rec = await C.fromRecoveryKey(pw.id, C.readRecoveryKey(code)!);
    const keyRec = await C.wrapKey(rec, raw);
    raw.fill(0);
    return { code, use: async () => void (await this.#ask("recovery-key", { auth: pw.auth, recAuth: rec.auth, keyRec })) };
  }
  /** Deletes the cabinet from the server and this device; other devices lose it at their next contact. */
  async erase(password: string): Promise<void> {
    const pw = await C.fromPassword(this.#need().login, password, this.#deps.kdf);
    await this.#ask("erase", { auth: pw.auth });
    this.#open = null;
    clearTimeout(this.#timer);
    await this.#wipe(pw.id);
    this.#show();
  }
}
