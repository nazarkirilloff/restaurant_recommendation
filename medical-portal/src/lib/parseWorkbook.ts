import * as XLSX from "xlsx";
import type { DataSheet, HealthEvent, InfoSheet, Person, Marker, Measurement, ParseResult } from "../types";
import { localDate, parseDateText } from "./format";
import { alternatives } from "./person";
import { parseValue } from "./parseValue";
import { isNumericRange, parseReferenceRange, rangeUnit } from "./parseReferenceRange";

type Role = "nameEn" | "nameUa" | "category" | "standard" | "biohacker";

const ROLE_PATTERNS: [Role, RegExp][] = [
  ["nameUa", /^(marker|name|test)\s*\(?(ua|uk|укр)\)?$|^назва|^показник/i],
  ["nameEn", /^(marker|name|test|analyte|parameter)(\s*name)?\s*\(?(en)?\)?$/i],
  ["category", /^(category|panel|group|категорія|група)$/i],
  ["biohacker", /biohacker|optimal|target|оптимал/i],
  ["standard", /^(standard|reference|ref\.?|norm|range|норма|референс)/i],
];

const MAX_HEADER_SCAN = 10;

interface Cell {
  v: unknown;
  t?: string;
  w?: string;
  z?: string | number;
}

function cellAt(ws: XLSX.WorkSheet, r: number, c: number): Cell | undefined {
  return ws[XLSX.utils.encode_cell({ r, c })] as Cell | undefined;
}

function cellText(cell: Cell | undefined): string {
  if (!cell || cell.v == null) return "";
  if (cell.v instanceof Date) return cell.v.toISOString().slice(0, 10);
  if (typeof cell.v === "number") return cleanNumber(cell.v);
  // Collapse runs of whitespace, including non-breaking spaces from copy-paste.
  return String(cell.v).replace(/\s+/g, " ").trim();
}

/** 4.859999999999999 → "4.86": hides binary floating-point noise. */
function cleanNumber(n: number): string {
  return String(Number(n.toPrecision(12)));
}

/**
 * A result as text. Excel's own text ("5.0") is kept only if it says exactly the
 * same number: "4" for 4.4, "1,234" for 1234 or "9.0%" for 0.09 would be judged
 * differently when the text is read again.
 */
function resultText(cell: Cell | undefined, percent: boolean): string {
  if (typeof cell?.v !== "number") return cellText(cell);
  const shown = cell.w?.trim() ?? "";
  if (Number(shown) === cell.v) return shown;
  // A percent cell holds 0.057 and shows 5.7%; which one is meant, the range tells.
  const n = percent && /%/.test(typeof cell.z === "string" ? cell.z : shown) ? cell.v * 100 : cell.v;
  // Results of formulas (1.6666666666666667) don't need more than six digits.
  const digits = Math.abs(n) >= 1e6 || String(n).length < 9 ? 12 : 6;
  return cleanNumber(Number(n.toPrecision(digits)));
}

/** A header cell is a date if it is an Excel date serial or ISO / dd.mm.yyyy text. */
function headerDate(cell: Cell | undefined): Date | null {
  if (!cell || cell.v == null) return null;
  if (typeof cell.v === "number") {
    const fmt = typeof cell.z === "string" ? cell.z : undefined;
    const looksLikeSerial = cell.v > 20000 && cell.v < 80000; // ~1954–2119
    if ((fmt && XLSX.SSF.is_date(fmt)) || (cell.t === "d") || (!fmt && looksLikeSerial)) {
      // Header dates are calendar days. Snap serials a few seconds short of
      // midnight (a known SheetJS write artifact in some time zones) to that day.
      const day = cell.v % 1 > 1 - 1 / 1440 ? Math.ceil(cell.v) : Math.floor(cell.v);
      const p = XLSX.SSF.parse_date_code(day);
      return p ? localDate(p.y, p.m, p.d) : null;
    }
    return null;
  }
  if (cell.v instanceof Date) {
    return localDate(cell.v.getFullYear(), cell.v.getMonth() + 1, cell.v.getDate());
  }
  return parseDateText(String(cell.v));
}

interface Layout {
  headerRow: number;
  columns: Partial<Record<Role, number>>;
  dateColumns: { col: number; date: Date }[];
}

function detectLayout(ws: XLSX.WorkSheet, range: XLSX.Range): Layout | null {
  const lastScan = Math.min(range.e.r, range.s.r + MAX_HEADER_SCAN);
  for (let r = range.s.r; r <= lastScan; r++) {
    const columns: Partial<Record<Role, number>> = {};
    const dateColumns: { col: number; date: Date }[] = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = cellAt(ws, r, c);
      const date = headerDate(cell);
      if (date) {
        dateColumns.push({ col: c, date });
        continue;
      }
      const text = cellText(cell);
      if (!text) continue;
      for (const [role, re] of ROLE_PATTERNS) {
        if (columns[role] === undefined && re.test(text)) {
          columns[role] = c;
          break;
        }
      }
    }
    if (columns.nameEn !== undefined && dateColumns.length > 0) {
      return { headerRow: r, columns, dateColumns };
    }
  }
  return null;
}

function readInfoSheet(name: string, ws: XLSX.WorkSheet, range: XLSX.Range): InfoSheet {
  const lines: string[] = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    const parts: string[] = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
      const t = cellText(cellAt(ws, r, c));
      if (t) parts.push(t);
    }
    if (parts.length) lines.push(parts.join("  "));
  }
  return { name, lines };
}

function readDataSheet(
  name: string,
  ws: XLSX.WorkSheet,
  range: XLSX.Range,
  layout: Layout,
): DataSheet {
  const { columns, dateColumns } = layout;
  const markers: Marker[] = [];
  const categories: string[] = [];
  const usedDates = new Map<number, Date>();

  const text = (r: number, role: Role) =>
    columns[role] === undefined ? "" : cellText(cellAt(ws, r, columns[role]!));

  for (let r = layout.headerRow + 1; r <= range.e.r; r++) {
    const nameEn = text(r, "nameEn");
    if (!nameEn) continue;

    // A cell may list ranges for several groups; the first stands until the
    // portal knows who the results belong to (lib/person.ts).
    const standardText = alternatives(text(r, "standard"));
    const biohackerText = alternatives(text(r, "biohacker"));
    const standard = parseReferenceRange(standardText[0]);
    const biohacker = parseReferenceRange(biohackerText[0]);
    const source = {
      ...(standardText.length > 1 && { standard: text(r, "standard") }),
      ...(biohackerText.length > 1 && { biohacker: text(r, "biohacker") }),
    };
    // Biohacker targets are often written without a unit (">90 (higher = better)").
    if (isNumericRange(biohacker) && isNumericRange(standard)) {
      const b = biohacker as { unit?: string };
      const s = standard as { unit?: string };
      if (!b.unit && s.unit) b.unit = s.unit;
    }

    const unit = rangeUnit(standard) ?? rangeUnit(biohacker);
    const measurements: Measurement[] = [];
    for (const { col, date } of dateColumns) {
      const cell = cellAt(ws, r, col);
      const raw = resultText(cell, unit === undefined || /%/.test(unit));
      const value = parseValue(raw);
      if (value.kind === "empty") continue;
      measurements.push({ date, raw, value });
    }
    measurements.sort((a, b) => a.date.getTime() - b.date.getTime());

    // Section labels such as "ЛІПІДИ / LIPIDS": a name and nothing else.
    const categoryText = text(r, "category");
    if (
      measurements.length === 0 &&
      !categoryText &&
      standard.kind === "none" &&
      biohacker.kind === "none"
    ) {
      continue;
    }
    for (const m of measurements) usedDates.set(m.date.getTime(), m.date);

    const category = categoryText || name;
    if (!categories.includes(category)) categories.push(category);

    markers.push({
      nameEn,
      nameUa: text(r, "nameUa"),
      category,
      standard,
      biohacker,
      measurements,
      ...(Object.keys(source).length > 0 && { source }),
    });
  }

  const dates = [...usedDates.values()].sort((a, b) => a.getTime() - b.getTime());
  return { name, markers, categories, dates };
}

/** The portal's own "Events" sheet: a date column and a text column. */
function readEvents(name: string, ws: XLSX.WorkSheet, range: XLSX.Range): HealthEvent[] | null {
  if (!/^(events?|події)$/i.test(name.trim())) return null;
  const out: HealthEvent[] = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    const date = headerDate(cellAt(ws, r, range.s.c));
    const text = cellText(cellAt(ws, r, range.s.c + 1));
    if (date && text) out.push({ date, text });
  }
  return out.length ? out.sort((a, b) => +a.date - +b.date) : null;
}

/** The portal's own "Profile" sheet: "Sex" and "Birth year". */
function readPerson(name: string, ws: XLSX.WorkSheet, range: XLSX.Range): Person | null {
  if (!/^profile$/i.test(name.trim())) return null;
  const p: Person = {};
  for (let r = range.s.r; r <= range.e.r; r++) {
    const key = cellText(cellAt(ws, r, range.s.c));
    const value = cellText(cellAt(ws, r, range.s.c + 1));
    if (/^sex$/i.test(key) && /^(male|female)$/i.test(value)) p.sex = value.toLowerCase() as Person["sex"];
    if (/^birth year$/i.test(key) && /^(19|20)\d\d$/.test(value)) p.birthYear = Number(value);
  }
  return p.sex || p.birthYear ? p : null;
}

/** Turns a SheetJS workbook into result sheets (wide layout) and info sheets. */
export function parseWorkbook(wb: XLSX.WorkBook, fileName: string): ParseResult {
  const data: DataSheet[] = [];
  const info: InfoSheet[] = [];
  let events: HealthEvent[] = [];
  let person: Person = {};

  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws || !ws["!ref"]) continue;
    const range = XLSX.utils.decode_range(ws["!ref"]);
    const who = readPerson(name, ws, range);
    if (who) {
      person = who;
      continue;
    }
    const found = readEvents(name, ws, range);
    if (found) {
      events = found;
      continue;
    }
    const layout = detectLayout(ws, range);
    if (layout) {
      const sheet = readDataSheet(name, ws, range, layout);
      if (sheet.markers.length > 0) data.push(sheet);
    } else {
      const sheet = readInfoSheet(name, ws, range);
      if (sheet.lines.length > 0) info.push(sheet);
    }
  }

  if (data.length === 0) {
    return {
      ok: false,
      code: "noResultSheets",
      message: "No result sheets found in this file.",
      detail:
        "Expected a header row with a marker-name column (e.g. “Marker EN”) followed by date columns such as 2024-03-11, one row per marker.",
    };
  }

  return { ok: true, workbook: { fileName, data, info, events, person } };
}
