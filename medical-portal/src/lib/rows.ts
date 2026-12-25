// What the screens show about a marker, worked out once per workbook and mode.
import type { CellValue, Marker, Measurement, ParsedWorkbook, RangeMode, ReferenceRange } from "../types";
import { flagStatus } from "./flagStatus";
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
  const status = flagStatus(value, range);
  const off = status === "high" || status === "low";
  if (status === "high" && ABSENCE.test(range.kind === "none" ? "" : range.note ?? "")) return { tone: "found", percent: null, soft: false };
  const std = source === "biohacker" ? flagStatus(value, marker.standard) : null;
  const tone: Tone = off ? status : status === "normal" || status === "match" ? "ok" : status === "mismatch" ? "odd" : "none";
  return { tone, percent: off ? beyond(value, range) : null, soft: off && std === "normal" };
}

function beyond(value: CellValue, range: ReferenceRange): number | null {
  if (value.kind !== "number") return null;
  const lo = lowOf(range);
  const hi = highOf(range);
  const limit = hi !== undefined && value.numeric >= hi ? hi : lo;
  return limit ? (Math.abs(value.numeric - limit) / Math.abs(limit)) * 100 : null;
}

export const isOff = (v: Verdict) => v.tone === "high" || v.tone === "low";
/** Worth a line on the overview: out of range, or an unexpected answer in words. */
export const needsLook = (v: Verdict) => isOff(v) || v.tone === "odd";

export function buildRows(wb: ParsedWorkbook, mode: RangeMode): Row[] {
  const seen = new Map<string, number>();
  return wb.data.flatMap((s) =>
    s.markers.flatMap((marker) => {
      const base = `${s.name}/${markerKey(marker.nameEn || marker.nameUa)}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      const latest = marker.measurements.at(-1);
      if (!latest) return [];
      const { range, source } = activeRange(marker, mode);
      const system = systemOf(marker, s.name);
      const group = system === "other" ? `other/${s.name}/${marker.category}` : system;
      return [{ id: `${base}/${n}`, sheet: s.name, marker, system, group, range, source, latest, verdict: judge(latest.value, marker, mode) }];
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

/** Farthest from the limit first; results in words after the numbers. */
export const bySeverity = (a: Row, b: Row) =>
  Number(isOff(b.verdict)) - Number(isOff(a.verdict)) || Number(a.verdict.soft) - Number(b.verdict.soft) || (b.verdict.percent ?? 1e9) - (a.verdict.percent ?? 1e9);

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
  if (hi !== undefined && v > hi) return BAR.high + share(hi) * (1 - BAR.high - BAR.end);
  if (lo !== undefined && v < lo) return BAR.low - share(lo) * (BAR.low - BAR.end);
  let f: number;
  if (lo !== undefined && hi !== undefined) f = hi === lo ? 0.5 : (v - lo) / (hi - lo);
  else if (hi !== undefined) f = hi ? Math.max(0, v / hi) : 0.5;
  else f = share(lo!);
  return BAR.low + 0.02 + f * (BAR.high - BAR.low - 0.04);
}
