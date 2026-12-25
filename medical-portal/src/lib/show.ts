// How file texts are shown in the interface language: decimal separator, units
// and the few words labs use instead of numbers. The file's own text is never
// changed, only its display; anything unknown is shown as it is.
import type { Lang } from "../i18n/strings";
import type { Strings } from "../i18n/strings";
import type { Marker, ReferenceRange } from "../types";
import { SHORT_UK } from "../data/shortNames";
import { markerKey } from "./markerKey";
import { formatDateLong } from "./format";
import { rangeUnit } from "./parseReferenceRange";
import type { Verdict } from "./rows";

const NUMBER = /^([<>≤≥]?\s*[+-]?\d+)[.,](\d+)$/;
export function showValue(raw: string, lang: Lang): string {
  // Nobody could tell whether it is 1.234 or 1234: as it stands in the file.
  if (/^[<>≤≥]?\s*[1-9]\d{0,2},\d{3}$/.test(raw.trim())) return raw;
  const m = NUMBER.exec(raw.trim());
  if (m) {
    // Results of formulas (1.66667) are shown with three decimals.
    const decimals = m[2].length > 3 && !/^[<>≤≥]?\s*[+-]?0+$/.test(m[1]) ? Number(`0.${m[2]}`).toFixed(3) : "";
    const [whole, rest] = decimals.startsWith("0.") ? [m[1], decimals.slice(2).replace(/0+$/, "")] : [m[1], m[2]];
    return rest ? `${whole}${lang === "uk" ? "," : "."}${rest}` : whole;
  }
  const word = WORDS.find(([en, uk]) => en === raw.trim().toLowerCase() || uk === raw.trim().toLowerCase());
  return word ? word[lang === "uk" ? 1 : 0] : raw;
}
const WORDS: [string, string][] = [
  ["not detected", "не виявлено"], ["detected", "виявлено"], ["negative", "негативний"], ["positive", "позитивний"], ["normal", "норма"], ["clear", "прозора"], ["cloudy", "каламутна"],
  ["yellow", "жовтий"], ["pale yellow", "блідо-жовтий"], ["light yellow", "світло-жовтий"], ["straw", "солом’яний"], ["light yellow to yellow", "від світло-жовтого до жовтого"],
  ["single in prep.", "поодинокі в препараті"], ["single per hpf", "поодинокі в полі зору"], ["none", "немає"], ["absent", "відсутні"],
];

/** 0.30000000000000004 → "0.3". Limits are never rounded: "up to 100.3" would contradict 100.27 above 100.25. */
export function showNumber(n: number, lang: Lang): string {
  const text = String(Number(n.toPrecision(10)));
  return lang === "uk" ? text.replace(".", ",") : text;
}
export const showPercent = (n: number, t: Strings, lang: Lang) => (n < 1 ? t.ui.verdict.less : lang === "uk" ? `${Math.round(n)}\u00a0%` : `${Math.round(n)}%`);

const UNITS: [string, string][] = [
  ["mmol", "ммоль"], ["µmol", "мкмоль"], ["nmol", "нмоль"], ["pmol", "пмоль"], ["mIU", "мМО"], ["µIU", "мкМО"], ["µU", "мкОд"], ["IU", "МО"], ["U", "Од"], ["mg", "мг"], ["µg", "мкг"], ["ng", "нг"], ["pg", "пг"], ["g", "г"],
  ["dL", "дл"], ["mL", "мл"], ["fL", "фл"], ["L", "л"], ["mm", "мм"], ["min", "хв"], ["h", "год"], ["m²", "м²"], ["HPF", "поле зору"],
];
const TO_UK = new Map(UNITS);
const TO_EN = new Map(UNITS.map(([a, b]) => [b, a]));
export function showUnit(unit: string | undefined, lang: Lang): string {
  if (!unit) return "";
  const map = lang === "uk" ? TO_UK : TO_EN;
  const text = unit.replace(/μ/g, "µ").replace(/\bug\b/g, "µg").replace(/[\p{L}µ²]+/gu, (w) => map.get(w) ?? w);
  return lang === "uk" ? text.replace(/(\d)\.(\d)/g, "$1,$2") : text.replace(/(\d),(\d)/g, "$1.$2");
}
export const unitOf = (m: Marker, range: ReferenceRange) => rangeUnit(range) ?? rangeUnit(m.standard) ?? rangeUnit(m.biohacker);

/** "3,9–5,6", "до 5", "від 90"; without the unit. */
export function showRange(r: ReferenceRange, t: Strings, lang: Lang): string {
  const n = (x: number) => showNumber(x, lang);
  switch (r.kind) {
    case "between":
      return `${n(r.low)}–${n(r.high)}`;
    case "lt":
    case "lte":
      return t.ui.range[r.kind](n(r.high));
    case "gt":
    case "gte":
      return t.ui.range[r.kind](n(r.low));
    case "qualitative":
      return showValue(r.expected, lang);
    default:
      return t.ui.range.none;
  }
}

export function showVerdict(v: Verdict, t: Strings, lang: Lang, opts: { target?: boolean; words?: boolean } = {}): string {
  const w = t.ui.verdict;
  if (v.medical) opts = { words: opts.words };
  const p = v.percent === null ? null : showPercent(v.percent, t, lang);
  if (v.tone === "high") return (opts.target ? w.highTarget : w.high)(p);
  if (v.tone === "low") return (opts.target ? w.lowTarget : w.low)(p);
  if (v.unsure) return w.unsure[v.unsure];
  if (v.tone === "ok") return opts.words ? w.match : opts.target ? w.okTarget : w.ok;
  return w[v.tone];
}

/** Names come from files: "constructor" must not find what every object has. */
const own = <T,>(table: Record<string, T>, key: string): T | undefined => (Object.hasOwn(table, key) ? table[key] : undefined);

/** A short everyday name where one is known, else the file's own. */
export function showName(m: Marker, lang: Lang): string {
  if (lang === "uk") return own(SHORT_UK, markerKey(m.nameEn)) ?? (m.nameUa || m.nameEn);
  return m.nameEn || m.nameUa;
}
/** The file's full name when a shorter one is shown as the title. */
export function fullName(m: Marker, lang: Lang): string {
  const full = lang === "uk" ? m.nameUa : "";
  const name = showName(m, lang);
  // "ЛПНЩ (Холестерин ЛПНЩ)" under the title "ЛПНЩ": only what is new.
  if (full.startsWith(`${name} (`) && full.endsWith(")")) return full.slice(name.length + 2, -1);
  return full === name ? "" : full;
}

export const showDate = (d: Date, t: Strings) => formatDateLong(d, t.locale).replace(/\s*р\.$/, "").replace(/ /g, "\u00a0");

export const showSheet = (name: string, t: Strings) => own(t.ui.sheets, name.trim().toLowerCase()) ?? name;
const CATEGORIES: Record<string, string> = { routine: "Загальний аналіз", microscopy: "Мікроскопія", stool: "Кал", "blood group": "Група крові" };
export const showCategory = (name: string, lang: Lang) => (lang === "uk" ? (own(CATEGORIES, name.trim().toLowerCase()) ?? name) : name);
