import type { Marker, ParsedWorkbook } from "../types";
import { commaOf, comparableMarker, doubtful } from "./comparable";
import { dayBeforeMonth, isMonthFirst, parseDateText } from "./format";
import { isNumericRange, parseReferenceRange } from "./parseReferenceRange";
import { parseValue, restorePower } from "./parseValue";
import { parseUnit } from "./unitMath";

// Turns the positioned text of a lab PDF into result rows. Laboratories lay
// their reports out differently, so nothing here depends on a particular one:
// a row is a name followed by a value, and a unit and/or range in any order.
// Everything found is shown to the user for confirmation before it is added.

/** A piece of text and where it sits on the page (y grows downwards). */
export interface TextItem {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Section = "blood" | "urine" | "stool" | null;

export interface ReportRow {
  name: string;
  value: string;
  unit: string;
  range: string;
  /** From the nearest heading above, e.g. "Загальний аналіз сечі". */
  section: Section;
}

export interface LabReport {
  rows: ReportRow[];
  /** Lines that look like results but couldn't be read. */
  skipped: string[];
  /** Best guess at the day the sample was taken. */
  date: Date | null;
}

interface Line {
  cells: { text: string; x: number }[];
  y: number;
  h: number;
}

/** Groups items into lines, and a line's items into cells split by wide gaps. */
export function toLines(items: TextItem[]): Line[] {
  const sorted = items.filter((i) => i.text.trim()).sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: TextItem[][] = [];
  for (const it of sorted) {
    const row = rows.at(-1);
    if (row && Math.abs(row[0].y - it.y) <= Math.max(row[0].h, it.h) * 0.45) row.push(it);
    else rows.push([it]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const cells: { text: string; x: number; end: number }[] = [];
    for (const it of row) {
      const last = cells.at(-1);
      const gap = last ? it.x - last.end : 0;
      if (last && gap < it.h * 0.9) {
        last.text += (gap > it.h * 0.12 && !/\s$/.test(last.text) ? " " : "") + it.text;
        last.end = Math.max(last.end, it.x + it.w);
      } else cells.push({ text: it.text, x: it.x, end: it.x + it.w });
    }
    return {
      cells: cells.map((c) => ({ text: c.text.replace(/\s+/g, " ").trim(), x: c.x })).filter((c) => c.text),
      y: row[0].y,
      h: Math.max(...row.map((i) => i.h)),
    };
  });
}

const NUM = String.raw`\d+(?:[.,]\d+)?`;
const FLAG = String.raw`(?:\s*(?:\*+|[↑↓▲▼]+|\((?:[HLНВ]{1,2}|\*+|[↑↓]+)\)|[HLНВ]{1,2}(?!\p{L})|(?:[Hh]igh|HIGH|[Ll]ow|LOW|[Вв]ище|[Нн]ижче)(?!\p{L})))?`;
const FIELD = String.raw`(?:в|у|\/|per)?\s*(?:п\s?[./]\s?з\.?|полі\s+зору|hpf|lpf)`;
const UNIT_START = String.raw`(?:%|${FIELD}(?!\p{L})|×|[µμ]|[munpf]?(?:mol|g|IU|U)\/|mm\/|fL|pg|x?\s*10[\^*⁰-⁹¹²³]|x?\s*10e\d|[мнпф]?к?(?:моль|г|МО|Од|ОД)\/|мм\/|фл|пг|S\/CO)`;
const RANGE = String.raw`(?:[<>≤≥]=?\s*${NUM}|${NUM}\s*[-–—]\s*${NUM}|(?:до|від|up to|менше|більше|не більше|не менше)\s+${NUM}(?:\s+до\s+${NUM})?)`;
const WORDS = String.raw`(?:не виявлен\p{L}*|не знайден\p{L}*|виявлен\p{L}*|відсутн\p{L}+|не ?реактивн\p{L}+|реактивн\p{L}+|(?:слабо\s?)?негативн\p{L}+|(?:слабо\s?)?позитивн\p{L}+|сумнівн\p{L}+|(?:незначна|невелика|помірна|значна|велика) кількість|немає|сліди|[1-4]\s?\+|\+{1,4}|прозор[аий]+|каламутн[аий]+|світло-жовт[аий]+|солом['’]?яно-жовт[аий]+|жовт[аий]+|поодинок[ійе]+|non-?reactive|not reactive|reactive|none(?: seen)?|not seen|no growth|few|moderate|many|not detected|detected|negative|positive|trace|clear|cloudy|(?:light |pale )?yellow|normal|норма)`;

const VALUE_RE = new RegExp(String.raw`^(${NUM})${FLAG}$`, "u");
const VALUE_UNIT_RE = new RegExp(String.raw`^(${NUM})${FLAG}\s*(${UNIT_START}.*)$`, "iu");
/** "> 2000 ng/mL H", "> 250 COI", "менше 5.0": a result off the scale, or a range; whatever stands after the number. */
const LIMIT_TEXT_RE = new RegExp(String.raw`^([<>≤≥]=?|[Мм]енше|[Бб]ільше)\s*(${NUM})(?![\d.,:])${FLAG}\s*(\D.*|)$`, "u");
const HAS_RANGE = new RegExp(String.raw`(?<![\p{L}\d/^.,])${RANGE}`, "iu");
const FLAG_AFTER = /\s*(?:(?<=\s)(?:HH?|LL?|НН?|ВВ?|[Hh]igh|HIGH|[Ll]ow|LOW|[Вв]ище|[Нн]ижче)|\*+|[↑↓▲▼]+|\((?:[HLНВ]{1,2}|\*+|[↑↓]+)\))$/u;
/** "10-15", "0-1 в п/з": a count, or a range. */
const COUNT_RE = new RegExp(String.raw`^(\d+\s*[-–—]\s*\d+)\s*(${FIELD})?$`, "iu");
const FIELD_RE = new RegExp(String.raw`^${FIELD}$`, "iu");
const LIMIT_RE = new RegExp(String.raw`^[<>≤≥]=?\s*${NUM}$`);
const RANGE_RE = new RegExp(String.raw`^\(?\s*(${RANGE})\s*\)?\s*(.*)$`, "i");
const WORD_RE = new RegExp(String.raw`^${WORDS}$`, "iu");
// One run of text without column gaps: "Глюкоза 5,4 ммоль/л 3,9 - 5,6".
const ONE_CELL_RE = new RegExp(
  String.raw`^(.*?\p{L}.*?)\s+([<>]?\s*${NUM})${FLAG}\s+(${UNIT_START}\S*)\s+\(?(${RANGE})\)?.*$`,
  "iu",
);

/** The same for counts and words: "Еритроцити 8 - 10 в п/з 0 - 2", "Нітрити негативно негативно". */
const ONE_COUNT_RE = new RegExp(String.raw`^(.*?\p{L}.*?)\s+(\d+\s*[-–—]\s*\d+)\s*(${FIELD})\s+\(?(${RANGE})\)?$`, "iu");
const ONE_WORDS_RE = new RegExp(String.raw`^(.*?\p{L}.*?)\s+(${WORDS})\s+(${WORDS})$`, "iu");
const NUMBER_AND_RANGE = new RegExp(String.raw`\p{L}.*\s(?:${NUM}|${RANGE})(?!\p{L}).*\s\(?${RANGE}`, "iu");

const NOT_A_MARKER =
  /дата|date|час\b|time|тел\.|phone|адрес|address|вік\b|\bage\b|народж|birth|стор\.|page|пацієнт|patient|лікар|doctor|замовл|order|код\b|штрих|barcode|№|result|результат|показник|дослідження/i;

const SECTIONS: [Exclude<Section, null>, RegExp][] = [
  ["urine", /сеч[аіу](?!\p{L})|\burin/iu],
  ["stool", /(?<!\p{L})кал[уі]?(?!\p{L})|копрограм|\bstool|\bfa?ecal/iu],
  ["blood", /кров|\bblood|біохім|гормон|biochem|hormone/iu],
];

export function sectionOf(text: string): Section {
  return SECTIONS.find(([, re]) => re.test(text))?.[0] ?? null;
}

const looksLikeUnit = (text: string) => {
  const u = parseUnit(text);
  return !!u && !u.dim.startsWith("=") ? true : new RegExp(`^${UNIT_START}`, "iu").test(text);
};

/** "< 5.2 бажаний", "≥ 6.5 % діабет": what a number would mean. */
const JUDGED = /(?<!\p{L})(?:норм|normal|бажан|desirab|optimal|оптимал|acceptab|прийнятн|рекоменд|recommend|дефіцит|deficien|insufficien|недостатн|межов|borderline|(?:пред|переддіа|перед)?діабет|(?:pre-?)?diabet|risk|ризик)/iu;
const ANSWER = /(?<!\p{L})(?:негатив|позитив|negativ|positiv|(?:non-?|не ?)?reactiv|(?:не ?)?реактивн)/iu;
/**
 * Whether a row explains results instead of holding one: "< 5.2 бажаний | 5.2 - 6.2 межовий | > 6.2 високий".
 * "unsure": "< 5 | 5 - 40" may be either.
 */
function explains(cells: string[]): boolean | "unsure" {
  const list = cells.flatMap((c) => {
    const m = RANGE_RE.exec(c);
    if (!m) return [];
    const r = parseReferenceRange(m[1]);
    return [{ words: c.slice(c.indexOf(m[1]) + m[1].length), low: "low" in r ? r.low : NaN, high: "high" in r ? r.high : NaN }];
  });
  if (!list.length || cells.some((c) => VALUE_RE.test(c) || (VALUE_UNIT_RE.test(c) && !RANGE_RE.test(c)))) return false;
  if (JUDGED.test(list[0].words)) return true;
  const each = (test: (a: (typeof list)[0], b: (typeof list)[0]) => boolean) => list.length > 1 && list.slice(1).every((b, i) => test(list[i], b));
  const rising = each((a, b) => b.low >= a.high);
  if (list.length > 2) return rising || each((a, b) => a.low >= b.high);
  if (rising && list.some((x) => JUDGED.test(x.words) || ANSWER.test(x.words))) return true;
  return rising && list[1].low === list[0].high ? "unsure" : false;
}

/** "1 250" → "1250" */
const joined = (text: string) => restorePower(restorePower(text, true)).replace(/(?<![\d.,\p{L}])([1-9]\d{0,2})((?: \d{3})+)(?![\d.,]*\d)/gu, (_, a: string, b: string) => a + b.replace(/ /g, ""));

function readRow(given: string[]): Omit<ReportRow, "section"> | null {
  let cells = [given[0], ...given.slice(1).map(joined)];
  /** Something in the row may be the result but wasn't understood: then a lone "< 500" is the range, not the result. */
  let missed = false;
  if (cells.length === 1) {
    const m = ONE_COUNT_RE.exec(cells[0]) ?? ONE_CELL_RE.exec(cells[0]);
    // "Еритроцити 8 - 10 …" isn't "Еритроцити 8 -" with 10.
    if (!m || /\d\s*[-–—]$/.test(m[1])) return null;
    cells = [m[1], m[2], m[3], m[4]];
    // "D-димер 1 250 нг/мл": 250 or 1250? "Вітамін B 12 450": 450 or 12450?
    if (/\s\d{1,3}$/.test(m[1]) && /^\d{3}(?!\d)/.test(m[2])) {
      cells = [m[1].replace(/\s\d{1,3}$/, ""), m[3], m[4]];
      missed = true;
    }
  }
  const name = cells[0].replace(/^\d{1,3}[.)]\s+/, "").replace(/[:*\s]+$/, "");
  if ((name.match(/\p{L}/gu) ?? []).length < 2 || name.length > 90 || NOT_A_MARKER.test(name)) return null;

  const explained = explains(cells.slice(1));
  if (explained === true) return null;

  let value = "";
  let unit = "";
  let range = "";
  let limit = "";
  /** Something that wasn't understood stood before the limit. */
  let missedBefore = false;
  /** Words after the limit that aren't a known unit. */
  let strange = false;
  /** The first "10-15" of the row, which may be a count of cells. */
  let count = "";
  let field = false;
  for (const c of cells.slice(1)) {
    let m: RegExpExecArray | null;
    if ((m = VALUE_RE.exec(c))) value ||= m[1];
    else if ((m = VALUE_UNIT_RE.exec(c)) && !value) {
      value = m[1];
      // "5.4 mmol/L 3.9 - 5.6" in one cell: the tail may hold the range too.
      const tail = new RegExp(String.raw`^(\S+(?:\s*\/\s*\S+)?)\s+\(?(${RANGE})\)?`, "i").exec(m[2]);
      unit ||= (tail ? tail[1] : m[2]).trim();
      if (tail) range ||= tail[2];
    } else if (!limit && !value && !range && (m = LIMIT_TEXT_RE.exec(c)) && !HAS_RANGE.test(m[3])) {
      limit = `${/^м/i.test(m[1]) ? "< " : /^б/i.test(m[1]) ? "> " : ""}${/^\p{L}/u.test(m[1]) ? m[2] : c.slice(0, c.indexOf(m[2]) + m[2].length)}`;
      missedBefore = missed;
      const rest = m[3].replace(FLAG_AFTER, "").trim();
      if (rest && looksLikeUnit(rest)) unit ||= rest;
      else if (rest) {
        // "> 250 COI": a unit nobody lists, or words about a range.
        unit ||= rest.length <= 20 ? rest : "";
        strange = true;
      }
    } else if (LIMIT_RE.test(c)) {
      // "<5.0" is a result or a range; decided below by what else is in the row.
      if (!limit) limit = c;
      else range ||= c;
    } else if (FIELD_RE.test(c)) {
      field = true;
      unit ||= c;
    } else if (!value && !range && !limit && (m = COUNT_RE.exec(c))) {
      range = count = m[1];
      if (m[2]) {
        field = true;
        unit ||= m[2];
      }
    } else if (WORD_RE.test(c)) {
      if (!value && count && range === count) {
        // "0-1 | в п/з | відсутні": the count was the result, the word is what is expected.
        if (field) [value, range] = [count, c];
        else missed = true;
      } else if (!value && missed) range ||= c;
      else if (!value) value = c;
      else range ||= c;
    } else if ((m = RANGE_RE.exec(c)) && !value && count && range === count) {
      // What is normal starts at nothing: "0-5 | в п/з | 10-15" may be the range before the result.
      if (/^\(?\s*\d/.test(c) && !/^\(?\s*0/.test(c)) missed = true;
      else if (!missed) [value, range] = [count, m[1]];
      else range = m[1];
    } else if (m) {
      range ||= m[1];
      if (!unit && m[2] && looksLikeUnit(m[2])) unit = m[2];
    } else if (!unit && looksLikeUnit(c)) unit = c;
    else if (!value) missed = true;
  }
  if (limit) {
    if (!value && count && range === count) {
      if (field) [value, range] = [count, limit];
      else missed = true;
    } else if (value) range ||= limit;
    // Of two limits the first is the result.
    else if (!missedBefore && (range || !(missed || strange))) value = limit;
    else range ||= limit;
  }
  if (explained && value === limit) [value, missed] = ["", true];
  // Shown without a value, for the person to fill in from the paper.
  if (!value && missed && range) return { name, value: "", unit, range: range.replace(/\s+/g, " ") };
  // A lone number after some text isn't enough: page totals, ages, codes…
  if (!value || (!unit && !range)) return null;
  if (parseValue(value).kind === "empty") return null;
  return { name, value: value.replace(/\s+/g, " "), unit, range: range.replace(/\s+/g, " ") };
}

const DATE_RE = /(?<!\d)(\d{1,2}[./]\d{1,2}[./]\d{4}|\d{4}-\d{2}-\d{2})(?!\d)/g;
const TAKEN = /взят|забор|забір|відбор|відбір|матеріал|collect|sampl|drawn/i;
const NOT_TEST_DATE = /народж|birth|д\.\s?н\.|dob|дійсн|valid/i;

function findDate(lines: Line[], today: Date): Date | null {
  let best: { date: Date; score: number } | null = null;
  const monthFirst = isMonthFirst(lines.flatMap((l) => l.cells.flatMap((c) => c.text.match(DATE_RE) ?? [])));
  lines.forEach((l, i) => {
    const text = l.cells.map((c) => c.text).join("  ");
    let from = 0;
    for (const m of text.matchAll(DATE_RE)) {
      const date = parseDateText(monthFirst ? dayBeforeMonth(m[1]) : m[1]);
      // The label is before the date on its line, or alone on the line above.
      let label = text.slice(from, m.index);
      if (!/\p{L}/u.test(label) && i > 0) label = lines[i - 1].cells.map((c) => c.text).join(" ");
      from = m.index + m[0].length;
      if (!date || date > today || date.getFullYear() < 1990 || NOT_TEST_DATE.test(label)) continue;
      const score = TAKEN.test(label) ? 2 : 1;
      if (!best || score > best.score) best = { date, score };
    }
  });
  return (best as { date: Date } | null)?.date ?? null;
}

/** A name and, beside it, a number or a word that results are written in. */
function looksLikeResult(cells: string[]): boolean {
  const name = cells[0];
  if (cells.length === 1) return name.length <= 80 && (NUMBER_AND_RANGE.test(name) || ONE_WORDS_RE.test(name)) && !DATE_TEXT.test(name) && !NOT_A_MARKER.test(name);
  if (cells.length < 2 || cells.length > 7 || (name.match(/\p{L}/gu) ?? []).length < 2 || name.length > 90 || NOT_A_MARKER.test(name)) return false;
  const rest = cells.slice(1);
  return rest.some((c) => WORD_RE.test(c) || /^[<>≤≥]?=?\s*\d/.test(c)) && !rest.some((c) => DATE_TEXT.test(c) || NOT_A_MARKER.test(c));
}
const DATE_TEXT = /\d{1,2}[./]\d{1,2}[./]\d{2,4}|\d{4}-\d\d-\d\d|\d{1,2}:\d\d/;

/** "6,500" with "4,000 - 11,000" as 6500 and "4000 - 11000", where the report leaves no doubt. */
function plainRows(rows: ReportRow[]): ReportRow[] {
  const markers = rows.map((r): Marker => ({
    nameEn: r.name, nameUa: "", category: "", standard: parseReferenceRange(rangeWithUnit(r.range, r.unit)), biohacker: { kind: "none", raw: "" },
    measurements: r.value ? [{ date: new Date(0), raw: r.value, value: parseValue(r.value) }] : [],
  }));
  const comma = commaOf({ fileName: "", data: [{ name: "", markers, categories: [], dates: [] }], info: [], events: [], person: {} } satisfies ParsedWorkbook);
  return rows.map((row, i) => {
    if (!doubtful(row.value) && !/\d,\d{3}(?!\d)/.test(row.range)) return row;
    const m = comparableMarker(markers[i], comma);
    const read = m.measurements[0];
    const std = m.standard;
    const top = "high" in std ? std.high : "low" in std ? std.low : 0;
    return {
      ...row,
      value: doubtful(row.value) && read && "numeric" in read.value ? read.raw : row.value,
      range: top >= 1000 ? row.range.replace(/(\d),(?=\d{3}(?!\d))/g, "$1") : row.range,
    };
  });
}

/** Reads all pages of a report. */
export function readLabReport(pages: TextItem[][], today = new Date()): LabReport {
  const rows: ReportRow[] = [];
  const skipped: string[] = [];
  const all: Line[] = [];
  let section: Section = null;
  for (const page of pages) {
    const lines = toLines(page);
    all.push(...lines);
    lines.forEach((line, i) => {
      const cells = line.cells.map((c) => c.text);
      const row = readRow(cells);
      if (row) {
        rows.push({ ...row, section });
        return;
      }
      if (looksLikeResult(cells)) skipped.push(cells.join("  "));
      if (cells.length !== 1) return;
      // The rest of a name that wrapped onto its own line.
      const prev = lines[i - 1];
      const last = rows.at(-1);
      if (
        prev && last && /^[\p{Ll}(]/u.test(cells[0]) && cells[0].length < 60 &&
        Math.abs(prev.cells[0].x - line.cells[0].x) < 3 &&
        line.y - prev.y < line.h * 1.7 &&
        prev.cells[0].text.includes(last.name)
      ) {
        last.name = `${last.name} ${cells[0]}`;
        return;
      }
      if (cells[0].length < 80) section = sectionOf(cells[0]) ?? section;
    });
  }
  return { rows: plainRows(rows), skipped, date: findDate(all, today) };
}

/** Range text for a new marker: "3,9 - 5,6" + "ммоль/л". */
export function rangeWithUnit(range: string, unit: string): string {
  if (!range) return "";
  const r = parseReferenceRange(range);
  return isNumericRange(r) && unit && !("unit" in r && r.unit) ? `${range} ${unit}` : range;
}
