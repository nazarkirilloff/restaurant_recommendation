import { MIN_PASSWORD, normalLogin } from "./crypto";

// Pieces that make a long password no harder to guess. What is left without
// them has to carry the strength.
const CHUNKS =
  /password|passw0rd|parol|пароль|qwerty|qwertz|asdf|zxcv|йцукен|фыва|фіва|ячсм|1q2w3e|q1w2e3|admin|welcome|letmein|iloveyou|football|dragon|monkey|sunshine|princess|ukraine|україна|kyiv|київ|slava|слава|analiznyk|аналізник|(?:19|20)\d\d/g;

/** Why a password can't be used, or null. */
export function weakness(login: string, password: string): { short: number } | "common" | null {
  const length = [...password].length;
  if (length < MIN_PASSWORD) return { short: MIN_PASSWORD - length };
  let rest = password.normalize("NFKC").toLowerCase();
  const name = normalLogin(login);
  if (name.length >= 3) rest = rest.split(name).join("");
  rest = rest.replace(CHUNKS, "");
  // Repeats ("aaaa", "abcabc") and runs ("1234", "dcba") count as one character.
  rest = rest.replace(/(.+?)\1+/g, "$1");
  const code = [...rest].map((c) => c.codePointAt(0)!);
  const kept = code.filter((c, i) => i < 2 || c - code[i - 1] !== code[i - 1] - code[i - 2] || Math.abs(c - code[i - 1]) > 1);
  return new Set(kept).size < 6 || kept.length < 7 ? "common" : null;
}
