// Before anything is judged, a marker's results, its medical range and the
// personal target are brought to one unit and one way of writing numbers.
// Files merge and people type, so "0.9 mg/dL" can stand beside "62–106 µmol/L",
// a target "<70 mg/dL" beside "<3.0 mmol/L", and "1,100" can mean 1100 or 1.1.
// What can't be brought together gets no verdict, never a guess.
import type { CellValue, Marker, Measurement, ParsedWorkbook, Reading, ReferenceRange } from "../types";
import { alternatives } from "./person";
import { isNumericRange, parseReferenceRange, rangeUnit } from "./parseReferenceRange";
import { apart, joinThousands, MARK_AFTER_UNIT, parseValue } from "./parseValue";
import { conversionFactor, otherUnit, parseUnit } from "./unitMath";

/** A unit the portal can compute with, so that a mismatch is a fact and not a spelling. */
const knownUnit = (u: string | undefined): u is string => !!u && !(parseUnit(u)?.dim.startsWith("=") ?? true);

/** Factor from one unit to another; 1 when either is missing; null when they can't be converted. */
export function factorBetween(from: string | undefined, to: string | undefined, nameEn: string): number | null {
  if (!from || !to || from === to) return 1;
  const k = conversionFactor(from, to, nameEn);
  return k !== null && Math.abs(k - 1) < 1e-9 ? 1 : k;
}
export const four = (n: number) => Number(n.toPrecision(4));

const WITH_UNIT = /^((?:<=|>=|[<>≤≥])?\s*[+-]?\d+(?:[.,]\d+)?)\s*([^\d\s()].*)$/;
/** "0.9 mg/dL" → ["0.9", "mg/dL"]; null for anything without a unit: "5.6 high". */
export function ownUnit(raw: string): [number: string, unit: string] | null {
  const m = WITH_UNIT.exec(joinThousands(apart(raw.replace(/\s+/g, " ").trim()).replace(MARK_AFTER_UNIT, "")));
  // Not "15-20 в п/з".
  if (!m || /^[-–—]/.test(m[2])) return null;
  return (knownUnit(m[2]) || /\p{L}\/\p{L}/u.test(m[2])) ? [m[1], m[2]] : null;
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

/** A result with its unit written out, for a place where the unit would be lost: "14.5" → "14.5 g/dL". */
export function withUnit(m: Measurement, unit: string | undefined): Measurement {
  if (!knownUnit(unit) || ownUnit(m.raw) || (m.value.kind !== "number" && m.value.kind !== "operator")) return m;
  const raw = [`${m.raw.trim()} ${unit}`, `${m.value.kind === "operator" ? m.value.op : ""}${m.value.numeric} ${unit}`].find(ownUnit);
  return raw ? { ...m, raw, value: parseValue(raw) } : m;
}

/**
 * Whether results without any unit can be taken as given in the unit of `range`:
 * they are of its size, and wouldn't be if they were in the marker's other common unit.
 */
export function likelyIn(range: ReferenceRange, nameEn: string, results: Measurement[]): boolean {
  const unit = rangeUnit(range);
  if (!knownUnit(unit)) return true;
  const lo = "low" in range ? range.low / 5 : -Infinity;
  const hi = "high" in range ? range.high * 5 : Infinity;
  const own = results.flatMap((x) => (!ownUnit(x.raw) && (x.value.kind === "number" || x.value.kind === "operator") ? [x.value.numeric] : []));
  if (!own.length) return true;
  const fits = (k: number) => own.every((n) => n * k >= lo && n * k <= hi);
  const other = otherUnit(unit, nameEn);
  const k = other && conversionFactor(other, unit, nameEn);
  return fits(1) && !(k && fits(k));
}

export function rangeTimes(r: ReferenceRange, k: number, unit: string): ReferenceRange {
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

/** Whether a percent beside a range without a unit is meant as 45 ("0–1", "40–50") or as 0.45 ("0–0.05", "0.80–1.20"). Null: nobody can tell. */
export function percentOrShare(share: number, range: ReferenceRange, name: string): "percent" | "share" | null {
  const low = "low" in range ? range.low : 0;
  const top = "high" in range ? range.high : low > 0 ? low * 10 : Infinity;
  if (low > 0) {
    // The two readings are a hundred times apart: the right one is near the range.
    const away = (n: number) => Math.abs(Math.log(n < low ? low / n : n > top ? n / top : 1));
    const [a, b] = [away(share), away(share * 100)];
    return Math.abs(a - b) < Math.log(3) ? null : a < b ? "share" : "percent";
  }
  if (top >= 1) return "percent";
  // "0–0.01" and "<0.06" beside 0.5% and 5.5%; "0–0.5" may be either.
  if (top < 0.2 && share * 100 > top * 10) return "share";
  return /%/.test(name) ? "percent" : null;
}

// --- "1,100" -----------------------------------------------------------------------
/** What a comma means in a file: in its ranges, which one author wrote, and in its results, which may be typed later. */
export interface Comma {
  ranges: Reading;
  results: Reading;
}
const GROUP = /^([<>≤≥]=?\s*)?[1-9]\d{0,2},\d{3}$/;

/** How this file writes numbers, told by the texts that leave no doubt. */
export function commaOf(wb: ParsedWorkbook): Comma {
  let dot = false;
  let comma = false;
  const look = (text: string) => {
    dot ||= /\d\.\d/.test(text);
    comma ||= COMMA.test(text);
  };
  for (const s of wb.data) {
    for (const m of s.markers) {
      look(m.source?.standard ?? m.standard.raw);
      look(m.source?.biohacker ?? m.biohacker.raw);
    }
  }
  // A dot in a result says nothing: cells that hold numbers always come with one.
  const typed = comma || wb.data.some((s) => s.markers.some((m) => m.measurements.some((x) => COMMA.test(x.raw))));
  const say = (d: boolean, c: boolean): Reading => (d === c ? null : c ? "decimal" : "grouping");
  return { ranges: say(dot, comma), results: say(dot, typed) };
}
const COMMA = /(?<!\d)0,\d|\d,\d{1,2}(?!\d)/;

/** "1.500–4.500" beside a result of 3000: here the dot separates thousands. */
const DOTTED = /(?<![\d.,])[1-9]\d{0,2}\.\d{3}(?![\d.,])/;

const countsCells = (unit: string | undefined) => {
  const u = unit ? parseUnit(unit) : null;
  return u?.dim === "cells" && u.k === 1e6;
};

function plainRange(r: ReferenceRange, reading: Reading, seen: number[]): ReferenceRange {
  const top = "high" in r ? r.high : "low" in r ? r.low : 0;
  if (seen.length && DOTTED.test(r.raw) && seen.every((n) => n > top * 50)) return { kind: "none", raw: r.raw, unit: rangeUnit(r), note: r.note, unclear: true };
  if (!("grouped" in r) || !r.grouped) return r;
  const { grouped, ...decimal } = r;
  const thousands = { ...decimal, ...grouped } as ReferenceRange;
  // Nobody counts thousandths of a cell: "4,000–11,000 /µL".
  if (countsCells(r.unit)) return thousands;
  // "1,005–1,030" or "1,500–4,500": the results themselves tell which one is meant. The two
  // readings are a thousand times apart, so a result near one of them is far from the other.
  if (r.kind === "between" && seen.length) {
    const near = (lo: number, hi: number) => seen.every((n) => n >= lo / 5 && n <= hi * 5);
    if (near(r.low, r.high)) return decimal;
    if (near(grouped.low ?? r.low, grouped.high ?? r.high)) return thousands;
  }
  if (reading) return reading === "decimal" ? decimal : thousands;
  return seen.length ? { kind: "none", raw: r.raw, unit: r.unit, note: r.note, unclear: true } : r;
}

/** "1,100" or "1,100 pg/mL": can be read in two ways. */
export const doubtful = (raw: string) => GROUP.test((ownUnit(raw)?.[0] ?? raw).trim());

/** Null: nobody can tell which number it is. `range` is in the result's unit. */
function plainValue(m: Measurement, comma: Comma, range?: ReferenceRange): Measurement | null {
  if (!doubtful(m.raw)) return m;
  const raw = m.raw.replace(",", "");
  const thousands: Measurement = { ...m, raw, value: parseValue(raw) };
  if (countsCells(ownUnit(m.raw)?.[1] ?? (range && rangeUnit(range)))) return thousands;
  // The range can be read in two ways itself.
  if (range && "grouped" in range) return null;
  const reading = m.comma === undefined ? comma.results : m.comma;
  const usual = reading && (reading === "decimal" ? m : thousands);
  // "1,025" beside "<1.030": the limit is written with three decimals itself.
  if (range && range.kind !== "between" && /(?<!\d)\d\.\d{3}(?!\d)/.test(range.raw)) return m;
  if (range?.kind !== "between") return usual;
  // A range with two limits tells: "1,018" beside 1.005–1.030, "1,100" beside 200–900.
  const n = (x: Measurement) => ("numeric" in x.value ? x.value.numeric : NaN);
  const near = (x: Measurement) => n(x) >= range.low / 5 && n(x) <= range.high * 5;
  const fits = [m, thousands].filter(near);
  if (!usual) return fits.length === 1 ? fits[0] : null;
  if (near(usual) || !fits.length) return usual;
  return n(fits[0]) >= range.low && n(fits[0]) <= range.high ? fits[0] : null;
}

/** A result multiplied by `k` to come from `unit` to another one; if its number can be read in two ways, with its unit instead. */
export function brought(m: Measurement, k: number, unit: string | undefined, comma: Comma): Measurement {
  // A result that carries its own unit is converted when it's shown.
  if (k === 1 || ownUnit(m.raw)) return m;
  const plain = plainValue(m, comma);
  return plain ? times(plain, k) : withUnit(m, unit);
}

const GROUPS = /(?<![\d.,])([1-9]\d{0,2}),(\d{3})(?![\d.,])/g;
const sourceOf = (m: Marker, side: "standard" | "biohacker") => m.source?.[side] ?? m[side].raw;

/**
 * Notes beside every "1,100" how its own file means it, before it stands among
 * the numbers of other files. What the file doesn't tell stays untold for good.
 */
export function withCommas(wb: ParsedWorkbook): ParsedWorkbook {
  const comma = commaOf(wb);
  const range = (m: Marker, side: "standard" | "biohacker") => (m.comma?.[side] === undefined && sourceOf(m, side).search(GROUPS) >= 0 ? { [side]: comma.ranges } : {});
  return {
    ...wb,
    data: wb.data.map((s) => ({
      ...s,
      markers: s.markers.map((m) => {
        const noted = { ...m.comma, ...range(m, "standard"), ...range(m, "biohacker") };
        return {
          ...m,
          ...(Object.keys(noted).length > 0 && { comma: noted }),
          measurements: m.measurements.map((x) => (x.comma === undefined && doubtful(x.raw) ? { ...x, comma: comma.results } : x)),
        };
      }),
    })),
  };
}

/**
 * The same workbook with "1,100" written as 1100 or 1.100, for a file that others will read.
 * Each number is decided as on the screen; one that isn't decided there stays as it is, with
 * a question mark if its new neighbours would make it look clear.
 */
export function plainNumbers(before: ParsedWorkbook): ParsedWorkbook {
  const wb = withCommas(before);
  const sides = ["standard", "biohacker"] as const;
  const written = (text: string, by: "decimal" | "grouping") => text.replace(GROUPS, by === "grouping" ? "$1$2" : "$1.$2");
  const seenIn = (m: Marker) => m.measurements.flatMap((x) => (x.value.kind === "number" && !GROUP.test(x.raw) ? [x.value.numeric] : []));
  const known = (r: ReferenceRange) => isNumericRange(r) && !("grouped" in r && r.grouped);
  const rangeText = (text: string, reading: Reading, seen: number[]) =>
    text.search(GROUPS) < 0 ? text : alternatives(text).map((one) => {
      const parsed = parseReferenceRange(one);
      if (one.search(GROUPS) < 0 || !isNumericRange(parsed)) return one;
      const r = plainRange(parsed, reading, seen);
      return known(r) ? written(one, ("high" in r ? r.high : "low" in r ? r.low : 0) >= 1000 ? "grouping" : "decimal") : one;
    }).join("; ");
  const each = (book: ParsedWorkbook, change: (m: Marker) => { standard: string; biohacker: string; results: string[] }): ParsedWorkbook => ({
    ...book,
    data: book.data.map((s) => ({
      ...s,
      markers: s.markers.map((m) => {
        const { results, ...source } = change(m);
        const same = sides.every((side) => source[side] === sourceOf(m, side));
        return { ...m, ...(!same && { source, standard: parseReferenceRange(alternatives(source.standard)[0]) }), measurements: m.measurements.map((x, i) => (results[i] === x.raw ? x : { ...x, raw: results[i], value: parseValue(results[i]) })) };
      }),
    })),
  });
  const none: Comma = { ranges: null, results: null };
  /** What a doubtful result is by `comma` and its own note, or null. */
  const decided = (m: Marker, x: Measurement, comma: Comma, ranges: Reading) => {
    const range = plainRange(m.standard, ranges, seenIn(m));
    return plainValue(x, comma, factorBetween(ownUnit(x.raw)?.[1], rangeUnit(range), m.nameEn) === 1 ? range : undefined);
  };
  const plain = each(wb, (m) => ({
    standard: rangeText(sourceOf(m, "standard"), m.comma?.standard ?? null, seenIn(m)),
    biohacker: rangeText(sourceOf(m, "biohacker"), m.comma?.biohacker ?? null, seenIn(m)),
    results: m.measurements.map((x) => {
      const n = doubtful(x.raw) ? decided(m, x, none, m.comma?.standard ?? null) : null;
      return !n ? x.raw : n.raw === x.raw ? written(x.raw, "decimal") : n.raw;
    }),
  }));
  // How the finished file will be read.
  const comma = commaOf(plain);
  const unsure = (m: Marker, text: string) => (rangeText(text, comma.ranges, seenIn(m)) === text ? text : `? ${text}`);
  return each(plain, (m) => ({
    standard: unsure(m, sourceOf(m, "standard")),
    biohacker: unsure(m, sourceOf(m, "biohacker")),
    results: m.measurements.map((x) => (doubtful(x.raw) && decided(m, { ...x, comma: undefined }, comma, comma.ranges) ? `${x.raw} ?` : x.raw)),
  }));
}

export function comparableMarker(m: Marker, comma: Comma = { ranges: null, results: null }): Marker {
  const seen = m.measurements.flatMap((x) => (x.value.kind === "number" && !GROUP.test(x.raw) ? [x.value.numeric] : []));
  const fix = (r: ReferenceRange, side: "standard" | "biohacker") => plainRange(r, m.comma?.[side] === undefined ? comma.ranges : m.comma[side], seen);
  let standard = fix(m.standard, "standard");
  let biohacker = fix(m.biohacker, "biohacker");
  const unit = rangeUnit(standard) ?? rangeUnit(biohacker) ?? m.measurements.map((x) => ownUnit(x.raw)?.[1]).filter(Boolean).at(-1);

  const toStandard = (r: ReferenceRange): ReferenceRange => {
    const k = factorBetween(rangeUnit(r), rangeUnit(standard), m.nameEn);
    return k === 1 ? r : k === null ? { kind: "none", raw: r.raw, unit: rangeUnit(standard) } : rangeTimes(r, k, rangeUnit(standard)!);
  };
  biohacker = toStandard(biohacker);
  const measurements = m.measurements.map((x) => {
    const own = ownUnit(x.raw)?.[1];
    let plain = plainValue(x, comma, factorBetween(own, rangeUnit(standard), m.nameEn) === 1 ? standard : undefined);
    // "45%" beside "0.40–0.50".
    const share = own === "%" && !rangeUnit(standard) && isNumericRange(standard) && "numeric" in x.value && percentOrShare(x.value.numeric / 100, standard, `${m.nameEn} ${m.nameUa}`) !== "percent";
    if (plain && doubtful(plain.raw)) plain = { ...plain, raw: plain.raw.replace(",", ".") };
    return plain && !share ? inUnit(plain, unit, m.nameEn) : { ...x, value: { kind: "qualitative" as const, text: x.raw } };
  });
  const options = m.options && { standard: m.options.standard?.map((r) => fix(r, "standard")), biohacker: m.options.biohacker?.map((r) => toStandard(fix(r, "biohacker"))) };
  if ("grouped" in standard) standard = { ...standard, grouped: undefined };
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
