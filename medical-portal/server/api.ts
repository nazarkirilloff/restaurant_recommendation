// The cabinet's server: stores encrypted vaults and decides who may fetch and
// replace them. It never receives a login, a password, a recovery key, a
// device name or a result in readable form (see src/cabinet/crypto.ts), and it
// writes no logs. Runs as a Cloudflare Worker (worker.ts) and, for development
// and tests, in Node (node.ts); both give it a database and a secret.

import { CONSENT } from "../src/cabinet/consent.ts";

export interface Db {
  run<T = Record<string, unknown>>(sql: string, ...args: (string | number)[]): Promise<{ rows: T[]; changes: number }>;
  /** All or nothing. */
  batch(statements: [sql: string, ...args: (string | number)[]][]): Promise<{ changes: number }[]>;
}
export interface Env {
  db: Db;
  /** 32+ random characters. Without it a stolen database gives nothing to test password guesses against. */
  secret: string;
  /** Network address of the caller, as reported by the platform (never from a header a client can set). */
  ip: string;
  now?: number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const COOKIE = "__Host-cabinet";
/** A closed browser ends the visit; the server forgets it after 12 hours at the latest. */
const VISIT = 12 * HOUR;
const STAY = 60 * DAY;
/** Encrypted vault, base64. Ten years of results take about 30 KB. */
export const MAX_VAULT = 700_000;
const MAX_BODY = MAX_VAULT + 10_000;

const LIMITS = {
  /** Password or recovery-key attempts for one cabinet from one address. */
  guess: { n: 10, per: 15 * MINUTE },
  /** …from one provider's block of addresses (IPv6 /48), which one person can own. */
  block: { n: 40, per: 15 * MINUTE },
  /** …from anywhere. High, because reaching it also stops the owner from signing in on a new device. */
  account: { n: 1000, per: HOUR },
  /** …for any cabinet from one address (a household or an office may share it). */
  address: { n: 100, per: 15 * MINUTE },
  create: { n: 10, per: HOUR },
  createBlock: { n: 20, per: HOUR },
  /** …by everyone together, and the space new cabinets may take: a flood must not stop the others from saving. */
  createAll: { n: 60, per: HOUR },
};
const CAPACITY = 300_000_000;

class Refusal extends Error {
  status: number;
  code: string;
  extra: Record<string, unknown>;
  constructor(status: number, code: string, extra: Record<string, unknown> = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const enc = new TextEncoder();
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => b64(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

async function secrets(secret: string) {
  if (!secret || secret.length < 32) throw new Error("CABINET_SECRET must have at least 32 characters");
  const root = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
  const derive = (info: string, alg: HmacKeyGenParams | AesKeyGenParams, use: KeyUsage[]) =>
    crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(info) }, root, alg, false, use);
  const [mac, box] = await Promise.all([
    derive("mac", { name: "HMAC", hash: "SHA-256", length: 256 }, ["sign"]),
    derive("box", { name: "AES-GCM", length: 256 }, ["encrypt", "decrypt"]),
  ]);
  return {
    mac: async (purpose: string, s: string) => b64(await crypto.subtle.sign("HMAC", mac, enc.encode(`${purpose}\n${s}`))),
    seal: async (id: string, s: string) => {
      const iv = random(12);
      const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(id) }, box, enc.encode(s));
      return `${b64(iv)}.${b64(ct)}`;
    },
    open: async (id: string, s: string) => {
      const [iv, ct] = s.split(".").map(unb64);
      return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: enc.encode(id) }, box, ct));
    },
  };
}
type Secrets = Awaited<ReturnType<typeof secrets>>;
let cached: { secret: string; keys: Promise<Secrets> } | undefined;
const keysOf = (secret: string) => (cached?.secret === secret ? cached : (cached = { secret, keys: secrets(secret) })).keys;

// --- request checking ------------------------------------------------------------
type Body = Record<string, unknown>;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function text(body: Body, name: string, min: number, max: number, form: RegExp = BASE64): string {
  const v = body[name];
  if (typeof v !== "string" || v.length < min || v.length > max || !form.test(v)) throw new Refusal(400, "bad_request");
  return v;
}
const accountId = (b: Body) => text(b, "id", 64, 64, /^[0-9a-f]+$/);
const proof = (b: Body, name: string) => text(b, name, 44, 44);
const wrapped = (b: Body, name: string) => text(b, name, 80, 80);
const vaultOf = (b: Body) => {
  if (typeof b.vault === "string" && b.vault.length > MAX_VAULT) throw new Refusal(413, "too_large");
  return text(b, "vault", 100, MAX_VAULT);
};

async function readBody(req: Request): Promise<Body> {
  // Counted while reading: a length header may be missing or untrue.
  const reader = req.body?.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let out = "";
  let size = 0;
  try {
    for (;;) {
      const part = await reader?.read();
      if (!part || part.done) break;
      size += part.value.length;
      if (size > MAX_BODY) {
        await reader!.cancel();
        throw new Refusal(413, "too_large");
      }
      out += decoder.decode(part.value, { stream: true });
    }
    const body: unknown = JSON.parse(out + decoder.decode());
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Body;
  } catch (e) {
    if (e instanceof Refusal) throw e;
  }
  throw new Refusal(400, "bad_request");
}

/** Requests that change anything must come from this site's own pages. The header names the account, see `session`. */
function sameSite(req: Request) {
  const origin = req.headers.get("origin");
  if (origin !== new URL(req.url).origin || !/^(1|[0-9a-f]{64})$/.test(req.headers.get("x-cabinet") ?? "") || !/^application\/json\b/.test(req.headers.get("content-type") ?? "")) {
    throw new Refusal(403, "foreign_request");
  }
}

// --- the API ----------------------------------------------------------------------
export async function handleApi(req: Request, env: Env): Promise<Response> {
  let res: Response;
  try {
    res = await route(req, env);
  } catch (e) {
    if (e instanceof Refusal) {
      res = json({ error: e.code, ...e.extra }, e.status);
      if (typeof e.extra.wait === "number") res.headers.set("Retry-After", String(e.extra.wait));
    } else {
      // Details stay out of the answer; there is nothing personal to log either.
      res = json({ error: "server" }, 500);
    }
  }
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  res.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  res.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
  return res;
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

interface Account {
  id: string;
  key_pw: string;
  key_rec: string;
  vault: string;
  rev: number;
}
interface Session {
  /** The cookie itself; the database has only its hash. */
  cookie: string;
  token: string;
  sid: string;
  account: string;
  stay: number;
  seen: number;
}

async function route(req: Request, env: Env): Promise<Response> {
  const { db } = env;
  const now = env.now ?? Date.now();
  const keys = await keysOf(env.secret);
  const { pathname, searchParams } = new URL(req.url);
  const what = `${req.method} ${pathname}`;

  // --- who is asking ---
  const sent = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{43})(?:;|$)`).exec(req.headers.get("cookie") ?? "")?.[1];
  const session = async (): Promise<Session> => {
    const found = sent && (await db.run<Session>("SELECT token, sid, account, stay, seen FROM sessions WHERE token = ? AND expires > ?", await sha256(sent), now)).rows[0];
    // Two people may use one browser: a page left open must not act on the cabinet opened after it.
    if (!found || req.headers.get("x-cabinet") !== found.account) throw new Refusal(401, "signed_out");
    return { ...found, cookie: sent };
  };
  const cookie = (token: string, stay: boolean) =>
    `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict${token ? (stay ? `; Max-Age=${STAY / 1000}` : "") : "; Max-Age=0"}`;
  type Statement = [sql: string, ...args: (string | number)[]];
  // Signing in again on this device replaces its earlier session.
  const forget = async (): Promise<Statement> => ["DELETE FROM sessions WHERE token = ?", sent ? await sha256(sent) : ""];
  /** `authPw`: the password it was opened with must still be the account's when the row is written. */
  const newSession = async (account: string, stay: boolean, authPw: string) => {
    const token = b64(random(32)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
    const sid = hex(random(8));
    const add: Statement = [
      "INSERT INTO sessions (token, sid, account, label, stay, created, seen, expires) SELECT ?, ?, id, '', ?, ?, ?, ? FROM accounts WHERE id = ? AND auth_pw = ?",
      await sha256(token),
      sid,
      stay ? 1 : 0,
      now,
      now,
      now + (stay ? STAY : VISIT),
      account,
      authPw,
    ];
    return { add, sid, cookie: cookie(token, stay) };
  };

  // --- guessing ---
  /** Counts one attempt before it is checked, so that parallel guesses count too. */
  const spend = async (kind: keyof typeof LIMITS, who: string) => {
    const { n, per } = LIMITS[kind];
    const k = await keys.mac(`limit ${kind}`, who);
    const { rows } = await db.run<{ n: number; expires: number }>(
      `INSERT INTO attempts (k, n, expires) VALUES (?1, 1, ?2)
       ON CONFLICT (k) DO UPDATE SET n = CASE WHEN expires <= ?3 THEN 1 ELSE n + 1 END, expires = CASE WHEN expires <= ?3 THEN ?2 ELSE expires END
       RETURNING n, expires`,
      k,
      now + per,
      now,
    );
    if (rows[0].n > n) throw new Refusal(429, "too_many", { wait: Math.ceil((rows[0].expires - now) / 1000) });
    return k;
  };
  const ACCOUNT = "SELECT id, key_pw, key_rec, vault, rev FROM accounts";
  const block = env.ip.includes(":") ? env.ip.split(":").slice(0, 3).join(":") : env.ip;
  /**
   * The account, if the proof is right. The answer is the same for a wrong proof and for no such cabinet.
   * `proven` is what the database holds for the proof: whatever is changed next must require it
   * again (`changed`), or a password change in between would be undone.
   */
  const prove = async (id: string, kind: "password" | "recovery", value: string, s?: Session): Promise<Account & { proven: string }> => {
    // Separate counters: someone guessing the password can't block the recovery key…
    await spend("address", env.ip);
    const mine = await spend("guess", `${kind} ${id} ${env.ip}`);
    await spend("block", `${kind} ${id} ${block}`);
    // …or a device that is signed in.
    await spend("account", s ? `session ${s.token}` : `${kind} ${id}`);
    const proven = kind === "password" ? await keys.mac("password", value) : await sha256(value);
    const { rows } = await db.run<Account>(`${ACCOUNT} WHERE id = ? AND ${kind === "password" ? "auth_pw" : "auth_rec"} = ?`, id, proven);
    if (!rows[0]) throw new Refusal(401, "wrong");
    await db.run("DELETE FROM attempts WHERE k = ?", mine);
    return { ...rows[0], proven };
  };
  const changed = (n: number) => {
    if (!n) throw new Refusal(401, "wrong");
  };
  /** Only if the statement before it in the same batch has set this password. */
  const IF_SET = "AND EXISTS (SELECT 1 FROM accounts WHERE id = ? AND auth_pw = ?)";

  if (req.method !== "GET") sameSite(req);

  switch (what) {
    // --- without being signed in ---
    case "POST /api/create": {
      const b = await readBody(req);
      const id = accountId(b);
      if (b.consent !== CONSENT) throw new Refusal(400, "bad_request");
      const row = [
        id,
        await keys.mac("password", proof(b, "auth")),
        await sha256(proof(b, "recAuth")),
        await keys.seal(id, wrapped(b, "keyPw")),
        wrapped(b, "keyRec"),
        vaultOf(b),
        CONSENT,
        now,
      ] as const;
      await spend("create", env.ip);
      await spend("createBlock", block);
      await spend("createAll", "");
      const { rows } = await db.run<{ n: number }>("SELECT total(length(vault)) AS n FROM accounts");
      if (rows[0].n > CAPACITY) throw new Refusal(429, "too_many", { wait: HOUR / 1000 });
      const s = await newSession(id, b.stay === true, row[1]);
      // One transaction: an account without the session, or the other way round, would strand the person.
      const [added] = await db.batch([
        ["INSERT INTO accounts (id, auth_pw, auth_rec, key_pw, key_rec, vault, consent, agreed, rev) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1) ON CONFLICT DO NOTHING", ...row],
        // The recovery proof is new for every cabinet, so this matches only the row just added.
        [`${s.add[0]} AND auth_rec = ?`, ...(s.add.slice(1) as string[]), row[2]],
      ]);
      if (!added.changes) throw new Refusal(409, "taken");
      await db.batch([await forget()]);
      return withCookie(json({ rev: 1, sid: s.sid }, 201), s.cookie);
    }
    case "POST /api/login": {
      const b = await readBody(req);
      const a = await prove(accountId(b), "password", proof(b, "auth"));
      const s = await newSession(a.id, b.stay === true, a.proven);
      changed((await db.batch([await forget(), s.add]))[1].changes);
      return withCookie(json({ key: await keys.open(a.id, a.key_pw), rev: a.rev, vault: a.vault, sid: s.sid }), s.cookie);
    }
    // Two steps: get the wrapped key with the recovery proof, then set a new password with it.
    case "POST /api/recover": {
      const b = await readBody(req);
      const a = await prove(accountId(b), "recovery", proof(b, "recAuth"));
      if (b.auth === undefined) return json({ key: a.key_rec });
      const next = await keys.mac("password", proof(b, "auth"));
      const s = await newSession(a.id, b.stay === true, next);
      const [done] = await db.batch([
        ["UPDATE accounts SET auth_pw = ?, key_pw = ? WHERE id = ? AND auth_rec = ?", next, await keys.seal(a.id, wrapped(b, "keyPw")), a.id, a.proven],
        [`DELETE FROM sessions WHERE account = ? ${IF_SET}`, a.id, a.id, next],
        await forget(),
        s.add,
      ]);
      changed(done.changes);
      return withCookie(json({ rev: a.rev, vault: a.vault, sid: s.sid }), s.cookie);
    }

    // --- signed in ---
    case "GET /api/vault": {
      const s = await session();
      // Once a day is enough to keep a used device signed in and to show when it was last used.
      if (s.seen < now - DAY) await db.run("UPDATE sessions SET seen = ?, expires = ? WHERE token = ?", now, now + (s.stay ? STAY : VISIT), s.token);
      const known = Number(searchParams.get("rev")) || 0;
      const { rows } = await db.run<Account>("SELECT rev, CASE WHEN rev = ? THEN '' ELSE vault END AS vault FROM accounts WHERE id = ?", known, s.account);
      if (!rows[0]) throw new Refusal(401, "signed_out");
      const res = json(rows[0].vault ? { rev: rows[0].rev, vault: rows[0].vault } : { rev: rows[0].rev });
      return s.stay && s.seen < now - DAY ? withCookie(res, cookie(s.cookie, true)) : res;
    }
    case "POST /api/vault": {
      const s = await session();
      const b = await readBody(req);
      const base = b.base;
      if (typeof base !== "number" || !Number.isSafeInteger(base) || base < 1) throw new Refusal(400, "bad_request");
      const vault = vaultOf(b);
      // Only over the revision the device has seen; otherwise it must merge first.
      const done = await db.run("UPDATE accounts SET vault = ?, rev = rev + 1 WHERE id = ? AND rev = ?", vault, s.account, base);
      if (done.changes) return json({ rev: base + 1 });
      const { rows } = await db.run<Account>("SELECT rev, vault FROM accounts WHERE id = ?", s.account);
      if (!rows[0]) throw new Refusal(401, "signed_out");
      throw new Refusal(409, "changed", { rev: rows[0].rev, vault: rows[0].vault });
    }
    case "GET /api/sessions": {
      const s = await session();
      const { rows } = await db.run("SELECT sid, label, stay, created, seen FROM sessions WHERE account = ? AND expires > ? ORDER BY seen DESC LIMIT 50", s.account, now);
      return json({ sessions: rows, sid: s.sid });
    }
    case "POST /api/label": {
      const s = await session();
      await db.run("UPDATE sessions SET label = ? WHERE token = ?", text(await readBody(req), "label", 40, 400), s.token);
      return json({});
    }
    case "POST /api/logout": {
      const s = await session();
      const b = await readBody(req);
      if (b.others === true) await db.run("DELETE FROM sessions WHERE account = ? AND token <> ?", s.account, s.token);
      else if (b.sid !== undefined) await db.run("DELETE FROM sessions WHERE account = ? AND sid = ?", s.account, text(b, "sid", 16, 16, /^[0-9a-f]+$/));
      else {
        await db.run("DELETE FROM sessions WHERE token = ?", s.token);
        return withCookie(json({}), cookie("", false));
      }
      return json({});
    }

    // --- signed in, and the password entered again ---
    case "POST /api/key": {
      const s = await session();
      const a = await prove(s.account, "password", proof(await readBody(req), "auth"), s);
      return json({ key: await keys.open(a.id, a.key_pw) });
    }
    case "POST /api/password": {
      const s = await session();
      const b = await readBody(req);
      const next = [await keys.mac("password", proof(b, "newAuth")), await keys.seal(s.account, wrapped(b, "keyPw"))];
      const a = await prove(s.account, "password", proof(b, "auth"), s);
      const [done] = await db.batch([
        ["UPDATE accounts SET auth_pw = ?, key_pw = ? WHERE id = ? AND auth_pw = ?", ...next, s.account, a.proven],
        [`DELETE FROM sessions WHERE account = ? AND token <> ? ${IF_SET}`, s.account, s.token, s.account, next[0]],
      ]);
      changed(done.changes);
      return json({});
    }
    case "POST /api/recovery-key": {
      const s = await session();
      const b = await readBody(req);
      const next = [await sha256(proof(b, "recAuth")), wrapped(b, "keyRec")];
      const a = await prove(s.account, "password", proof(b, "auth"), s);
      changed((await db.run("UPDATE accounts SET auth_rec = ?, key_rec = ? WHERE id = ? AND auth_pw = ?", ...next, s.account, a.proven)).changes);
      return json({});
    }
    case "POST /api/erase": {
      const s = await session();
      const a = await prove(s.account, "password", proof(await readBody(req), "auth"), s);
      const [, done] = await db.batch([
        [`DELETE FROM sessions WHERE account = ? ${IF_SET}`, s.account, s.account, a.proven],
        ["DELETE FROM accounts WHERE id = ? AND auth_pw = ?", s.account, a.proven],
      ]);
      changed(done.changes);
      return withCookie(json({}), cookie("", false));
    }
  }
  throw new Refusal(404, "not_found");
}

/** Once a day: what has expired says when and from where someone signed in, so it doesn't stay. */
export const tidy = (db: Db, now = Date.now()) => db.batch([["DELETE FROM sessions WHERE expires <= ?", now], ["DELETE FROM attempts WHERE expires <= ?", now]]);

function withCookie(res: Response, cookie: string): Response {
  res.headers.set("Set-Cookie", cookie);
  return res;
}
