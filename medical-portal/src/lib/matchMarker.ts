import type { CatalogEntry } from "../data/markerCatalog";
import type { Marker, ParsedWorkbook } from "../types";
import { catalogIndex, inParentheses, otherTest, unfit, withoutParentheses } from "./catalogNames";
import { doubtful } from "./comparable";
import { foldName } from "./foldName";
import { sectionOf, type ReportRow, type Section } from "./labReport";
import { parseReferenceRange, rangeUnit } from "./parseReferenceRange";
import { parseValue } from "./parseValue";
import { conversionFactor, parseUnit } from "./unitMath";

// Finds which marker of the user's file a PDF row belongs to. Only exact names
// (after normalisation) count; anything uncertain is left for the user, since
// filing a result under the wrong marker is worse than asking.

/** The name, the name without its parentheses, and what is inside them. */
function variants(name: string): string[] {
  const inner = inParentheses(name).filter((x) => x.length > 1 && x !== "%" && !/абс|крові|сироватк|men|fasting|натщ/i.test(x));
  if (otherTest(name)) return [foldName(name)];
  const outer = withoutParentheses(name);
  return [...new Set([name, outer, ...inner, ...outer.split(/\s*[,/]\s+/)].map(foldName).filter(Boolean))];
}

function catalogEntry(name: string, form: CatalogEntry["form"]): CatalogEntry | null {
  if (otherTest(name)) return null;
  const found = new Set<CatalogEntry>();
  // The full name decides if it is known; its parts are tried only otherwise.
  for (const v of variants(name)) {
    for (const c of catalogIndex.get(v) ?? []) if (!c.form || !form || c.form === form) found.add(c);
    if (found.size) break;
  }
  return found.size === 1 ? [...found][0] : null;
}

const formOf = (unit: string): CatalogEntry["form"] => {
  const d = parseUnit(unit)?.dim;
  return d === "%" ? "percent" : d === "cells" ? "count" : undefined;
};

const stripSection = (name: string) =>
  name.replace(/^urine\s+|^stool\s+|\((?:fa?ecal|stool)\)|(?<!\p{L})(?:у|в)?\s*(?:сечі|калі)(?!\p{L})/giu, " ");

export interface MatchedRow {
  row: ReportRow;
  /** Where it goes: an existing marker, or null for a new one. */
  target: { sheet: string; marker: number } | null;
  /** The value as it will be saved, in the target's unit. */
  value: string;
  /** What the user should look at before accepting. */
  issue: "converted" | "unitMismatch" | null;
  catalog: CatalogEntry | null;
  /** Suggested sheet for a new marker. */
  sheet: string;
}

const sheetSection = (name: string): Exclude<Section, null> => sectionOf(name) ?? "blood";

/** Value of a row expressed in a marker's unit, and whether that needs attention. */
export function valueFor(row: ReportRow, marker: Marker | null): Pick<MatchedRow, "value" | "issue"> {
  const to = marker ? rangeUnit(marker.standard) ?? rangeUnit(marker.biohacker) : undefined;
  const v = parseValue(row.value);
  if (!marker || !to || (v.kind !== "number" && v.kind !== "operator")) return { value: row.value, issue: null };
  if (!row.unit) return { value: row.value, issue: "unitMismatch" };
  const k = conversionFactor(row.unit, to, marker.nameEn);
  if (k === null) return { value: row.value, issue: "unitMismatch" };
  if (Math.abs(k - 1) < 1e-9) return { value: row.value, issue: null };
  // 6500 or 6.5? The person has to tell.
  if (doubtful(row.value)) return { value: row.value, issue: "unitMismatch" };
  const text = String(Number((v.numeric * k).toPrecision(4)));
  return { value: v.kind === "operator" ? v.op + text : text, issue: "converted" };
}

export function matchRows(rows: ReportRow[], wb: ParsedWorkbook): MatchedRow[] {
  return rows.map((row) => {
    const section = row.section ?? "blood";
    const form = formOf(row.unit);
    const sheets = wb.data.filter((s) => sheetSection(s.name) === section);
    // Urine and stool results never land among blood markers: the sheet is created if missing.
    const sheet = sheets[0]?.name ?? { blood: "Blood", urine: "Urine", stool: "Stool" }[section];
    const names = new Set(variants(section === "blood" ? row.name : stripSection(row.name)));
    // Urine and stool share names with blood tests, so the catalog is blood-only.
    const catalog = section === "blood" && !unfit(row.name, row.unit) ? catalogEntry(row.name, form) : null;

    const hits: { sheet: string; marker: number }[] = [];
    const byCatalog: typeof hits = [];
    for (const s of sheets) {
      s.markers.forEach((m, i) => {
        const own = [m.nameEn, m.nameUa].filter(Boolean).map((n) => (section === "blood" ? n : stripSection(n)));
        const markerForm = /%/.test(m.nameEn + m.nameUa) ? "percent" : /#|абс/i.test(m.nameEn + m.nameUa) ? "count" : undefined;
        if (form && markerForm && form !== markerForm) return;
        if (own.some((n) => variants(n).some((v) => names.has(v)))) hits.push({ sheet: s.name, marker: i });
        if (catalog && own.some((n) => catalogEntry(n, markerForm) === catalog)) byCatalog.push({ sheet: s.name, marker: i });
      });
    }
    const target = byCatalog.length === 1 ? byCatalog[0] : byCatalog.length === 0 && hits.length === 1 ? hits[0] : null;
    const marker = target ? wb.data.find((s) => s.name === target.sheet)!.markers[target.marker] : null;
    return { row, target, catalog, sheet, ...valueFor(row, marker) };
  });
}

/** The PDF's own range, when it says something else than the user's file. */
export function rangeDiffers(row: ReportRow, marker: Marker): boolean {
  const a = parseReferenceRange(row.range);
  const b = marker.standard;
  const unit = rangeUnit(b);
  const k = row.unit && unit ? conversionFactor(row.unit, unit, marker.nameEn) : null;
  if (k === null) return false;
  const close = (x: number, y: number) => Math.abs(x * k - y) <= Math.max(1e-9, Math.abs(y) * 0.02);
  const lo = (r: typeof a) => ("low" in r ? r.low : null);
  const hi = (r: typeof a) => ("high" in r ? r.high : null);
  if (lo(a) === null && hi(a) === null) return false;
  const same = (x: number | null, y: number | null) => (x === null || y === null ? x === y : close(x, y));
  return !same(lo(a), lo(b)) || !same(hi(a), hi(b));
}
