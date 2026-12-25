// The real client against the real server (SQLite in memory): what the person
// relies on, and what someone hostile would try.
import { webcrypto } from "node:crypto";
import { argon2id } from "@noble/hashes/argon2.js";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "../src/cabinet/api";
import { Cabinet, type Deps } from "../src/cabinet/cabinet";
import { CONSENT } from "../src/cabinet/consent";
import * as C from "../src/cabinet/crypto";
import type { LocalCopy, LocalStore, Slot } from "../src/cabinet/localCopy";
import { weakness } from "../src/cabinet/password";
import { emptyDoc, getWorkbook, mergeDocs, putWorkbook, type VaultDoc } from "../src/cabinet/vaultDoc";
import type { ParsedWorkbook } from "../src/types";
import { handleApi, MAX_VAULT, tidy } from "./api";
import { openDb } from "./node";
import { network } from "./worker";

const SITE = "https://cabinet.example";
const SECRET = "x".repeat(40);
const PW = "чотири випадкові слова тут";

beforeAll(() => {
  Object.assign(C.KDF.password, { m: 64, t: 1 });
  Object.assign(C.KDF.login, { m: 64, t: 1 });
});

let db: ReturnType<typeof openDb>;
let clock: number;
let wire: string[];
beforeEach(() => {
  db = openDb();
  clock = 1_800_000_000_000;
  wire = [];
});

/** A browser: its own cookies, storage and network. */
function device(ip = "203.0.113.1") {
  const jar = new Map<string, string>();
  /** `lose`: the server gets the request, but its answer never arrives. */
  const net = { up: true, lose: false };
  const disk = new Map<Slot, LocalCopy>();
  const store: LocalStore = {
    get: async (k) => disk.get(k) ?? null,
    put: async (k, v) => void disk.set(k, v),
    del: async (k) => void disk.delete(k),
    swap: async (k, was, v) => {
      if (disk.get(k)?.sealed !== was.sealed) return false;
      if (v) disk.set(k, v);
      else disk.delete(k);
      return true;
    },
  };
  const raw = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const req = new Request(`${SITE}/api/${path}`, {
      method,
      ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
      headers: {
        origin: SITE,
        "x-cabinet": "1",
        "content-type": "application/json",
        cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
        ...headers,
      },
    });
    if (typeof body !== "string") wire.push(JSON.stringify(body ?? ""));
    const res = await handleApi(req, { db, secret: SECRET, ip, now: clock });
    const set = /^([^=]+)=([^;]*)(.*)$/.exec(res.headers.get("set-cookie") ?? "");
    if (set) (/Max-Age=0/.test(set[3]) ? jar.delete(set[1]) : jar.set(set[1], set[2]));
    return res;
  };
  const deps: Deps = {
    kdf: async ({ secret, salt, ...o }) => argon2id(secret, salt, o) as C.Bytes,
    store,
    device: "Тест, Chrome",
    retry: 1e9,
    call: async (path, body, account = "1") => {
      if (!net.up) throw new ApiError("offline");
      const res = await raw(body ? "POST" : "GET", path, body, { "x-cabinet": account });
      if (net.lose) throw new ApiError("offline");
      const data = (await res.json()) as Record<string, unknown>;
      if (res.ok) return data;
      throw new ApiError(data.error as "wrong", data);
    },
  };
  return { cabinet: new Cabinet(deps), deps, raw, jar, net, store, disk: () => disk.get("me") ?? null, left: () => [...disk.keys()].filter((k) => k !== "me") };
}
const doc = (...names: string[]): VaultDoc => {
  const d = emptyDoc();
  for (const [i, n] of names.entries()) d.people[n] = { name: `Ім'я ${n}`, u: i + 1 };
  return d;
};
const names = (c: Cabinet) => (c.state.status === "open" ? Object.keys(c.state.doc.people).sort() : c.state.status);
const add = (c: Cabinet, ...n: string[]) => {
  if (c.state.status !== "open") throw new Error("closed");
  c.save(mergeDocs(c.state.doc, doc(...n)));
};
const settle = async (c: Cabinet) => {
  await c.push();
  await c.push();
  // What this device keeps is written a moment later.
  await new Promise((r) => setTimeout(r, 15));
};
const code = (p: Promise<unknown>) => p.then(() => "ok", (e: ApiError) => e.code);

describe("one cabinet on several devices", () => {
  it("opens the same history anywhere with login and password", async () => {
    const a = device();
    const key = await a.cabinet.create("Kalyna-27", PW, false, doc("я"));
    expect(key).toHaveLength(39);
    const b = device("198.51.100.7");
    await b.cabinet.signIn(" kalyna-27", PW, true);
    expect(names(b.cabinet)).toEqual(["я"]);
    add(b.cabinet, "мама");
    await settle(b.cabinet);
    await a.cabinet.pull();
    expect(names(a.cabinet)).toEqual(["мама", "я"].sort());
    expect(await code(device().cabinet.create("KALYNA-27", PW, false))).toBe("taken");
  });

  it("joins changes made on two devices at the same time and offline", async () => {
    const a = device();
    const b = device();
    await a.cabinet.create("two", PW, true, doc("0"));
    await b.cabinet.signIn("two", PW, true);
    a.net.up = false;
    add(a.cabinet, "a");
    await settle(a.cabinet);
    expect(a.cabinet.state).toMatchObject({ sync: "waiting" });
    add(b.cabinet, "b");
    await settle(b.cabinet);
    a.net.up = true;
    await settle(a.cabinet);
    expect(a.cabinet.state).toMatchObject({ sync: "saved", merged: 1 });
    await b.cabinet.pull();
    expect(names(a.cabinet)).toEqual(["0", "a", "b"]);
    expect(names(b.cabinet)).toEqual(["0", "a", "b"]);
  });

  it("keeps offline work through a page reload on a device that stays signed in", async () => {
    const a = device();
    await a.cabinet.create("stay", PW, true, doc("0"));
    a.net.up = false;
    add(a.cabinet, "offline");
    await settle(a.cabinet);
    const again = new Cabinet(a.deps);
    await again.start();
    expect(names(again)).toEqual(["0", "offline"]);
    a.net.up = true;
    await again.pull();
    await settle(again);
    const b = device();
    await b.cabinet.signIn("stay", PW, false);
    expect(names(b.cabinet)).toEqual(["0", "offline"]);
  });

  it("leaves nothing on a device that doesn't stay signed in, or that signed out", async () => {
    const a = device();
    await a.cabinet.create("gone", PW, false, doc("0"));
    expect(a.disk()).toBeNull();
    const b = device();
    await b.cabinet.signIn("gone", PW, true);
    expect(b.disk()).not.toBeNull();
    expect(JSON.stringify(b.disk())).not.toMatch(/gone|Ім/);
    await expect(webcrypto.subtle.exportKey("raw", b.disk()!.key as webcrypto.CryptoKey)).rejects.toThrow();
    b.net.up = false;
    await b.cabinet.signOut();
    expect([b.disk(), b.cabinet.state.status]).toEqual([null, "none"]);
  });

  it("signs out another device, wipes it, and returns its unsaved work at the next sign-in", async () => {
    const a = device();
    const b = device();
    await a.cabinet.create("lost", PW, true, doc("0"));
    await b.cabinet.signIn("lost", PW, true);
    await new Promise((r) => setTimeout(r, 20));
    const list = await a.cabinet.devices();
    expect(list.map((d) => d.name)).toEqual(["Тест, Chrome", "Тест, Chrome"]);
    b.net.up = false;
    add(b.cabinet, "unsaved");
    await settle(b.cabinet);
    await a.cabinet.signOutDevice(list.find((d) => !d.here)!.sid);
    b.net.up = true;
    await settle(b.cabinet);
    expect([b.cabinet.state, b.disk()]).toMatchObject([{ status: "ended", unsaved: true }, null]);
    // The page is closed and opened again: what's left can't be read without the password.
    await new Promise((r) => setTimeout(r, 20));
    const again = new Cabinet(b.deps);
    await again.start();
    expect([again.state.status, b.left().length]).toEqual(["none", 1]);
    expect((await b.store.get(b.left()[0]))!.key).toBeUndefined();
    await again.signIn("lost", PW, true);
    await settle(again);
    expect(b.left()).toEqual([]);
    await a.cabinet.pull();
    expect(names(a.cabinet)).toEqual(["0", "unsaved"]);
  });

  it("two people's cabinets in tabs of one browser never mix", async () => {
    const mum = device();
    const dad = new Cabinet(mum.deps);
    await mum.cabinet.create("mum", PW, true, doc("mum"));
    mum.net.up = false;
    add(mum.cabinet, "mum offline");
    await settle(mum.cabinet);
    mum.net.up = true;
    await dad.create("dad", PW, true, doc("dad"));
    add(mum.cabinet, "mum 2");
    await settle(mum.cabinet);
    expect(mum.cabinet.state.status).toBe("ended");
    await mum.cabinet.signOut();
    add(dad, "dad 2");
    await settle(dad);
    expect(dad.state).toMatchObject({ sync: "saved" });
    expect(mum.disk()).not.toBeNull();
    const other = device();
    await other.cabinet.signIn("dad", PW, false);
    expect(names(other.cabinet)).toEqual(["dad", "dad 2"]);
    // Nothing Mum entered is lost: it joins when she signs in here again.
    await new Promise((r) => setTimeout(r, 20));
    const later = new Cabinet(mum.deps);
    await later.signIn("mum", PW, false);
    await settle(later);
    expect(names(later)).toEqual(["mum", "mum 2", "mum offline"]);
  });

  it("saving something made from an older state keeps what has arrived since", async () => {
    const a = device();
    const b = device();
    const wb = (...days: number[]): ParsedWorkbook => ({
      fileName: "", info: [], events: [], person: {},
      data: [{ name: "Blood", categories: ["c"], dates: [], markers: [{ nameEn: "ALT", nameUa: "", category: "c", standard: { kind: "none" as const, raw: "" }, biohacker: { kind: "none" as const, raw: "" }, measurements: days.map((d) => ({ date: new Date(2024, 0, d), raw: String(d), value: { kind: "number" as const, numeric: d, text: String(d) } })) }] }],
    });
    const days = (c: Cabinet) => (c.state.status === "open" ? getWorkbook(c.state.doc, "p")!.data[0].markers[0].measurements.map((m) => m.raw) : []);
    await a.cabinet.create("form", PW, true, putWorkbook(emptyDoc(), "p", "Я", wb(1), 1));
    await b.cabinet.signIn("form", PW, true);
    if (a.cabinet.state.status !== "open") throw new Error();
    const whenOpened = a.cabinet.state.doc;
    b.cabinet.update((d) => putWorkbook(d, "p", "Я", wb(1, 2)));
    await settle(b.cabinet);
    await a.cabinet.pull();
    a.cabinet.save(putWorkbook(whenOpened, "p", "Я", wb(1, 3)));
    await settle(a.cabinet);
    await b.cabinet.pull();
    expect([days(a.cabinet), days(b.cabinet)]).toEqual([["1", "2", "3"], ["1", "2", "3"]]);
  });

  it("signing out offline ends the session on the server at the next contact", async () => {
    const a = device();
    await a.cabinet.create("bye", PW, true, doc("0"));
    a.net.up = false;
    await a.cabinet.signOut();
    a.net.up = true;
    expect(db.raw.prepare("SELECT count(*) AS n FROM sessions").get()).toEqual({ n: 1 });
    await new Cabinet(a.deps).start();
    expect(db.raw.prepare("SELECT count(*) AS n FROM sessions").get()).toEqual({ n: 0 });
    expect(a.left()).toEqual([]);
  });
});

describe("password and recovery key", () => {
  it("changes the password, signs out the others, and the recovery key still works", async () => {
    const a = device();
    const b = device();
    const key = await a.cabinet.create("pw", PW, true, doc("0"));
    await b.cabinet.signIn("pw", PW, true);
    expect(await code(a.cabinet.changePassword("не той пароль зовсім", "новий довгий пароль 9"))).toBe("wrong");
    await a.cabinet.changePassword(PW, "новий довгий пароль 9");
    await a.cabinet.pull();
    expect(a.cabinet.state.status).toBe("open");
    await b.cabinet.pull();
    expect(b.cabinet.state.status).toBe("ended");
    expect(await code(b.cabinet.signIn("pw", PW, false))).toBe("wrong");
    await b.cabinet.recover("pw", key.toLowerCase().replaceAll("-", " "), "третій довгий пароль 3", false);
    expect(names(b.cabinet)).toEqual(["0"]);
    await a.cabinet.pull();
    expect(a.cabinet.state.status).toBe("ended");
    await a.cabinet.signIn("pw", "третій довгий пароль 3", false);
    const { code: fresh, use } = await a.cabinet.newRecoveryKey("третій довгий пароль 3");
    // Until it's confirmed, and whatever happens to the answer, a key the person has seen works.
    expect(await code(device().cabinet.recover("pw", key, "третій довгий пароль 3", false))).toBe("ok");
    await a.cabinet.signIn("pw", "третій довгий пароль 3", false);
    a.net.lose = true;
    expect(await code(use())).toBe("offline");
    a.net.lose = false;
    expect(await code(use())).toBe("ok");
    expect(await code(device().cabinet.recover("pw", key, PW, false))).toBe("wrong");
    expect(await code(device().cabinet.recover("pw", fresh, PW, false))).toBe("ok");
  });

  it("erases everything, only with the password", async () => {
    const a = device();
    const b = device();
    await a.cabinet.create("bye", PW, true, doc("0"));
    await b.cabinet.signIn("bye", PW, true);
    expect(await code(a.cabinet.erase("не той пароль зовсім"))).toBe("wrong");
    await a.cabinet.erase(PW);
    for (const t of ["accounts", "sessions"]) expect(db.raw.prepare(`SELECT count(*) AS n FROM ${t}`).get()).toEqual({ n: 0 });
    await b.cabinet.pull();
    await settle(b.cabinet);
    expect([b.cabinet.state.status, b.disk(), a.disk()]).toEqual(["ended", null, null]);
  });

  it("creating again after a lost answer opens the same cabinet with the same key", async () => {
    const a = device();
    a.net.lose = true;
    expect(await code(a.cabinet.create("lost", PW, false, doc("0")))).toBe("offline");
    a.net.lose = false;
    const key = await a.cabinet.create("lost", PW, false, doc("0", "1"));
    await settle(a.cabinet);
    const b = device();
    expect(await code(b.cabinet.recover("lost", key, PW, false))).toBe("ok");
    expect(names(b.cabinet)).toEqual(["0", "1"]);
    // Someone else's login is still just taken.
    expect(await code(device().cabinet.create("lost", PW, false))).toBe("taken");
  });

  it("a password that changed a moment ago neither opens nor changes anything", async () => {
    const a = device();
    await a.cabinet.create("race", PW, true, doc("0"));
    const old = await C.fromPassword("race", PW, a.deps.kdf);
    const thief = device("192.0.2.66");
    await thief.cabinet.signIn("race", PW, true);
    const real = db.run;
    /** Runs `meanwhile` right after the server has checked the old password. */
    const after = (meanwhile: () => Promise<unknown>, skip = 0) => {
      db.run = (async (sql: string, ...args: string[]) => {
        const r = await real(sql, ...args);
        if (/^SELECT id.*auth_pw = \?$/.test(sql) && skip-- === 0) {
          db.run = real;
          await meanwhile();
        }
        return r;
      }) as typeof db.run;
    };
    const next = "новий довгий пароль 9";
    after(() => a.cabinet.changePassword(PW, next));
    const r = await thief.raw("POST", "login", { id: old.id, auth: old.auth, stay: true });
    expect([r.status, r.headers.get("set-cookie")]).toEqual([401, null]);
    await a.cabinet.changePassword(next, PW);
    await thief.cabinet.signIn("race", PW, true);
    // Its first request only fetches the key, the second one changes the password.
    after(() => a.cabinet.changePassword(PW, next), 1);
    expect(await code(thief.cabinet.changePassword(PW, "пароль злодія 12345"))).toBe("wrong");
    expect(await code(device().cabinet.signIn("race", next, false))).toBe("ok");
    expect(db.raw.prepare("SELECT count(*) AS n FROM sessions").get()).toEqual({ n: 2 });
  });

  it("refuses passwords that are long but easy", () => {
    for (const p of ["qwertyuiop12", "password1234", "123456789012", "aaaaaaaaaaaa", "kalyna-27-1990", "Пароль2024!!", "abcabcabcabc", "Qwerty123456", "йцукенгшщзхї"]) {
      expect(weakness("kalyna-27", p), p).toBe("common");
    }
    for (const p of [PW, "correct horse battery", "Tr0ub4dor&3xq", "gdjk39fkq0zm"]) expect(weakness("kalyna-27", p), p).toBeNull();
    expect(weakness("a", "short")).toEqual({ short: 7 });
  });
});

describe("someone hostile", () => {
  it("finds no login, password, key, name or device in anything sent or stored", async () => {
    const a = device();
    const key = await a.cabinet.create("tayemnyi-login", PW, true, doc("секрет"));
    await a.cabinet.changePassword(PW, "інший довгий пароль 1");
    await a.cabinet.devices();
    const stored = JSON.stringify(["accounts", "sessions", "attempts"].map((t) => db.raw.prepare(`SELECT * FROM ${t}`).all()));
    for (const s of [wire.join(), stored]) expect(s).not.toMatch(/tayemnyi|секрет|Ім'я|пароль|слова|Chrome|203\.0/);
    expect(wire.join() + stored).not.toContain(key.slice(0, 9));
    // The wrapped key as the client made it isn't in the database: a stolen copy can't test guesses.
    const sent = wire.flatMap((w) => /"keyPw":"([^"]+)"/.exec(w)?.[1] ?? []);
    expect(sent).toHaveLength(2);
    for (const k of sent) expect(stored).not.toContain(k);
    // Nor is any session cookie.
    expect(stored).not.toContain([...a.jar.values()][0]);
  });

  it("can't guess for long, and can't lock the owner out by trying", async () => {
    const a = device("203.0.113.1");
    const key = await a.cabinet.create("target", PW, false, doc("0"));
    const evil = device("192.0.2.66");
    const tries = [];
    for (let i = 0; i < 12; i++) tries.push(await code(evil.cabinet.signIn("target", `неправильний пароль ${i}`, false)));
    expect(tries).toEqual([...Array(10).fill("wrong"), "too_many", "too_many"]);
    expect(await code(evil.cabinet.signIn("target", PW, false))).toBe("too_many");
    expect(await code(device().cabinet.signIn("target", PW, false))).toBe("ok");
    expect(await code(evil.cabinet.recover("target", key, PW, false))).toBe("ok");
    clock += 16 * 60_000;
    expect(await code(evil.cabinet.signIn("target", PW, false))).toBe("ok");
  });

  it("a flood of guesses from one provider's block stops there, and a signed-in device still works", async () => {
    const a = device();
    await a.cabinet.create("target", PW, true, doc("0"));
    const id = await C.accountId("target", a.deps.kdf);
    const ask = async (ip: string) => (await device(ip).raw("POST", "login", { id, auth: "A".repeat(43) + "=" })).status;
    const near = [];
    for (let i = 0; i < 60; i++) near.push(await ask(`2001:db8:1:${i.toString(16)}`));
    expect(near.filter((s) => s === 401)).toHaveLength(40);
    for (let i = 0; i < 1000; i++) await ask(`10.${i % 250}.${i >> 5}.7`);
    expect(await code(device("198.51.100.9").cabinet.signIn("target", PW, false))).toBe("too_many");
    expect(await code(a.cabinet.changePassword(PW, "новий довгий пароль 9"))).toBe("ok");
  });

  it("a flood of new cabinets is stopped before it fills the database", async () => {
    let made = 0;
    for (let i = 0; i < 80; i++) made += Number((await code(device(`10.0.${i}.1`).cabinet.create(`flood ${i}`, PW, false))) === "ok");
    expect(made).toBe(60);
  });

  it("forgets counters and sessions once they expire", async () => {
    await device().cabinet.create("tidy", PW, false);
    await tidy(db, clock + 13 * 3_600_000);
    for (const t of ["sessions", "attempts"]) expect(db.raw.prepare(`SELECT count(*) AS n FROM ${t}`).get()).toEqual({ n: 0 });
  });

  it("counts guesses sent in parallel", async () => {
    await device().cabinet.create("target", PW, false);
    const evil = device("192.0.2.66");
    const r = await Promise.all(Array.from({ length: 30 }, (_, i) => code(evil.cabinet.signIn("target", `неправильний пароль ${i}`, false))));
    expect(r.filter((x) => x === "wrong")).toHaveLength(10);
  });

  it("learns nothing from the answer about whether a cabinet exists", async () => {
    await device().cabinet.create("exists", PW, false);
    const ask = async (login: string) => {
      const d = device("192.0.2.1");
      const c = await C.fromPassword(login, "неправильний пароль", d.deps.kdf);
      const r = await d.raw("POST", "login", { id: c.id, auth: c.auth });
      return [r.status, await r.text(), [...r.headers.keys()].sort().join()];
    };
    expect(await ask("exists")).toEqual(await ask("nobody"));
  });

  it("can't act from another site or without the page's own header", async () => {
    const a = device();
    await a.cabinet.create("csrf", PW, true, doc("0"));
    const forged: Record<string, string>[] = [{ origin: "https://evil.example" }, { origin: "null" }, { "x-cabinet": "" }, { "content-type": "text/plain" }];
    for (const h of forged) {
      expect((await a.raw("POST", "logout", {}, h)).status).toBe(403);
    }
    const me = { "x-cabinet": await C.accountId("csrf", a.deps.kdf) };
    expect((await a.raw("GET", "vault", undefined, me)).status).toBe(200);
    expect((await a.raw("GET", "vault")).status).toBe(401);
    expect((await a.raw("GET", "vault", undefined, { ...me, cookie: "" })).status).toBe(401);
    expect((await a.raw("GET", "vault", undefined, { ...me, cookie: `__Host-cabinet=${"A".repeat(43)}` })).status).toBe(401);
  });

  it("can't reach another cabinet's sessions or vault", async () => {
    const a = device();
    const b = device();
    await a.cabinet.create("aaa", PW, true, doc("a"));
    await b.cabinet.create("bbb", PW, true, doc("b"));
    const [mine] = await a.cabinet.devices();
    await b.cabinet.signOutDevice(mine.sid);
    await b.cabinet.signOutOthers();
    await a.cabinet.pull();
    expect(names(a.cabinet)).toEqual(["a"]);
  });

  it("isn't created without the consent; its wording and date are kept", async () => {
    const a = device();
    const call = a.deps.call;
    a.deps.call = (what, body) => call(what, { ...(body as object), consent: undefined });
    expect(await code(a.cabinet.create("agree", PW, false, doc("0")))).toBe("bad_request");
    a.deps.call = (what, body) => call(what, { ...(body as object), consent: CONSENT + 1 });
    expect(await code(a.cabinet.create("agree", PW, false, doc("0")))).toBe("bad_request");
    a.deps.call = call;
    await a.cabinet.create("agree", PW, false, doc("0"));
    const { rows } = await db.run<{ consent: number; agreed: number }>("SELECT consent, agreed FROM accounts WHERE id = ?", await C.accountId("agree", a.deps.kdf));
    expect(rows[0].consent).toBe(CONSENT);
    expect(rows[0].agreed).toBe(clock);
  });

  it("gets a plain refusal for malformed, oversized and unknown requests", async () => {
    const a = device();
    await a.cabinet.create("fuzz", PW, true, doc("0"));
    const me = { "x-cabinet": await C.accountId("fuzz", a.deps.kdf) };
    const bad: [string, unknown][] = [
      ["login", "{"],
      ["login", "[]"],
      ["login", {}],
      ["login", { id: "x", auth: "y" }],
      ["login", { id: { $gt: "" }, auth: ["a"] }],
      ["login", { id: "0".repeat(64), auth: "' OR 1=1 --".padEnd(44, "A") }],
      ["vault", { base: "1", vault: "A".repeat(200) }],
      ["vault", { base: -1, vault: "A".repeat(200) }],
      ["vault", { base: 1, vault: "<script>".repeat(30) }],
      ["label", { label: "x" }],
      ["logout", { sid: "%" }],
    ];
    for (const [path, body] of bad) {
      const r = await a.raw("POST", path, body, me);
      expect([r.status, await r.json()], path + JSON.stringify(body)).toEqual([400, { error: "bad_request" }]);
    }
    expect((await a.raw("POST", "vault", { base: 1, vault: "A".repeat(MAX_VAULT + 4) }, me)).status).toBe(413);
    expect((await a.raw("POST", "vault", "x".repeat(MAX_VAULT + 20_000), me)).status).toBe(413);
    expect((await a.raw("GET", "nothing")).status).toBe(404);
    expect((await a.raw("DELETE", "vault")).status).toBe(404);
    expect(names(a.cabinet)).toEqual(["0"]);
  });

  it("controlling the server can't slip in a changed or foreign vault", async () => {
    const a = device();
    const b = device();
    await a.cabinet.create("aaa", PW, true, doc("a"));
    await b.cabinet.create("bbb", PW, true, doc("b"));
    const row = async (login: string) =>
      db.raw.prepare("SELECT id, vault FROM accounts WHERE id = ?").get(await C.accountId(login, a.deps.kdf)) as { id: string; vault: string };
    const [x, y] = [await row("aaa"), await row("bbb")];
    db.raw.prepare("UPDATE accounts SET vault = ?, rev = 1 WHERE id = ?").run(y.vault, x.id);
    db.raw.prepare("UPDATE accounts SET rev = 2 WHERE id = ?").run(y.id);
    for (const d of [a, b]) {
      expect(await code(device().cabinet.signIn(d === a ? "aaa" : "bbb", PW, false))).toBe("server");
      add(d.cabinet, "new");
      await settle(d.cabinet);
    }
    // b sees a revision it can't open and stops instead of overwriting it.
    expect(b.cabinet.state).toMatchObject({ sync: "unreadable" });
    expect(names(b.cabinet)).toEqual(["b", "new"]);
  });

  it("sessions end by themselves", async () => {
    const visit = device();
    const stay = device();
    await visit.cabinet.create("time", PW, false, doc("0"));
    await stay.cabinet.signIn("time", PW, true);
    clock += 13 * 3_600_000;
    await visit.cabinet.pull();
    expect(visit.cabinet.state.status).toBe("ended");
    // Used every month, a kept device stays signed in.
    for (let i = 0; i < 4; i++) {
      clock += 30 * 86_400_000;
      await stay.cabinet.pull();
    }
    expect(stay.cabinet.state.status).toBe("open");
    clock += 61 * 86_400_000;
    await stay.cabinet.pull();
    expect(stay.cabinet.state.status).toBe("ended");
  });

  it("treats one IPv6 household as one address", () => {
    expect(network("2001:db8:1:2:aaaa::1")).toBe(network("2001:0db8:1:2::ffff"));
    expect(network("2001:db8:1:3::1")).not.toBe(network("2001:db8:1:2::1"));
    expect(network("::1")).toBe("0:0:0:0");
    expect(network("203.0.113.9")).toBe("203.0.113.9");
  });
});

describe("two tabs of one browser", () => {
  const wait = (n = 20) => new Promise((r) => setTimeout(r, n));
  /** A device with one tab, and a second tab of the same browser that has seen nothing new since. */
  const tabs = async (login: string) => {
    const pc = device();
    await pc.cabinet.create(login, PW, true, doc("0"));
    const two = new Cabinet(pc.deps);
    await two.start();
    await wait();
    return { pc, two };
  };
  const fresh = async (login: string, pw = PW) => {
    const d = device();
    await d.cabinet.signIn(login, pw, false);
    return names(d.cabinet);
  };

  it("sends what a closed tab left unsent, before saying that everything is saved", async () => {
    const { pc, two } = await tabs("t1");
    pc.net.up = false;
    add(pc.cabinet, "x");
    await settle(pc.cabinet);
    pc.net.up = true;
    await two.pull();
    await settle(two);
    expect(two.state).toMatchObject({ sync: "saved" });
    expect(await fresh("t1")).toEqual(["0", "x"]);
  });

  it("asks before signing out if another tab's work can't be sent", async () => {
    const { pc, two } = await tabs("t2");
    pc.net.up = false;
    add(pc.cabinet, "x");
    await settle(pc.cabinet);
    expect(await two.allSent()).toBe(false);
    pc.net.up = true;
    expect(await two.allSent()).toBe(true);
    await two.signOut();
    expect(await fresh("t2")).toEqual(["0", "x"]);
  });

  it("keeps the unsent work of both tabs when the session ends elsewhere", async () => {
    for (const both of [false, true]) {
      const login = `t3-${both}`;
      const { pc, two } = await tabs(login);
      pc.net.up = false;
      if (both) {
        add(two, "y");
        await settle(two);
      }
      add(pc.cabinet, "x");
      await settle(pc.cabinet);
      const other = device();
      await other.cabinet.signIn(login, PW, false);
      await other.cabinet.changePassword(PW, `${PW} новий`);
      pc.net.up = true;
      if (both) await pc.cabinet.pull();
      await wait();
      await two.pull();
      await wait();
      expect(two.state).toMatchObject({ status: "ended", unsaved: true });
      expect(pc.disk()).toBeNull();
      const again = new Cabinet(pc.deps);
      await again.start();
      await again.signIn(login, `${PW} новий`, true);
      await settle(again);
      expect(names(again)).toEqual(both ? ["0", "x", "y"] : ["0", "x"]);
      await wait();
      expect(pc.left()).toEqual([]);
    }
  });

  it("keeps waiting work on the device until the server has it", async () => {
    const { pc } = await tabs("t4");
    pc.net.up = false;
    add(pc.cabinet, "x");
    await settle(pc.cabinet);
    const other = device();
    await other.cabinet.signIn("t4", PW, false);
    await other.cabinet.signOutOthers();
    pc.net.up = true;
    await pc.cabinet.pull();
    await wait();
    // The connection drops right after signing in, and the page is closed.
    const call: Deps["call"] = async (p, b, a) => {
      const r = await pc.deps.call(p, b, a);
      if (p === "login") pc.net.up = false;
      return r;
    };
    const first = new Cabinet({ ...pc.deps, call });
    await first.start();
    await first.signIn("t4", PW, false);
    await settle(first);
    expect(pc.left()).toHaveLength(1);
    pc.net.up = true;
    const second = new Cabinet(pc.deps);
    await second.start();
    await second.signIn("t4", PW, false);
    await settle(second);
    await wait();
    expect(pc.left()).toEqual([]);
    expect(await fresh("t4")).toEqual(["0", "x"]);
  });
});

describe("unsent work in unusual moments", () => {
  const wait = (n = 20) => new Promise((r) => setTimeout(r, n));
  const signedIn = async (login: string, stay: boolean) => {
    const a = device();
    await a.cabinet.create(login, PW, stay, doc("0"));
    await wait();
    a.net.up = false;
    add(a.cabinet, "x");
    await settle(a.cabinet);
    return a;
  };
  it("signing in again over an open cabinet keeps it", async () => {
    const a = await signedIn("again", false);
    a.net.up = true;
    await a.cabinet.signIn("again", PW, false);
    await settle(a.cabinet);
    expect(names(a.cabinet)).toEqual(["0", "x"]);
  });
  it("waits, with a warning, while someone else uses the page", async () => {
    const a = await signedIn("dad", false);
    await device().cabinet.create("mum", PW, false, doc("m"));
    a.net.up = true;
    await a.cabinet.signIn("mum", PW, false);
    await settle(a.cabinet);
    expect(names(a.cabinet)).toEqual(["m"]);
    expect(a.cabinet.atRisk).toBe(true);
    await a.cabinet.signIn("dad", PW, false);
    await settle(a.cabinet);
    expect(names(a.cabinet)).toEqual(["0", "x"]);
    expect(a.cabinet.atRisk).toBe(false);
  });
  it("says so when this device can no longer keep a copy", async () => {
    const a = device();
    await a.cabinet.create("full", PW, true, doc("0"));
    await wait();
    const { swap } = a.store;
    a.store.swap = async () => {
      throw new DOMException("full", "QuotaExceededError");
    };
    a.net.up = false;
    add(a.cabinet, "x");
    await settle(a.cabinet);
    expect(a.cabinet.atRisk).toBe(true);
    expect(a.cabinet.state).toMatchObject({ stay: false, sync: "waiting" });
    a.store.swap = swap;
    add(a.cabinet, "y");
    await settle(a.cabinet);
    expect(a.cabinet.atRisk).toBe(false);
  });
  it("signing out offline in one tab closes the other, and keeps what only that one had", async () => {
    const a = device();
    await a.cabinet.create("tabs", PW, true, doc("0"));
    const two = new Cabinet(a.deps);
    await two.start();
    await wait();
    a.net.up = false;
    await a.cabinet.signOut();
    add(two, "x");
    await settle(two);
    expect(two.atRisk).toBe(true);
    a.net.up = true;
    await two.pull();
    await wait();
    expect(two.state.status).toBe("ended");
    expect((await a.raw("GET", "vault?rev=0")).status).toBe(401);
    await two.signIn("tabs", PW, false);
    await settle(two);
    expect(names(two)).toEqual(["0", "x"]);
  });
});

describe("limits", () => {
  it("never saves a vault that couldn't be opened again", async () => {
    const a = device();
    await a.cabinet.create("big", PW, true, doc("0"));
    const huge = emptyDoc();
    huge.people.huge = { name: "x".repeat(C.MAX_PLAIN), u: 1 };
    a.cabinet.save(huge);
    await settle(a.cabinet);
    expect(a.cabinet.state).toMatchObject({ sync: "full" });
    expect(a.cabinet.atRisk).toBe(true);
    const b = device();
    await b.cabinet.signIn("big", PW, false);
    expect(names(b.cabinet)).toEqual(["0"]);
  });

  it("opens with the recovery key, but not the password, if the server's secret is replaced", async () => {
    const a = device();
    const key = await a.cabinet.create("secret", PW, false, doc("0"));
    const call: Deps["call"] = async (path, body, account = "1") => {
      const headers = { origin: SITE, "x-cabinet": account, "content-type": "application/json" };
      const res = await handleApi(new Request(`${SITE}/api/${path}`, { method: "POST", body: JSON.stringify(body), headers }), { db, secret: "y".repeat(40), ip: "192.0.2.1", now: clock });
      const data = (await res.json()) as Record<string, unknown>;
      if (res.ok) return data;
      throw new ApiError(data.error as "wrong", data);
    };
    const c = new Cabinet({ ...device().deps, call });
    expect(await code(c.signIn("secret", PW, false))).toBe("wrong");
    expect(await code(c.recover("secret", key, `${PW} 2`, false))).toBe("ok");
    expect(names(c)).toEqual(["0"]);
  });
});
