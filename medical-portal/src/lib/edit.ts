import type { DataSheet, Marker, Measurement, ParsedWorkbook } from "../types";
import { alternatives } from "./person";
import { parseReferenceRange } from "./parseReferenceRange";
import { parseValue } from "./parseValue";

// Editing the workbook in memory. Every function returns a new workbook and
// leaves the original untouched, so React sees the change and undo is trivial.

export interface NewMarker {
  nameEn: string;
  nameUa: string;
  category: string;
  standard: string;
  biohacker: string;
}

/** One typed result; empty text removes the marker's result for that day. */
export interface ResultEntry {
  /** Position in the sheet's `markers` (names may repeat in real files). */
  marker: number;
  text: string;
  /** Which of the day's results, if the marker has several. */
  nth?: number;
}

export const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** Recomputes a sheet's derived lists after its markers changed. */
function rebuild(name: string, markers: Marker[]): DataSheet {
  const dates = new Map<number, Date>();
  const categories: string[] = [];
  for (const m of markers) {
    if (!categories.includes(m.category)) categories.push(m.category);
    for (const x of m.measurements) dates.set(x.date.getTime(), x.date);
  }
  return { name, markers, categories, dates: [...dates.values()].sort((a, b) => +a - +b) };
}

function replaceSheet(wb: ParsedWorkbook, name: string, change: (s: DataSheet) => DataSheet): ParsedWorkbook {
  return { ...wb, data: wb.data.map((s) => (s.name === name ? change(s) : s)) };
}

/** Position of the day's nth result, or of its first if there are fewer; -1 when the day has none. */
function positionOn(marker: Marker, date: Date, nth = 0): number {
  const all = marker.measurements.flatMap((m, i) => (sameDay(m.date, date) ? [i] : []));
  return all[nth] ?? all[0] ?? -1;
}

function withResult(marker: Marker, date: Date, text: string, nth?: number): Marker {
  const value = parseValue(text);
  const at = positionOn(marker, date, nth);
  const rest = marker.measurements.filter((_, i) => i !== at);
  if (value.kind === "empty") {
    return rest.length === marker.measurements.length ? marker : { ...marker, measurements: rest };
  }
  const added: Measurement = { date, raw: text.replace(/\s+/g, " ").trim(), value };
  // A correction of the same result, not another one.
  if (at >= 0) return { ...marker, measurements: marker.measurements.map((m, i) => (i === at ? { ...added, ...(m.id !== undefined && { id: m.id }) } : m)) };
  return { ...marker, measurements: [...rest, added].sort((a, b) => +a.date - +b.date) };
}

/** Adds, changes or (with empty text) removes results of one day. */
export function setResults(wb: ParsedWorkbook, sheet: string, date: Date, entries: ResultEntry[]): ParsedWorkbook {
  return replaceSheet(wb, sheet, (s) => {
    const markers = [...s.markers];
    for (const e of entries) if (markers[e.marker]) markers[e.marker] = withResult(markers[e.marker], date, e.text, e.nth);
    return rebuild(s.name, markers);
  });
}

export function toMarker(m: NewMarker, sheet: string): Marker {
  const clean = (x: string) => x.replace(/\s+/g, " ").trim();
  const standardText = alternatives(clean(m.standard));
  const biohackerText = alternatives(clean(m.biohacker));
  const standard = parseReferenceRange(standardText[0]);
  const biohacker = parseReferenceRange(biohackerText[0]);
  const source = {
    ...(standardText.length > 1 && { standard: clean(m.standard) }),
    ...(biohackerText.length > 1 && { biohacker: clean(m.biohacker) }),
  };
  if ("unit" in standard && standard.unit && "unit" in biohacker && !biohacker.unit) biohacker.unit = standard.unit;
  return {
    nameEn: clean(m.nameEn) || clean(m.nameUa),
    nameUa: clean(m.nameUa),
    category: clean(m.category) || sheet,
    standard,
    biohacker,
    measurements: [],
    ...(Object.keys(source).length > 0 && { source }),
  };
}

/** Appends a marker (creating the sheet if needed); its index is the previous marker count. */
export function addMarker(wb: ParsedWorkbook, sheet: string, marker: NewMarker): ParsedWorkbook {
  if (!wb.data.some((s) => s.name === sheet)) wb = { ...wb, data: [...wb.data, rebuild(sheet, [])] };
  return replaceSheet(wb, sheet, (s) => rebuild(s.name, [...s.markers, toMarker(marker, s.name)]));
}

/** Text already recorded for a marker on a day ("" when none). */
export function resultOn(marker: Marker, date: Date | null, nth?: number): string {
  return (date && marker.measurements[positionOn(marker, date, nth)]?.raw) || "";
}

/** A blank workbook for people who start without a spreadsheet. */
export function emptyWorkbook(): ParsedWorkbook {
  return { fileName: "lab_results.xlsx", data: ["Blood", "Urine"].map((n) => rebuild(n, [])), info: [], events: [], person: {} };
}
