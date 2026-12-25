// Turns a password into a key off the main thread: it takes about a second and
// 64 MiB of memory on purpose, so that guessing passwords is expensive.
import { argon2id } from "@noble/hashes/argon2.js";

export interface KdfJob {
  secret: Uint8Array;
  salt: Uint8Array;
  m: number;
  t: number;
  p: number;
  dkLen: number;
}

interface Scope {
  onmessage: ((e: MessageEvent<KdfJob>) => void) | null;
  postMessage(message: unknown): void;
}
const scope = self as unknown as Scope;

scope.onmessage = ({ data: { secret, salt, ...opts } }) => scope.postMessage(argon2id(secret, salt, opts));
