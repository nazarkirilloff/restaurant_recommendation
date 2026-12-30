// Can a value in one unit be expressed in another? Used when a lab PDF reports
// a marker in a different unit than the user's file.
import { restorePower } from "./parseValue";
import { molarFactor } from "./units";

interface Unit {
  /** Units with the same dimension differ only by a factor. */
  dim: string;
  k: number;
}

const PREFIX: Record<string, number> = { "": 1, d: 0.1, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 };

// Cyrillic spellings, longest first so "мкмоль" isn't read as "м" + "кмоль".
const CYRILLIC: [string, string][] = [
  ["мкмоль", "umol"], ["ммоль", "mmol"], ["нмоль", "nmol"], ["пмоль", "pmol"], ["моль", "mol"],
  ["год", "h"], ["мкмо", "uiu"], ["ммо", "miu"], ["мо", "iu"], ["мкод", "uu"], ["мод", "mu"], ["од", "u"],
  ["мкг", "ug"], ["мг", "mg"], ["нг", "ng"], ["пг", "pg"], ["г", "g"],
  ["мкл", "ul"], ["мл", "ml"], ["дл", "dl"], ["фл", "fl"], ["мм", "mm"], ["л", "l"], ["т", "t"], ["х", "x"],
];
const CYRILLIC_RE = new RegExp(CYRILLIC.map(([c]) => c).join("|"), "gu");
const TO_LATIN = new Map(CYRILLIC);

/** One spelling per unit: "мкмоль/л" → "umol/l", "×10⁹/L" → "x10^9/l". */
function latin(unit: string): string {
  return restorePower(unit.trim(), true)
    .toLowerCase()
    .replace(/[\s.()]/g, "")
    .replace(/[µμ]/g, "u")
    .replace(/×/g, "x")
    .replace(CYRILLIC_RE, (c) => TO_LATIN.get(c) ?? c)
    .replace(/[⁰¹²³⁴-⁹]+/g, (d) => `^${[...d].map((c) => "⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(c)).join("")}`)
    .replace(/\*/g, "^")
    .replace(/^t\/l$/, "10^12/l")
    // Several spellings of units that aren't computed with, but have to be recognised as the same.
    .replace(/(?<=\/)хв$|(?<=\/)хв(?=\/)/g, "min")
    .replace(/(ml\/min)(?:\/1[,]?73(?:кв)?(?:m|м)?\^?2?)$/, "$1")
    .replace(/^с(?:ек)?$|^sec$/, "s")
    .replace(/(?<=\/)(?:hr|hour|годину?)$/, "h")
    .replace(/^(?:per|в|\/)?(?:hpf|п\/з|полі?езору|поліз?ору)$/, "/hpf")
    .replace(/^(?:s\/co|co[il]|index|індекс|cut-?offindex)$/, "index");
}

const vol = (p: string) => PREFIX[p];
const GIGA = /^\s*(?:Г\/л|G\/L)\s*$/;

export function parseUnit(text: string): Unit | null {
  const u = latin(text);
  if (u === "%") return { dim: "%", k: 1 };
  let m = /^([munpf]?)(g|mol)\/([dmu]?)l$/.exec(u);
  if (m) return { dim: m[2], k: PREFIX[m[1]] / vol(m[3]) };
  // Enzyme and hormone activity: U/L, IU/L, mIU/L, µIU/mL.
  m = /^([mu]?)(iu|u)\/([mu]?)l$/.exec(u);
  if (m) return { dim: "iu", k: PREFIX[m[1]] / vol(m[3]) };
  // Cell counts: 10^9/L, x10^9/L, 10^3/µL, G/L; 10^12/L, 10^6/µL.
  m = /^x?10\^(\d+)\/([mu]?)l$/.exec(u);
  if (m) return { dim: "cells", k: 10 ** Number(m[1]) / vol(m[2]) };
  // The same without powers: "6500 /µL", "cells/µL", "кл/мкл".
  m = /^(?:cells?|кl)?\/([mu]?)l$/.exec(u);
  if (m) return { dim: "cells", k: 1 / vol(m[1]) };
  return u ? { dim: `=${u}`, k: 1 } : null;
}

/** The other unit laboratories commonly use for this marker: "g/dL" for haemoglobin in "g/L". */
export function otherUnit(unit: string, marker: string): string | null {
  const pair = molarFactor(marker);
  if (!pair) return null;
  const k = conversionFactor(pair.from, unit, marker);
  return k === null ? null : Math.abs(k - 1) < 1e-9 ? pair.to : pair.from;
}

/**
 * Multiply a value in `from` by the result to get it in `to`; null when that
 * can't be known. `marker` allows mass ↔ molar conversion for known markers.
 */
export function conversionFactor(from: string, to: string, marker: string): number | null {
  let a = parseUnit(from);
  let b = parseUnit(to);
  if (!a || !b) return null;
  // "Г/л" (G/L) is a billion cells per litre on some reports and grams per litre on others.
  if (GIGA.test(from) && b.dim === "cells") a = { dim: "cells", k: 1e9 };
  if (GIGA.test(to) && a.dim === "cells") b = { dim: "cells", k: 1e9 };
  if (a.dim === b.dim) return a.k / b.k;
  const pair = molarFactor(marker);
  const si = pair && parseUnit(pair.from);
  const us = pair && parseUnit(pair.to);
  if (!pair || !si || !us) return null;
  // value(si unit) × pair.factor = value(us unit)
  if (a.dim === si.dim && b.dim === us.dim) return (a.k / si.k) * pair.factor * (us.k / b.k);
  if (a.dim === us.dim && b.dim === si.dim) return ((a.k / us.k) / pair.factor) * (si.k / b.k);
  return null;
}
