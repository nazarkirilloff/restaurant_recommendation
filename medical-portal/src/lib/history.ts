// How markers moved over time: used by the dynamics screen and the archive.
import type { Marker, Measurement, ParsedWorkbook, RangeMode, ReferenceRange } from "../types";
import { isoDay } from "./dates";
import { highOf, isNumeric, isOff, judge, lowOf, type Row, type Verdict } from "./rows";

export interface Point {
  m: Measurement;
  verdict: Verdict;
}
export const history = (marker: Marker, mode: RangeMode, from?: Date): Point[] =>
  marker.measurements.filter((m) => !from || m.date >= from).map((m) => ({ m, verdict: judge(m.value, marker, mode) }));

/** Distance to the nearest limit, in % of that limit; negative outside. */
export function room(v: number, range: ReferenceRange): number | null {
  const lo = lowOf(range);
  const hi = highOf(range);
  const d = [...(lo ? [((v - lo) / Math.abs(lo)) * 100] : []), ...(hi ? [((hi - v) / Math.abs(hi)) * 100] : [])];
  return d.length ? Math.min(...d) : null;
}

export type Course = "returned" | "left" | "near" | "calm" | "out";
export interface Moved {
  row: Row;
  points: Point[];
}

/**
 * Sorts markers with at least two judged results by what happened to them.
 * "near" only describes distance, it is not a medical sign: always in range,
 * now under 20 % from a limit and at least 10 points closer than at first.
 */
export function courses(rows: Row[], from?: Date): Record<Course, Moved[]> {
  const out: Record<Course, Moved[]> = { returned: [], left: [], near: [], calm: [], out: [] };
  for (const row of rows) {
    const points = history(row.marker, row.source, from).filter((p) => isNumeric(p.m.value) && (isOff(p.verdict) || p.verdict.tone === "ok"));
    // "<50" against "<34" can't be judged: then nothing is known about where the marker is now.
    if (points.length < 2 || points.at(-1)!.m.date < row.latest.date) continue;
    const off = points.map((p) => isOff(p.verdict));
    const now = off.at(-1)!;
    const value = (p: Point) => (p.m.value.kind === "number" ? room(p.m.value.numeric, row.range) : null);
    const first = value(points[0]);
    const last = value(points.at(-1)!);
    const course: Course = now
      ? off.every(Boolean) ? "out" : "left"
      : off.some(Boolean) ? "returned"
      : first !== null && last !== null && first - last >= 10 && last < 20 ? "near" : "calm";
    out[course].push({ row, points });
  }
  const by = (m: Moved, i: number) => {
    const p = m.points.at(i)!;
    return p.m.value.kind === "number" ? (room(p.m.value.numeric, m.row.range) ?? 0) : 0;
  };
  out.returned.sort((a, b) => by(a, 0) - by(b, 0));
  for (const k of ["left", "out", "near"] as const) out[k].sort((a, b) => by(a, -1) - by(b, -1));
  out.calm.sort((a, b) => b.points.length - a.points.length);
  return out;
}

/** Date since which every result has been in range, if the latest one is. */
export function okSince(points: Point[]): Date | null {
  let since: Date | null = null;
  for (const p of [...points].reverse()) {
    if (p.verdict.tone !== "ok") break;
    since = p.m.date;
  }
  return since;
}

// --- analyses (one per day) -----------------------------------------------------------
export interface Analysis {
  day: string;
  date: Date;
  sheets: string[];
  total: number;
  ok: number;
  high: number;
  low: number;
  other: number;
}

/** Every day with results, newest first. */
export function analyses(wb: ParsedWorkbook, mode: RangeMode): Analysis[] {
  const days = new Map<string, Analysis>();
  for (const s of wb.data) {
    for (const marker of s.markers) {
      for (const m of marker.measurements) {
        const day = isoDay(m.date);
        const a = days.get(day) ?? { day, date: m.date, sheets: [], total: 0, ok: 0, high: 0, low: 0, other: 0 };
        days.set(day, a);
        if (!a.sheets.includes(s.name)) a.sheets.push(s.name);
        a.total++;
        const { tone } = judge(m.value, marker, mode);
        if (tone === "ok" || tone === "high" || tone === "low") a[tone]++;
        else a.other++;
      }
    }
  }
  return [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
}

export interface Pair {
  marker: Marker;
  sheet: string;
  range: ReferenceRange;
  source: RangeMode;
  a: Point;
  b: Point;
  kind: "returned" | "left" | "off" | "ok" | "other";
}

/** Markers tested on both days. */
export function comparePair(wb: ParsedWorkbook, rows: Row[], mode: RangeMode, a: string, b: string): Pair[] {
  const row = new Map(rows.map((r) => [r.marker, r]));
  return wb.data.flatMap((s) =>
    s.markers.flatMap((marker): Pair[] => {
      const on = (day: string): Point | null => {
        const m = marker.measurements.find((x) => isoDay(x.date) === day);
        return m ? { m, verdict: judge(m.value, marker, mode) } : null;
      };
      const x = on(a);
      const y = on(b);
      if (!x || !y) return [];
      const judged = [x, y].every((p) => isOff(p.verdict) || p.verdict.tone === "ok");
      const [p, q] = [isOff(x.verdict), isOff(y.verdict)];
      return [{ marker, sheet: s.name, range: row.get(marker)?.range ?? marker.standard, source: row.get(marker)?.source ?? "standard", a: x, b: y, kind: !judged ? "other" : p && q ? "off" : p ? "returned" : q ? "left" : "ok" }];
    }),
  );
}

/** Removes every result of one day. */
export function withoutDay(wb: ParsedWorkbook, day: string): ParsedWorkbook {
  return {
    ...wb,
    data: wb.data.map((s) => ({
      ...s,
      dates: s.dates.filter((d) => isoDay(d) !== day),
      markers: s.markers.map((m) => {
        const measurements = m.measurements.filter((x) => isoDay(x.date) !== day);
        return measurements.length === m.measurements.length ? m : { ...m, measurements };
      }),
    })),
  };
}
