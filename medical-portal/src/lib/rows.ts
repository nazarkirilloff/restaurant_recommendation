// What the screens show about a marker, worked out once per workbook and mode.
import type { CellValue, Marker, Measurement, ParsedWorkbook, RangeMode, ReferenceRange } from "../types";
import { flagStatus, isNegative, isNormal, isPositive } from "./flagStatus";
import { markerKey } from "./markerKey";
import { activeRange } from "./ranges";
import { systemOf, SYSTEMS, type SystemKey } from "./systems";

/**
 * found: a test for something that is normally absent came back positive.
 * odd: a result in words differs from the expected one.
 * none: nothing to compare with, or the value can't be placed.
 */
export type Tone = "high" | "low" | "ok" | "found" | "odd" | "none";

export interface Verdict {
  tone: Tone;
  /** Distance beyond the crossed limit, in % of that limit; null when it can't be told. */
  percent: number | null;
  /** Misses only the personal target; the medical range is met. */
  soft: boolean;
  /** Meets the personal target but not the medical range, which is what is reported. */
  medical?: true;
  /** Depends on the sex or age, which isn't known. */
  unsure?: "person" | "fasting" | "grey";
  /** Found, but a trace of an old infection (IgG) that most people have. */
  quiet?: true;
}

export interface Row {
  id: string;
  sheet: string;
  marker: Marker;
  system: SystemKey;
  group: string;
  range: ReferenceRange;
  source: RangeMode;
  latest: Measurement;
  verdict: Verdict;
}

export const lowOf = (r: ReferenceRange) => ("low" in r ? r.low : undefined);
export const highOf = (r: ReferenceRange) => ("high" in r ? r.high : undefined);
export const isNumeric = (v: CellValue): v is Extract<CellValue, { numeric: number }> => v.kind === "number" || v.kind === "operator";

/** "<0.9 S/CO (negative)": below means "not found", so above means "found", not "too much". */
const ABSENCE = /negativ|не виявлено|негатив|not detected/i;

export function judge(value: CellValue, marker: Marker, mode: RangeMode): Verdict {
  const { range, source } = activeRange(marker, mode);
  const state = marker.norm?.state;
  if (range.kind === "none" && (state === "person" || state === "fasting") && isNumeric(value)) return { tone: "none", percent: null, soft: false, unsure: state };
  const options = marker.options?.[source];
  const all = options?.map((r) => judgeBy(value, r, marker));
  const v: Verdict = all?.some((x) => x.tone !== all[0].tone) ? { tone: "none", percent: null, soft: false, unsure: (source === "standard" && marker.norm?.open) || "person" } : judgeBy(value, range, marker);
  if (source === "standard" || marker.standard.kind === "none") return v;
  const medical = judge(value, marker, "standard");
  if (isOff(v)) return { ...v, soft: medical.tone === "ok" };
  return isOff(medical) || medical.tone === "found" || medical.tone === "odd" ? { ...medical, medical: true } : v;
}
/** A result of the marker's history: not judged if the person was of another age than the range is for. */
export function judgeOn(m: Measurement, marker: Marker, mode: RangeMode): Verdict {
  const years = marker.years?.[activeRange(marker, mode).source];
  const y = m.date.getFullYear();
  return years && (y < years[0] || y > years[1]) ? { tone: "none", percent: null, soft: false } : judge(m.value, marker, mode);
}

/** Antibodies that stay for life after a common infection or a vaccine. For HIV, hepatitis C, syphilis or autoimmune tests IgG is news. */
const COMMON = /cmv|цмв|cytomegal|цитомегал|ebv|вeб|epstein|епштейн|барр|herpes|герпес|hsv|впг|varicella|vzv|zoster|вітрян|rubella|краснух|measles|rubeola|(?<!\p{L})кір(?!\p{L})|mumps|паротит|parvo|парво|toxoplas|токсоплазм|pylori|пілорі|covid|sars|коронавірус/iu;
const isQuiet = (name: string) => /\bigg\b/i.test(name) && !/\big[ma]\b/i.test(name) && COMMON.test(name);

function judgeBy(value: CellValue, range: ReferenceRange, marker: Marker): Verdict {
  const plain = (tone: Tone): Verdict => ({ tone, percent: null, soft: false });
  const found: Verdict = isQuiet(`${marker.nameEn} ${marker.nameUa}`) ? { ...plain("found"), quiet: true } : plain("found");
  const absent = range.kind !== "none" && range.kind !== "qualitative" && ABSENCE.test(range.note ?? "");
  if (absent && value.kind === "qualitative") {
    return isPositive(value.text) ? found : isNegative(value.text) || isNormal(value.text) ? plain("ok") : plain("odd");
  }
  const status = flagStatus(value, range);
  if (status === "high" && absent) return found;
  if (status === "high" || status === "low") return { tone: status, percent: beyond(value, range), soft: false };
  return plain(status === "normal" || status === "match" ? "ok" : status === "mismatch" ? "odd" : "none");
}

function beyond(value: CellValue, range: ReferenceRange): number | null {
  if (value.kind !== "number") return null;
  const lo = lowOf(range);
  const hi = highOf(range);
  const limit = hi !== undefined && value.numeric >= hi ? hi : lo;
  return limit ? (Math.abs(value.numeric - limit) / Math.abs(limit)) * 100 : null;
}

export const isOff = (v: Verdict) => v.tone === "high" || v.tone === "low";
/** Worth a line on the overview: out of range, an unexpected answer in words, or something found that shouldn't be there. */
export const needsLook = (v: Verdict) => isOff(v) || v.tone === "odd" || (v.tone === "found" && !v.quiet);

export function buildRows(wb: ParsedWorkbook, mode: RangeMode): Row[] {
  const seen = new Map<string, number>();
  return wb.data.flatMap((s) =>
    s.markers.flatMap((marker) => {
      const base = `${s.name}/${markerKey(marker.nameEn || marker.nameUa)}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      const latest = marker.measurements.at(-1);
      if (!latest) return [];
      const verdict = judge(latest.value, marker, mode);
      let { range, source } = activeRange(marker, mode);
      // The bar, the text and the chart have to show the range the verdict is about.
      if (verdict.medical) [range, source] = [marker.standard, "standard"];
      if (verdict.unsure) range = { kind: "none", raw: "", unit: "unit" in range ? range.unit : undefined };
      const system = systemOf(marker, s.name);
      const group = system === "other" ? `other/${s.name}/${marker.category}` : system;
      return [{ id: `${base}/${n}`, sheet: s.name, marker, system, group, range, source, latest, verdict }];
    }),
  );
}

export interface Group {
  id: string;
  system: SystemKey;
  sheet: string;
  category: string;
  rows: Row[];
}

/** The twelve systems in a fixed order, then the file's other groups. */
export function groupRows(rows: Row[]): Group[] {
  const groups = new Map<string, Group>();
  for (const r of rows) {
    const g = groups.get(r.group) ?? { id: r.group, system: r.system, sheet: r.sheet, category: r.marker.category, rows: [] };
    g.rows.push(r);
    groups.set(r.group, g);
  }
  const at = (g: Group) => (g.system === "other" ? SYSTEMS.length : SYSTEMS.indexOf(g.system));
  return [...groups.values()].sort((a, b) => at(a) - at(b));
}

export const count = (rows: Row[], tone: Tone) => rows.filter((r) => r.verdict.tone === tone).length;

const rank = (r: Row) => (r.verdict.tone === "found" ? 0 : isOff(r.verdict) ? 1 : 2);
/** Something found first, then the farthest from its limit, then other words. */
export const bySeverity = (a: Row, b: Row) =>
  rank(a) - rank(b) || Number(a.verdict.soft) - Number(b.verdict.soft) || (b.verdict.percent ?? 1e9) - (a.verdict.percent ?? 1e9);

/** What needs a look first; the rest keeps the order of the file. */
export const byLook = (a: Row, b: Row) => Number(needsLook(b.verdict)) - Number(needsLook(a.verdict)) || (needsLook(a.verdict) ? bySeverity(a, b) : 0);

// --- place on the norm bar ----------------------------------------------------------
/** Where the lower and upper limit sit on every bar, 0…1. */
export const BAR = { low: 0.32, high: 0.68, end: 0.05, far: 60 };

/**
 * Place of a value on the bar. Between the limits it is proportional; outside,
 * the end of the bar is 60 % beyond the crossed limit, the same for every marker.
 */
export function place(v: number, range: ReferenceRange): number | null {
  const lo = lowOf(range);
  const hi = highOf(range);
  if (lo === undefined && hi === undefined) return null;
  const share = (limit: number) => Math.min(limit ? Math.abs(v / limit - 1) / (BAR.far / 100) : 1, 1);
  // A result equal to "<5" is already outside: it stands beside the line, not inside.
  const edge = 0.015;
  if (hi !== undefined && (v > hi || (v === hi && range.kind === "lt"))) return BAR.high + edge + share(hi) * (1 - BAR.high - BAR.end - edge);
  if (lo !== undefined && (v < lo || (v === lo && range.kind === "gt"))) return BAR.low - edge - share(lo) * (BAR.low - BAR.end - edge);
  let f: number;
  if (lo !== undefined && hi !== undefined) f = hi === lo ? 0.5 : (v - lo) / (hi - lo);
  else if (hi !== undefined) f = hi > 0 ? Math.max(0, v / hi) : 1 - share(hi);
  else f = share(lo!);
  return BAR.low + 0.02 + f * (BAR.high - BAR.low - 0.04);
}
