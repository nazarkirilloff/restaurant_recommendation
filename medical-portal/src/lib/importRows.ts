import type { ParsedWorkbook } from "../types";
import { addMarker, setResults, type NewMarker } from "./edit";
import { rangeWithUnit } from "./labReport";
import { ownUnit } from "./comparable";
import { entriesOf } from "./catalogNames";
import { FASTING } from "./foldName";
import type { MatchedRow } from "./matchMarker";
import { rangeUnit } from "./parseReferenceRange";
import { parseValue } from "./parseValue";
import { isNumeric } from "./rows";

/** A reviewed PDF row, as the user left it. */
export interface ImportRow {
  match: MatchedRow;
  /** Existing marker, or null to create one. */
  target: { sheet: string; marker: number } | null;
  value: string;
  use: boolean;
}

/** "Дефіцит | < 20 нг/мл": a limit alone may come from a table that explains results. */
export const loneLimit = ({ row }: MatchedRow) => !row.range && /^[<>≤≥]/.test(row.value);
/** Whether a row is ticked before the person has looked at it. */
export const startsTicked = (m: MatchedRow) => m.value !== "" && m.issue !== "unitMismatch" && !loneLimit(m);

/** The marker created for a row the file doesn't have, named as the catalog knows it. */
export function newMarkerFor({ row, catalog, sheet }: MatchedRow, wb: ParsedWorkbook): NewMarker {
  const taken = (n: string) => wb.data.some((s) => s.name === sheet && s.markers.some((m) => m.nameEn === n));
  // Without a range on the report the name decides about the reference range (lib/norms.ts),
  // so it may not say more than the report: "Glucose" isn't "Glucose (Fasting)".
  const sure = catalog && (row.range || (entriesOf(row.name).includes(catalog) && (!FASTING.test(catalog.en) || FASTING.test(row.name))));
  const known = catalog && sure && !taken(catalog.en) ? catalog : null;
  return {
    nameEn: known?.en ?? row.name,
    nameUa: known?.uk ?? "",
    category: known?.category ?? "",
    standard: rangeWithUnit(row.range, row.unit),
    biohacker: "",
  };
}

/** Adds the ticked rows as results of one day. */
export function applyImport(wb: ParsedWorkbook, rows: ImportRow[], date: Date): ParsedWorkbook {
  let next = wb;
  for (const r of rows) {
    if (!r.use) continue;
    let target = r.target;
    let text = r.value;
    if (!target) {
      const marker = newMarkerFor(r.match, next);
      next = addMarker(next, r.match.sheet, marker);
      target = { sheet: r.match.sheet, marker: next.data.find((s) => s.name === r.match.sheet)!.markers.length - 1 };
      // Without a range nothing else records the unit, so keep it with the value.
      if (!marker.standard && r.match.row.unit) text = `${text} ${r.match.row.unit}`;
    } else {
      const m = next.data.find((s) => s.name === target!.sheet)!.markers[target.marker];
      if (!rangeUnit(m.standard) && !rangeUnit(m.biohacker) && isNumeric(parseValue(text)) && r.match.row.unit && !ownUnit(text)) text = `${text} ${r.match.row.unit}`;
    }
    next = setResults(next, target.sheet, date, [{ marker: target.marker, text }]);
  }
  return next;
}
