import type { CellValue, ReferenceRange, Status } from "../types";
import { toNumber } from "./parseValue";

export type Tone = "ok" | "bad" | "warn" | "info" | "muted";

/** An interval with open/closed ends. Infinite ends are always open. */
interface Interval {
  lo: number;
  loOpen: boolean;
  hi: number;
  hiOpen: boolean;
}

function normalInterval(range: ReferenceRange): Interval | null {
  switch (range.kind) {
    case "between":
      return { lo: range.low, loOpen: false, hi: range.high, hiOpen: false };
    case "lt":
      return { lo: -Infinity, loOpen: true, hi: range.high, hiOpen: true };
    case "lte":
      return { lo: -Infinity, loOpen: true, hi: range.high, hiOpen: false };
    case "gt":
      return { lo: range.low, loOpen: true, hi: Infinity, hiOpen: true };
    case "gte":
      return { lo: range.low, loOpen: false, hi: Infinity, hiOpen: true };
    default:
      return null;
  }
}

/**
 * The set of values a result can stand for. A plain number is a point; "<9.0"
 * (below the detection limit) means somewhere in [0, 9.0) — lab concentrations
 * are never negative.
 */
function valueInterval(value: CellValue): Interval | null {
  if (value.kind === "number") {
    return { lo: value.numeric, loOpen: false, hi: value.numeric, hiOpen: false };
  }
  if (value.kind === "operator") {
    const n = value.numeric;
    switch (value.op) {
      case "<":
        return { lo: Math.min(0, n), loOpen: false, hi: n, hiOpen: true };
      case "≤":
        return { lo: Math.min(0, n), loOpen: false, hi: n, hiOpen: false };
      case ">":
        return { lo: n, loOpen: true, hi: Infinity, hiOpen: true };
      case "≥":
        return { lo: n, loOpen: false, hi: Infinity, hiOpen: true };
    }
  }
  // "10–15 per HPF": how laboratories count cells under a microscope.
  const m = value.kind === "qualitative" && /^(\d+(?:[.,]\d+)?)\s*[-–—]\s*(\d+(?:[.,]\d+)?)(?!\s*[-–—\d])[^\d]*$/.exec(value.text.trim());
  if (m) {
    const [lo, hi] = [toNumber(m[1]), toNumber(m[2])];
    if (lo <= hi) return { lo, loOpen: false, hi, hiOpen: false };
  }
  return null;
}

function entirelyBelow(v: Interval, n: Interval): boolean {
  return v.hi < n.lo || (v.hi === n.lo && (v.hiOpen || n.loOpen));
}

function entirelyAbove(v: Interval, n: Interval): boolean {
  return v.lo > n.hi || (v.lo === n.hi && (v.loOpen || n.hiOpen));
}

function inside(v: Interval, n: Interval): boolean {
  const lowerOk = v.lo > n.lo || (v.lo === n.lo && (!n.loOpen || v.loOpen));
  const upperOk = v.hi < n.hi || (v.hi === n.hi && (!n.hiOpen || v.hiOpen));
  return lowerOk && upperOk;
}

function norm(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+]+|ʼ/gu, " ")
    .trim();
}

const NEGATIVE = /^(?:negative|not detected|absent|abs|none|neg|nil|not found|no|non reactive|not reactive|undetected|undetectable|(?:none|not) seen|none detected|not present|absence|no growth|рост[уі] не виявлено|не виявлено рост[уі]|р[іо]ст відсутній|отрицательн(?:о|ый|ая)|негат|відсутність|не ?реактивн(?:ий|а|е|і|о)|не (?:виявлен|знайден)(?:о|ий|а|і)|не виявл|не (?:виявля|визнача)(?:є|ю)ться|негатив|негативн(?:ий|а|е|і|о)|від ємн(?:ий|а|е|і|о)|відсутн(?:ій|я|є|і|ьо)|немає)(?: результат)?$/;
const POSITIVE = /^(?:positive|pos|detected|found|present|reactive|weakly positive|\d ?[+]+|[+]+|(?:виявлен|знайден)(?:о|ий|а|і)|(?:слабо ?)?позитивн(?:ий|а|е|і|о)|присутн(?:ій|я|є|і))$/;
const NORMAL_WORDS = ["normal", "norm", "within range", "within normal limits", "норма", "в нормі", "у нормі"];

/** "Negative (0.2)" → "negative": the laboratory's number beside the word. */
const word = (text: string) => (/^\s*\(?\s*[-–−]\s*\)?\s*$/.test(text) ? "negative" : norm(text.replace(/\([^()]*\)/g, " ")).replace(/(?<=\p{L})[\s\d]+$/u, "") || norm(text));
/** The answer of a test that was done: not "немає" or "none", which people also write when it wasn't. */
const NOTHING_FOUND = /^(?:negative|neg|not detected|not found|undetected|undetectable|не (?:виявлен|знайден)(?:о|ий|а|і)|не виявл|не виявля(?:є|ю)ться|негатив|негативн(?:ий|а|е|і|о))(?: результат)?$/;
const ABSENT = /^(?:absent|abs|відсутн(?:ій|я|є|і|ьо))$/;
/** Not measured, or too little to measure: the text doesn't tell. */
const NOBODY_KNOWS = /^(?:не визначен(?:о|ий|а|і)|n ?d|в роботі|pending|скасовано|cancelled|н в)$/;
export const isPositive = (text: string) => POSITIVE.test(word(text));
export const isNegative = (text: string) => NEGATIVE.test(word(text));
export const isNormal = (text: string) => NORMAL_WORDS.includes(word(text));

/** Shades of yellow from light to dark, in the words of laboratories in any gender and case. */
const SHADES: [RegExp, number][] = [
  [/^(?:(?:light|pale) yellow|straw(?: yellow)?|(?:світло|блідо) жовт\p{L}*|солом(?: ?ян\p{L}*)?(?: жовт\p{L}*)?)$/u, 1],
  [/^(?:yellow|жовт\p{L}*)$/u, 2],
  [/^(?:dark yellow|amber|темно жовт\p{L}*|бурштинов\p{L}*)$/u, 3],
];
const shade = (text: string) => SHADES.find(([re]) => re.test(text))?.[1];

/** Other results in words, in English and Ukrainian, brought to one. */
const SAME: [RegExp, string][] = [
  [/^(?:transparent|прозор(?:а|ий|е|о))$/, "clear"],
  [/^каламутн(?:а|ий|е|о)$/, "cloudy"],
  [/^(?:slightly cloudy|(?:злегка|слабо|трохи) ?каламутн(?:а|ий|е|о))$/, "slightly cloudy"],
  [/^(?:single|few|поодинок(?:і|ий|е))(?: (?:per hpf|in prep|in preparation|(?:в|у) (?:полі зору|п з|препараті)))?$/, "single"],
  [/^(?:trace|traces|сліди)$/, "trace"],
];
const canon = (text: string) => {
  const w = word(text);
  return SAME.find(([re]) => re.test(w))?.[1] ?? w;
};

const LIST = /\s+(?:to|до|or|або)\s+|\s+[-–—]\s+|\s*[–—/,;]\s*/;
/** Does a qualitative result agree with the expected qualitative reference? */
export function matchesExpected(valueText: string, expectedText: string): boolean {
  const v = canon(valueText);
  const e = canon(expectedText);
  if (!v || !e) return false;
  if (v === e || isNormal(valueText)) return true;
  // Nothing at all where a little is allowed: "не виявлено" beside "поодинокі".
  if (isNegative(valueText) && expectedText.split(LIST).some((x) => isNegative(x) || /^(?:single|trace)$/.test(canon(x)) || /^(?:незначн|мало|small|occasional|rare)/.test(word(x)))) return true;
  if (isNegative(expectedText)) return isNegative(valueText);
  if (isPositive(expectedText)) return isPositive(valueText);

  // "Light yellow to yellow", "від світло-жовтого до жовтого", "clear, slightly cloudy"
  const parts = expectedText
    .toLowerCase()
    .replace(/^\s*(?:від|from)\s+/, "")
    .split(LIST)
    .map(canon);
  const mine = shade(v);
  const shades = parts.map(shade);
  if (mine && shades.every((x) => x !== undefined)) return mine >= Math.min(...(shades as number[])) - (parts.length === 1 ? 1 : 0) && mine <= Math.max(...(shades as number[]));
  return parts.includes(v);
}

/**
 * Status of one result against one reference range.
 * Numeric: low / normal / high (or unknown when a censored value like "<50"
 * can't be placed against "<34"). Qualitative: match / mismatch.
 */
export function flagStatus(value: CellValue, range: ReferenceRange): Status {
  if (value.kind === "empty") return "unknown";
  if (range.kind === "constant") return "info";

  if (range.kind === "qualitative") {
    if (value.kind === "qualitative") {
      if (matchesExpected(value.text, range.expected)) return "match";
      // Titres and words that say nothing can't be told from an unexpected answer.
      // "0–1" beside "absent": there may be none.
      return /^\s*0\s*[-–—]\s*\d|\d\s*:\s*\d/.test(value.text) || /\d/.test(range.expected) || NOBODY_KNOWS.test(word(value.text)) ? "unknown" : "mismatch";
    }
    // A number against "Negative"/"Not detected": zero is the only agreeing value.
    if (isNegative(range.expected) && value.kind === "number") {
      // An index of 0.2 is how some laboratories write "negative".
      return value.numeric === 0 ? "match" : value.numeric < 1 ? "unknown" : "mismatch";
    }
    return "unknown";
  }

  if (range.kind === "none") {
    return value.kind === "qualitative" ? "info" : "unknown";
  }

  const n = normalInterval(range);
  if (!n) return "unknown";

  if (value.kind === "qualitative") {
    if (isNormal(value.text)) return "normal";
    // "Not detected" where anything below a limit is fine; "absent" for a count that starts at 0.
    if (n.lo <= 0 && (NOTHING_FOUND.test(word(value.text)) || (n.lo === 0 && ABSENT.test(word(value.text))))) return "normal";
  }

  const v = valueInterval(value);
  if (!v) return "unknown";
  if (inside(v, n)) return "normal";
  if (entirelyBelow(v, n)) return "low";
  if (entirelyAbove(v, n)) return "high";
  return "unknown";
}

export function statusTone(status: Status): Tone {
  switch (status) {
    case "normal":
    case "match":
      return "ok";
    case "low":
    case "high":
      return "bad";
    case "mismatch":
    case "borderline":
      return "warn";
    case "info":
      return "info";
    case "unknown":
      return "muted";
  }
}
