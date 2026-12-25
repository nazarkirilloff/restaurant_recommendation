// Before anything is judged, a marker's results, its medical range and the
// personal target are brought to one unit and one way of writing numbers.
// Files merge and people type, so "0.9 mg/dL" can stand beside "62–106 µmol/L",
// a target "<70 mg/dL" beside "<3.0 mmol/L", and "1,100" can mean 1100 or 1.1.
// What can't be brought together gets no verdict, never a guess.
import type { CellValue, Marker, Measurement, ParsedWorkbook, ReferenceRange } from "../types";
import { rangeUnit } from "./parseReferenceRange";
import { parseValue } from "./parseValue";
import { conversionFactor, parseUnit } from "./unitMath";

/** A unit the portal can compute with, so that a mismatch is a fact and not a spelling. */
const knownUnit = (u: string | undefined): u is string => !!u && !(parseUnit(u)?.dim.startsWith("=") ?? true);

/** Factor from one unit to another; 1 when either is missing or unfamiliar; null when they can't be converted. */
export function factorBetween(from: string | undefined, to: string | undefined, nameEn: string): number | null {
  if (!knownUnit(from) || !knownUnit(to)) return 1;
  const k = conversionFactor(from, to, nameEn);
  return k !== null && Math.abs(k - 1) < 1e-9 ? 1 : k;
}
export const four = (n: number) => Number(n.toPrecision(4));

const WITH_UNIT = /^((?:<=|>=|[<>≤≥])?\s*[+-]?\d+(?:[.,]\d+)?)\s*([^\d\s()].*)$/;
/** "0.9 mg/dL" → ["0.9", "mg/dL"]; null for anything without a unit the portal knows. */
export function ownUnit(raw: string): [number: string, unit: string] | null {
  const m = WITH_UNIT.exec(raw.trim());
  return m && knownUnit(m[2]) ? [m[1], m[2]] : null;
}

/** A result in the marker's unit; as plain text (so without a verdict) if its own unit doesn't fit. */
export function inUnit(m: Measurement, unit: string | undefined, nameEn: string): Measurement {
  const own = ownUnit(m.raw);
  if (!own) return m;
  const k = factorBetween(own[1], unit, nameEn);
  if (k === null) return { ...m, value: { kind: "qualitative", text: m.raw } };
  return times({ ...m, raw: own[0], value: parseValue(own[0]) }, k);
}
export function times(m: Measurement, k: number): Measurement {
  if (k === 1 || (m.value.kind !== "number" && m.value.kind !== "operator")) return m;
  const raw = `${m.value.kind === "operator" ? m.value.op : ""}${four(m.value.numeric * k)}`;
  return { ...m, raw, value: parseValue(raw) };
}

function rangeTimes(r: ReferenceRange, k: number, unit: string): ReferenceRange {
  const note = r.note ? ` (${r.note})` : "";
  switch (r.kind) {
    case "between": {
      const [low, high] = [four(r.low * k), four(r.high * k)];
      return { kind: "between", low, high, unit, note: r.note, raw: `${low}–${high} ${unit}${note}` };
    }
    case "lt":
    case "lte": {
      const high = four(r.high * k);
      return { kind: r.kind, high, unit, note: r.note, raw: `${r.kind === "lt" ? "<" : "≤"}${high} ${unit}${note}` };
    }
    case "gt":
    case "gte": {
      const low = four(r.low * k);
      return { kind: r.kind, low, unit, note: r.note, raw: `${r.kind === "gt" ? ">" : "≥"}${low} ${unit}${note}` };
    }
    default:
      return r;
  }
}

// --- "1,100" -----------------------------------------------------------------------
export type Comma = "decimal" | "grouping" | null;
const GROUP = /^([<>≤≥]=?\s*)?[1-9]\d{0,2},\d{3}$/;

/** How this file writes numbers, told by the texts that leave no doubt. */
export function commaOf(wb: ParsedWorkbook): Comma {
  let dot = false;
  let comma = false;
  const look = (text: string) => {
    dot ||= /\d\.\d/.test(text);
    comma ||= /(?<!\d)0,\d|\d,\d{1,2}(?!\d)/.test(text);
  };
  for (const s of wb.data) {
    for (const m of s.markers) {
      look(m.source?.standard ?? m.standard.raw);
      look(m.source?.biohacker ?? m.biohacker.raw);
      m.measurements.forEach((x) => look(x.raw));
    }
  }
  return dot === comma ? null : comma ? "decimal" : "grouping";
}

const inside = (n: number, lo: number | undefined, hi: number | undefined) => (lo === undefined || n >= lo) && (hi === undefined || n <= hi);

function plainRange(r: ReferenceRange, comma: Comma, seen: number[]): ReferenceRange {
  if (!("grouped" in r) || !r.grouped) return r;
  const { grouped, ...decimal } = r;
  const thousands = { ...decimal, ...grouped } as ReferenceRange;
  // "1,005–1,030" or "1,500–4,500": the results themselves tell which one is meant. The two
  // readings are a thousand times apart, so a result near one of them is far from the other.
  if (r.kind === "between" && seen.length) {
    const near = (lo: number, hi: number) => seen.every((n) => n >= lo / 5 && n <= hi * 5);
    if (near(r.low, r.high)) return decimal;
    if (near(grouped.low ?? r.low, grouped.high ?? r.high)) return thousands;
  }
  if (comma) return comma === "decimal" ? decimal : thousands;
  return seen.length ? { kind: "none", raw: r.raw, unit: r.unit, note: r.note, unclear: true } : decimal;
}

function plainValue(m: Measurement, comma: Comma): Measurement {
  if (!GROUP.test(m.raw.trim()) || comma === "decimal") return m;
  if (comma === null) return { ...m, value: { kind: "qualitative", text: m.raw } };
  const raw = m.raw.replace(",", "");
  return { ...m, raw, value: parseValue(raw) };
}

export function comparableMarker(m: Marker, comma: Comma = null): Marker {
  const seen = m.measurements.flatMap((x) => (x.value.kind === "number" && !GROUP.test(x.raw) ? [x.value.numeric] : []));
  const fix = (r: ReferenceRange) => plainRange(r, comma, seen);
  const standard = fix(m.standard);
  let biohacker = fix(m.biohacker);
  const unit = rangeUnit(standard) ?? rangeUnit(biohacker) ?? m.measurements.map((x) => ownUnit(x.raw)?.[1]).filter(Boolean).at(-1);

  const toStandard = (r: ReferenceRange): ReferenceRange => {
    const k = factorBetween(rangeUnit(r), rangeUnit(standard), m.nameEn);
    return k === 1 ? r : k === null ? { kind: "none", raw: r.raw, unit: rangeUnit(standard) } : rangeTimes(r, k, rangeUnit(standard)!);
  };
  biohacker = toStandard(biohacker);
  const measurements = m.measurements.map((x) => {
    // "1,02" is a decimal either way; "1,020" is one too if it fits the range as it is.
    const clear = comma === null && "low" in standard && x.value.kind === "number" && inside(x.value.numeric, standard.low, "high" in standard ? standard.high : undefined);
    return inUnit(clear ? x : plainValue(x, comma), unit, m.nameEn);
  });
  const options = m.options && { standard: m.options.standard?.map(fix), biohacker: m.options.biohacker?.map((r) => toStandard(fix(r))) };
  const shown = standard.kind === "none" && !standard.unit && unit ? { ...standard, unit } : standard;
  if (shown === m.standard && biohacker === m.biohacker && !options && measurements.every((x, i) => x === m.measurements[i])) return m;
  return { ...m, standard: shown, biohacker, measurements, ...(options && { options }) };
}

/** What is being typed into the editor, read the way it will be read once saved. */
export function typed(text: string, marker: Marker, comma: Comma): { value: CellValue; marker: Marker } {
  const m = comparableMarker({ ...marker, measurements: [...marker.measurements, { date: new Date(0), raw: text, value: parseValue(text) }] }, comma);
  return { value: m.measurements.at(-1)!.value, marker: m };
}

export function comparable(wb: ParsedWorkbook): ParsedWorkbook {
  const comma = commaOf(wb);
  return { ...wb, data: wb.data.map((s) => ({ ...s, markers: s.markers.map((m) => comparableMarker(m, comma)) })) };
}
