import type { CellValue } from "../types";

const NUM = String.raw`[+-]?\d+(?:[.,]\d+)?`;
// The unit may follow: ">90 mL/min". Not "<1:100".
const OPERATOR_RE = new RegExp(String.raw`^(<=|>=|<|>|≤|≥)\s*(${NUM})(?:\s*(?=[^\d()]*[\p{L}%])[^\d():;]+)?$`, "u");
// The laboratory's own mark beside a number: "7*", "7 ↑", "88 (H)".
export const MARK_AFTER_UNIT = /(?<=[\p{L}%])\s*(?:\*+|[↑↓▲▼]+|\s[HLНВ]{1,2}|\((?:[HLНВ]{1,2}|\*+|[↑↓]+)\))$/u;
const MARK_RE = new RegExp(String.raw`^((?:[<>≤≥]=?\s*)?${NUM})\s*(?:\*+|[↑↓▲▼]+|\((?:[HLНВ]{1,2}|\*+|[↑↓]+)\))$`, "u");
const NUMBER_RE = new RegExp(String.raw`^(${NUM})$`);
// A number followed only by a unit, e.g. "5.2 mmol/L". Anything with digits or
// brackets after the number ("2–3 per HPF", "0.5 mmol/L (+)") stays qualitative.
const NUMBER_WITH_UNIT_RE = new RegExp(String.raw`^(${NUM})\s*([^\d()]+)$`);

// Placeholders labs and people use for "not measured".
const NOT_DONE = /^(?:-+|—|–|n\/?a|не проводилось|не досліджувалось|не визначалось)$/i;

export function toNumber(text: string): number {
  return Number(text.replace(",", "."));
}

function normalizeOp(op: string): "<" | ">" | "≤" | "≥" {
  if (op === "<=") return "≤";
  if (op === ">=") return "≥";
  return op as "<" | ">" | "≤" | "≥";
}

/** Classifies one result cell from the spreadsheet. */
export function parseValue(cell: unknown): CellValue {
  if (cell == null) return { kind: "empty" };

  if (typeof cell === "number") {
    if (!Number.isFinite(cell)) return { kind: "empty" };
    // Drop binary noise (4.859999999999999 → 4.86) so it can't tip a comparison.
    const clean = Number(cell.toPrecision(12));
    return { kind: "number", numeric: clean, text: String(clean) };
  }

  const text = String(cell).replace(/\s+/g, " ").trim();
  if (text === "" || NOT_DONE.test(text)) return { kind: "empty" };

  const plain = text
    .replace(/\u2212/g, "-")
    .replace(/^(?:[↑↓▲▼]|\*+)\s*(?=[<>≤≥\d])/, "")
    .replace(MARK_RE, "$1")
    .replace(/^[^\p{L}]*\d.*$/su, (s) => (/^[<>≤≥=]*\s*\d/.test(s) ? s.replace(MARK_AFTER_UNIT, "") : s))
    // "1 234"
    .replace(/^([<>≤≥]?=?\s*[1-9]\d{0,2})((?: \d{3})+)(?=$|\s*[^\d\s.,]|[.,]\d+$)/, (_, a: string, b: string) => a + b.replace(/ /g, ""));
  if (plain !== text) return { ...parseValue(plain), text } as CellValue;

  let m = OPERATOR_RE.exec(text);
  if (m) {
    return { kind: "operator", op: normalizeOp(m[1]), numeric: toNumber(m[2]), text };
  }

  m = NUMBER_RE.exec(text);
  if (m) return { kind: "number", numeric: toNumber(m[1]), text };

  m = NUMBER_WITH_UNIT_RE.exec(text);
  if (m && /\p{L}|%|\//u.test(m[2])) {
    return { kind: "number", numeric: toNumber(m[1]), text };
  }

  return { kind: "qualitative", text };
}
