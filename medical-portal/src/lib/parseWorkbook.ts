import * as XLSX from "xlsx";
import type { DataSheet, HealthEvent, InfoSheet, Person, Marker, Measurement, ParseResult, ReferenceRange } from "../types";
import { isoDay } from "./dates";
import { localDate, parseDateText } from "./format";
import { alternatives } from "./person";
import { parseValue, restorePower } from "./parseValue";
import { isNumericRange, parseReferenceRange, rangeUnit } from "./parseReferenceRange";

type Role = "nameEn" | "nameUa" | "category" | "standard" | "biohacker" | "unit";

const ROLE_PATTERNS: [Role, RegExp][] = [
  ["nameUa", /^(marker|name|test)\s*\(?(ua|uk|укр)\)?$|^назва|^показник|^(аналіз|дослідження|тест)$/i],
  ["nameEn", /^(marker|name|test|analyte|parameter)(\s*name)?\s*\(?(en)?\)?$/i],
  ["category", /^(category|panel|group|категорія|група)$/i],
  ["biohacker", /biohacker|optimal|target|оптимал/i],
  ["standard", /^(standard|reference|ref\.?|norm|range|норма|референс)/i],
  ["unit", /^(units?|од\.?|одиниц[іяь]|од(\.|иниці)?\s*вим\p{L}*\.?)$/iu],
];

const MAX_HEADER_SCAN = 10;
/** Longer texts in one cell are cut; no result, range or name needs more. */
const MAX_TEXT = 1000;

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
  // An error cell (#N/A) holds the number of the error.
  if (!cell || cell.v == null || cell.t === "e") return "";
  if (cell.v instanceof Date) return cell.v.toISOString().slice(0, 10);
  if (typeof cell.v === "number") return cleanNumber(cell.v);
  // Collapse runs of whitespace, including non-breaking spaces from copy-paste.
  const text = String(cell.v).replace(/\s+/g, " ").trim();
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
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
function resultText(cell: Cell | undefined, range: ReferenceRange, unit: string | undefined, name: string): string {
  if (typeof cell?.v !== "number" || cell.t === "e") return cellText(cell);
  const shown = cell.w?.trim() ?? "";
  if (Number(shown) === cell.v) return shown;
  // A percent cell holds 0.057 and shows 5.7%; which one is meant, the range tells. `0"%"` only draws the sign.
  const isPercent = /%/.test(typeof cell.z === "string" ? cell.z.replace(/"[^"]*"|\\./g, "") : shown);
  const top = "high" in range ? range.high : "low" in range ? range.low : Infinity;
  const low = "low" in range ? range.low : 0;
  // "0–1" is percent, "0–0.05" and "0.40–0.50" are shares.
  const percent = isPercent && (unit === undefined ? top > 1.5 || top === 1 || /%/.test(name) : /%/.test(unit)) && !(unit === undefined && low > 0 && cell.v >= low / 2 && cell.v <= top * 2 && top <= 1.5);
  const n = percent ? cell.v * 100 : cell.v;
  // Results of formulas (1.6666666666666667) don't need more than six digits.
  const digits = Math.abs(n) >= 1e6 || String(n).length < 9 ? 12 : 6;
  return cleanNumber(Number(n.toPrecision(digits)));
}

/** "5.6" typed into Excel can turn into the 5th of June: the result is gone. */
const becameDate = (cell: Cell | undefined) =>
  !!cell && cell.v != null && (cell.t === "d" || cell.v instanceof Date || (typeof cell.v === "number" && cell.t !== "e" && typeof cell.z === "string" && XLSX.SSF.is_date(cell.z)));

/** A header cell is a date if it is an Excel date serial or ISO / dd.mm.yyyy text. */
function headerDate(cell: Cell | undefined, since1904 = false, monthFirst = false): Date | null {
  if (!cell || cell.v == null || cell.t === "e") return null;
  if (typeof cell.v === "number") {
    const fmt = typeof cell.z === "string" ? cell.z : undefined;
    const looksLikeSerial = cell.v > 20000 && cell.v < 80000; // ~1954–2119
    if ((fmt && XLSX.SSF.is_date(fmt)) || (cell.t === "d") || (!fmt && looksLikeSerial)) {
      // Header dates are calendar days. Snap serials a few seconds short of
      // midnight (a known SheetJS write artifact in some time zones) to that day.
      const day = (cell.v % 1 > 1 - 1 / 1440 ? Math.ceil(cell.v) : Math.floor(cell.v)) + (since1904 ? 1462 : 0);
      const p = XLSX.SSF.parse_date_code(day);
      return p ? localDate(p.y, p.m, p.d) : null;
    }
    return null;
  }
  if (cell.v instanceof Date) {
    return localDate(cell.v.getFullYear(), cell.v.getMonth() + 1, cell.v.getDate());
  }
  return parseDateText(monthFirst ? String(cell.v).trim().replace(US_DATE, "$2/$1/$3") : String(cell.v));
}
const US_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/;

/** Whether the headings of a row are written month first: "1/25/2025" can't be anything else, nor can a day that hasn't come yet. */
function isMonthFirst(texts: string[]): boolean {
  const all = texts.map((s) => US_DATE.exec(s.trim())).filter((m) => m !== null);
  if (!all.length || all.some((m) => Number(m[1]) > 12)) return false;
  if (all.some((m) => Number(m[2]) > 12)) return true;
  const future = (s: string) => +(parseDateText(s) ?? 0) > Date.now() + 864e5;
  return all.some((m) => future(m[0])) && !all.some((m) => future(m[0].replace(US_DATE, "$2/$1/$3")));
}
/** Headings that hold a date but no results: "Коментар 11.03.2025", "Зміна з 11.03.2024". */
const NOT_RESULTS = /комент|приміт|comment|note|зміна|різниц|change|diff|delta|Δ|(?<!\p{L})(?:од|units?|норма|реф|ref|range|статус|status|flag|метод|method)(?!\p{L})/iu;

/** "11.03.2025 Synevo", "Synevo, 11.03.2025": a date with a word beside it. */
function dateInside(text: string): Date | null {
  const found = [...text.matchAll(/(?<![\d.,/-])(\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./]\d{4})(?![\d/-]|\.\d)/g)];
  return found.length === 1 && text.length <= 60 ? parseDateText(found[0][1]) : null;
}

interface Layout {
  headerRow: number;
  columns: Partial<Record<Role, number>>;
  dateColumns: { col: number; date: Date }[];
  /** Columns whose heading looks like a date but isn't one that can be read. */
  odd: { col: number; title: string }[];
}

function detectLayout(ws: XLSX.WorkSheet, range: XLSX.Range, since1904: boolean, from = range.s.r, to = Math.min(range.e.r, from + MAX_HEADER_SCAN)): Layout | null {
  for (let r = from; r <= to; r++) {
    const titles: string[] = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = cellAt(ws, r, c);
      if (typeof cell?.v === "string") titles.push(cell.v);
    }
    const monthFirst = isMonthFirst(titles);
    const columns: Partial<Record<Role, number>> = {};
    const dateColumns: Layout["dateColumns"] = [];
    const odd: Layout["odd"] = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = cellAt(ws, r, c);
      const date = headerDate(cell, since1904, monthFirst);
      if (date) {
        dateColumns.push({ col: c, date });
        continue;
      }
      const text = cellText(cell);
      if (!text) continue;
      const role = ROLE_PATTERNS.find(([, re]) => re.test(text))?.[0];
      if (role) columns[role] ??= c;
      else {
        const inside = dateInside(text);
        if (inside && NOT_RESULTS.test(text)) continue;
        if (inside) dateColumns.push({ col: c, date: inside });
        else if (/\d/.test(text)) odd.push({ col: c, title: text });
      }
    }
    // A file with names in Ukrainian only.
    columns.nameEn ??= columns.nameUa;
    if (columns.nameEn !== undefined && dateColumns.length > 0) {
      return { headerRow: r, columns, dateColumns, odd };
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
  unread: string[],
  since1904: boolean,
): DataSheet {
  let { columns, dateColumns } = layout;
  const markers: Marker[] = [];
  const categories: string[] = [];
  const usedDates = new Map<number, Date>();

  const text = (r: number, role: Role) =>
    columns[role] === undefined ? "" : cellText(cellAt(ws, r, columns[role]!));

  for (let r = layout.headerRow + 1; r <= range.e.r; r++) {
    const nameEn = text(r, "nameEn");
    if (!nameEn) continue;
    // Another table below the first one, with its own dates.
    if (ROLE_PATTERNS.some(([role, re]) => role.startsWith("name") && re.test(nameEn))) {
      const next = detectLayout(ws, range, since1904, r, r);
      if (next) {
        ({ columns, dateColumns } = next);
        continue;
      }
    }

    // A cell may list ranges for several groups; the first stands until the
    // portal knows who the results belong to (lib/person.ts).
    const standardCell = columns.standard === undefined ? undefined : cellAt(ws, r, columns.standard);
    const lost = becameDate(standardCell);
    if (lost) unread.push(`${nameEn}: ${standardCell!.w ?? ""}`);
    const column = text(r, "unit");
    const standardText = lost ? [""] : alternatives(text(r, "standard")).map((x) => withUnit(x, column));
    const biohackerText = alternatives(text(r, "biohacker"));
    const standard = parseReferenceRange(standardText[0]);
    const biohacker = parseReferenceRange(biohackerText[0]);
    const source = {
      ...(standardText.length > 1 && { standard: standardText.join("; ") }),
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
      if (becameDate(cell)) {
        unread.push(`${nameEn}, ${isoDay(date)}: ${cell!.w ?? ""}`);
        continue;
      }
      const raw = resultText(cell, standard.kind === "none" ? biohacker : standard, unit, `${nameEn} ${text(r, "nameUa")}`);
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

  for (const { col, title } of layout.odd) {
    for (let r = layout.headerRow + 1; r <= range.e.r; r++) {
      if (!text(r, "nameEn") || parseValue(cellText(cellAt(ws, r, col))).kind !== "number") continue;
      unread.push(`${name}: ${title}`);
      break;
    }
  }

  const dates = [...usedDates.values()].sort((a, b) => a.getTime() - b.getTime());
  return { name, markers, categories, dates };
}

/** A range without a unit in a file that has a column for units. */
function withUnit(range: string, unit: string): string {
  if (!unit) return range;
  const r = parseReferenceRange(range);
  if (!isNumericRange(r) || rangeUnit(r)) return range;
  const clean = restorePower(unit, true);
  // "3.9–5.6 (fasting)", "<5.2 desirable": the unit goes before the words, wherever the range is still read the same.
  const same = (text: string) => {
    const x = parseReferenceRange(text);
    return x.kind === r.kind && rangeUnit(x) === clean && x.note === r.note && ("low" in x ? x.low : 0) === ("low" in r ? r.low : 0) && ("high" in x ? x.high : 0) === ("high" in r ? r.high : 0);
  };
  return [range.replace(/\s*((?:\([^()]*\)\s*)+)$/, ` ${clean} $1`), `${range} ${clean}`, range.replace(/^(.*\d)(?=\s)/, `$1 ${clean}`)].find(same) ?? range;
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
  const unread: string[] = [];
  // Old Excel for Mac counts days from 1904. Numbers does too, but SheetJS has converted those.
  const since1904 = !/\.numbers$/i.test(fileName) && !!wb.Workbook?.WBProps?.date1904;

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
    const layout = detectLayout(ws, range, since1904);
    if (layout) {
      const sheet = readDataSheet(name, ws, range, layout, unread, since1904);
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

  return { ok: true, workbook: { fileName, data, info, events, person }, ...(unread.length > 0 && { unread }) };
}
