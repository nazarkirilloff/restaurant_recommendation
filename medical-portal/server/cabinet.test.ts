// The real client against the real server (SQLite in memory): what the person
// relies on, and what someone hostile would try.
import { webcrypto } from "node:crypto";
import { argon2id } from "@noble/hashes/argon2.js";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "../src/cabinet/api";
import { Cabinet, type Deps } from "../src/cabinet/cabinet";
import * as C from "../src/cabinet/crypto";
import type { LocalCopy, LocalStore } from "../src/cabinet/localCopy";
import { weakness } from "../src/cabinet/password";
import { emptyDoc, mergeDocs, type VaultDoc } from "../src/cabinet/vaultDoc";
import { handleApi, MAX_VAULT } from "./api";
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
  const net = { up: true };
  let disk: LocalCopy | null = null;
  const store: LocalStore = { read: async () => disk, write: async (c) => void (disk = c), clear: async () => void (disk = null) };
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
    call: async (path, body) => {
      if (!net.up) throw new ApiError("offline");
      const res = await raw(body ? "POST" : "GET", path, body);
      const data = (await res.json()) as Record<string, unknown>;
      if (res.ok) return data;
      throw new ApiError(data.error as "wrong", data);
    },
  };
  return { cabinet: new Cabinet(deps), deps, raw, jar, net, disk: () => disk };
}
const doc = (...names: string[]): VaultDoc => {
  const d = emptyDoc();
  for (const [i, n] of names.entries()) d.people[n] = { name: `Ім'я ${n}`, sheets: [], info: [], u: i + 1 };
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
    expect([b.cabinet.state.status, b.disk()]).toEqual(["ended", null]);
    await b.cabinet.signIn("lost", PW, true);
    await settle(b.cabinet);
    await a.cabinet.pull();
    expect(names(a.cabinet)).toEqual(["0", "unsaved"]);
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
    const fresh = await a.cabinet.replaceRecoveryKey("третій довгий пароль 3");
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
    expect([b.cabinet.state.status, b.disk(), a.disk()]).toEqual(["ended", null, null]);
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
    expect((await a.raw("GET", "vault")).status).toBe(200);
    expect((await a.raw("GET", "vault", undefined, { cookie: "" })).status).toBe(401);
    expect((await a.raw("GET", "vault", undefined, { cookie: `__Host-cabinet=${"A".repeat(43)}` })).status).toBe(401);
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

  it("gets a plain refusal for malformed, oversized and unknown requests", async () => {
    const a = device();
    await a.cabinet.create("fuzz", PW, true, doc("0"));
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
      const r = await a.raw("POST", path, body);
      expect([r.status, await r.json()], path + JSON.stringify(body)).toEqual([400, { error: "bad_request" }]);
    }
    expect((await a.raw("POST", "vault", { base: 1, vault: "A".repeat(MAX_VAULT + 4) })).status).toBe(413);
    expect((await a.raw("POST", "vault", "x".repeat(MAX_VAULT + 20_000))).status).toBe(413);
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
