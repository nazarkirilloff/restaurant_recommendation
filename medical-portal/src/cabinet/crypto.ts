// End-to-end encryption of the cabinet. Everything here runs on the person's
// device; the server only ever receives what `Credentials`, `Wrapped` and
// `sealDoc` produce, none of which lets it read a result.
//
//   login ──Argon2id──▶ account id        (the server never sees the login)
//   password ─Argon2id─▶ root ─HKDF─┬▶ auth key   (proves the password to the server)
//                                   └▶ wrap key   (never leaves the device)
//   recovery key ───────HKDF────────┬▶ auth key   (proves the recovery key)
//                                   └▶ wrap key   (never leaves the device)
//   vault key: 256 random bits, encrypted once under each wrap key
//   vault: gzip, padded, AES-256-GCM under the vault key, bound to account and revision
import type { KdfJob } from "./kdf.worker";

export type Bytes = Uint8Array<ArrayBuffer>;

/** Tests swap this for a cheaper setting; the page always uses the values here. */
export const KDF = {
  /** OWASP asks for at least m=19 MiB, t=2; this is about ten times that work. */
  password: { m: 65536, t: 3, p: 1, dkLen: 32 },
  login: { m: 19456, t: 2, p: 1, dkLen: 32 },
};
export const MIN_PASSWORD = 12;
export const MIN_LOGIN = 3;
export const MAX_LOGIN = 64;
/** Unpacked size limit: a damaged or hostile vault can't exhaust memory. */
export const MAX_PLAIN = 24 * 1024 * 1024;
const PAD = 4096;

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });

export const randomBytes = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n));

export function toBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(s: string): Bytes {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const toHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const fromHex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));

async function sha256(...parts: Uint8Array[]): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", concat(...parts)));
}
function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function hkdf(root: Bytes, salt: Bytes, info: string): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", root, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: enc.encode(info) }, key, 256));
}

/** Same login whatever the keyboard or phone did to its case and spacing. */
export const normalLogin = (login: string) => login.normalize("NFKC").trim().toLowerCase();

export type RunKdf = (job: KdfJob) => Promise<Bytes>;

/** What one secret (password or recovery key) gives: a proof for the server and a key that stays here. */
export interface Credentials {
  id: string;
  auth: string;
  wrap: CryptoKey;
}

async function split(id: string, root: Bytes, kind: "password" | "recovery"): Promise<Credentials> {
  const salt = fromHex(id);
  const [auth, wrap] = await Promise.all([
    hkdf(root, salt, `analiznyk/v1/${kind}/auth`),
    hkdf(root, salt, `analiznyk/v1/${kind}/wrap`),
  ]);
  return {
    id,
    auth: toBase64(auth),
    wrap: await crypto.subtle.importKey("raw", wrap, "AES-GCM", false, ["encrypt", "decrypt"]),
  };
}

/** The account id. Slow on purpose: logins are guessable, and the id must not reveal them. */
export async function accountId(login: string, run: RunKdf): Promise<string> {
  return toHex(await run({ secret: enc.encode(normalLogin(login)), salt: enc.encode("analiznyk/v1/login"), ...KDF.login }));
}

export async function fromPassword(login: string, password: string, run: RunKdf): Promise<Credentials> {
  const id = await accountId(login, run);
  const salt = await sha256(enc.encode("analiznyk/v1/password"), fromHex(id));
  return split(id, await run({ secret: enc.encode(password.normalize("NFKC")), salt, ...KDF.password }), "password");
}

// --- recovery key ---------------------------------------------------------------
// 160 random bits, written without letters that look alike (no I, L, O, U).
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** "7K2M-…": eight groups of four. */
export function newRecoveryKey(): string {
  const b = randomBytes(20);
  let out = "";
  let bits = 0;
  let acc = 0;
  for (const x of b) {
    acc = (acc << 8) | x;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(acc >> bits) & 31];
    }
    acc &= (1 << bits) - 1;
  }
  return out.match(/.{4}/g)!.join("-");
}

/** Bytes of a typed recovery key, forgiving case, spaces and look-alike letters; null if it can't be one. */
export function readRecoveryKey(text: string): Bytes | null {
  const s = text.toUpperCase().replace(/[\s-–—]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0");
  if (!/^[0-9A-HJKMNP-TV-Z]{32}$/.test(s)) return null;
  const out = new Uint8Array(20);
  let bits = 0;
  let acc = 0;
  let at = 0;
  for (const c of s) {
    acc = (acc << 5) | ALPHABET.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (acc >> bits) & 255;
    }
    acc &= (1 << bits) - 1;
  }
  return out;
}

export const fromRecoveryKey = (id: string, key: Bytes) => split(id, key, "recovery");

// --- AES-GCM boxes: [12-byte nonce][ciphertext + tag], base64 -----------------------
async function box(key: CryptoKey, plain: Bytes, context: string): Promise<string> {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(context) }, key, plain);
  return toBase64(concat(iv, new Uint8Array(ct)));
}
/** Null when the key is wrong, or the data was altered, swapped or relabelled. */
async function unbox(key: CryptoKey, data: string, context: string): Promise<Bytes | null> {
  try {
    const b = fromBase64(data);
    return new Uint8Array(
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.subarray(0, 12), additionalData: enc.encode(context) }, key, b.subarray(12)),
    );
  } catch {
    return null;
  }
}

/** The vault key as raw bytes. Kept only while creating a cabinet or changing a password. */
export const newVaultKey = () => randomBytes(32);
/** The vault key for everyday use: can encrypt and decrypt, can't be read out. */
export const usable = (raw: Bytes) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);

export const wrapKey = (c: Credentials, raw: Bytes) => box(c.wrap, raw, `analiznyk/v1/key/${c.id}`);
export async function unwrapKey(c: Credentials, wrapped: string): Promise<Bytes | null> {
  const raw = await unbox(c.wrap, wrapped, `analiznyk/v1/key/${c.id}`);
  return raw?.length === 32 ? raw : null;
}

async function pipe(b: Bytes, through: GenericTransformStream, limit = Infinity): Promise<Bytes> {
  const reader = new Blob([b]).stream().pipeThrough(through as ReadableWritablePair<Uint8Array, BufferSource>).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return concat(...parts);
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error("too large");
    }
    parts.push(value);
  }
}

const vaultContext = (id: string, rev: number) => `analiznyk/v1/vault/${id}/${rev}`;

/** More than `openDoc` would read again. */
export class TooLarge extends Error {}

/** Encrypts any JSON value as revision `rev` of the vault. Padding hides small changes in size. */
export async function sealDoc(key: CryptoKey, id: string, rev: number, value: unknown): Promise<string> {
  const plain = enc.encode(JSON.stringify(value));
  if (plain.length > MAX_PLAIN) throw new TooLarge();
  const packed = await pipe(plain, new CompressionStream("gzip"));
  const padded = new Uint8Array(Math.ceil((4 + packed.length) / PAD) * PAD);
  new DataView(padded.buffer).setUint32(0, packed.length);
  padded.set(packed, 4);
  return box(key, padded, vaultContext(id, rev));
}

/** Null when it isn't revision `rev` of this account's vault, exactly as some device of theirs saved it. */
export async function openDoc(key: CryptoKey, id: string, rev: number, sealed: string): Promise<unknown> {
  const padded = await unbox(key, sealed, vaultContext(id, rev));
  if (!padded || padded.length < 4) return null;
  try {
    const n = new DataView(padded.buffer).getUint32(0);
    if (n > padded.length - 4) return null;
    return JSON.parse(dec.decode(await pipe(padded.slice(4, 4 + n), new DecompressionStream("gzip"), MAX_PLAIN)));
  } catch {
    return null;
  }
}

/** Short texts beside the vault, such as a device's name in the list of sign-ins. */
export const sealText = (key: CryptoKey, id: string, text: string) =>
  box(key, enc.encode(text.slice(0, 60).padEnd(60)), `analiznyk/v1/text/${id}`);
export async function openText(key: CryptoKey, id: string, sealed: string): Promise<string | null> {
  const b = await unbox(key, sealed, `analiznyk/v1/text/${id}`);
  return b && dec.decode(b).trimEnd();
}
