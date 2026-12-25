// Ways of writing that once led to a false verdict. Each is either judged
// correctly or not judged at all ("none").
import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import type { ParsedWorkbook, Person, RangeMode } from "../types";
import { comparable } from "./comparable";
import { isoDay } from "./dates";
import { resultOn, setResults } from "./edit";
import { comparePair, courses, history } from "./history";
import { exportWorkbook } from "./exportWorkbook";
import { applyImport, startsTicked } from "./importRows";
import { readLabReport, type TextItem } from "./labReport";
import { matchRows } from "./matchMarker";
import { parseBytes } from "./parseFile";
import { forPerson } from "./person";
import { buildRows, needsLook } from "./rows";

type Cell = string | number | XLSX.CellObject;
function read(rows: Cell[][], book: Partial<XLSX.WorkBook> = {}) {
  const ws = XLSX.utils.aoa_to_sheet(rows.map((r) => r.map((c) => (typeof c === "object" ? null : c))));
  rows.forEach((r, i) => r.forEach((c, j) => typeof c === "object" && (ws[XLSX.utils.encode_cell({ r: i, c: j })] = c)));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Blood");
  Object.assign(wb, book);
  const p = parseBytes("x.xlsx", XLSX.write(wb, { type: "array", bookType: "xlsx" }));
  if (!p.ok) throw new Error(p.code);
  return p;
}
const rowsOf = (wb: ParsedWorkbook, person: Person = {}, mode: RangeMode = "standard") => buildRows(comparable(forPerson({ ...wb, person })), mode);
const file = (name: string, range: string, value: Cell, bio = "") => read([["Marker EN", "Category", "Reference", "Biohacker Range", "2025-01-05"], [name, "c", range, bio, value]]).workbook;
const tone = (range: string, value: Cell, name = "X", person?: Person) => rowsOf(file(name, range, value), person)[0]?.verdict.tone ?? "no result";

describe("ranges", () => {
  it.each([
    ["<1 000 pg/mL", 450, "ok"], ["200–1 100 pg/mL", 1250, "high"], ["150 000–400 000", 250000, "ok"],
    ["(3.9–5.6)", 7, "high"], ["[3.9–5.6]", 7, "high"], ["3.9−5.6", 7, "high"], ["4.0%–5.6%", 5, "ok"], ["3,9 до 5,6", 7, "high"], ["не вище 5", 7, "high"], ["less than 5", 7, "high"], ["> або = 40", 30, "low"],
    ["> 18 years: 0.4–4.0 mIU/L", 2.1, "ok"], ["<1.0 negative", 3.2, "found"], ["<1.0 S/CO negative", 0.3, "ok"], ["<5.2 desirable", 4, "ok"],
    ["<10^5 CFU/mL", 1000, "none"], ["12–233 (follicular); 41–1000 (ovulation)", 500, "none"], ["<200 mg/dL optimal, 200–239 borderline", 150, "none"], ["130–170 men; 120–150 women", 125, "none"],
    ["1.500–4.500", 3000, "none"], ["<1.000", 450, "none"], ["1.005–1.030", 1.04, "high"],
  ])("%s with %s: %s", (range, value, want) => expect(tone(range, value)).toBe(want));

  it("takes the range of the person, however the groups are separated", () => {
    for (const range of ["130–170 g/L (men), 120–150 g/L (women)", "130–170 (ч) / 120–150 (ж)", "130–170 (men) 120–150 (women)", "ч: 130–170; ж: 120–150", "130–170 (men); 120–150 (women); 110–140 (children)"]) {
      expect(tone(range, 125, "Hemoglobin", { sex: "female", birthYear: 1985 })).toBe("ok");
      expect(tone(range, 125, "Hemoglobin", { sex: "male", birthYear: 1985 })).toBe("low");
    }
  });
  it("keeps units with digits in them", () => {
    for (const unit of ["10^9/L", "x10⁹/L", "10*9/л", "×10^9/л", "mL/min/1.73 m²", "мл/хв/1,73 м2", "mg/24 h", "CFU/100 mL"]) expect(tone(`4–10 ${unit}`, 12)).toBe("high");
  });
});

describe("results", () => {
  it.each([
    ["7*", "high"], ["7 ↑", "high"], ["↑7", "high"], ["7,0 (H)", "high"], ["7.0 mmol/L H", "high"], ["7,0 ммоль/л*", "high"], ["1 234", "high"], ["7/8", "none"], ["~7", "none"],
  ])("%s", (value, want) => expect(tone("3.9–5.6 mmol/L", value)).toBe(want));
  it.each([
    ["4.0–5.6 %", "38 mmol/mol", "none"], ["<30 mg/g", "5 mg/mmol", "none"], ["4–10 10^9/L", "6500 /µL", "ok"], ["4–10 10^9/L", "6.5 Г/л", "ok"], ["≥60 mL/min", ">90 mL/min", "ok"],
    ["<500 ng/mL", "1,234 ng/mL", "none"], ["200–2000 pg/mL", "1,234 pg/mL", "ok"], ["0–5", "15-20 в п/з", "high"], ["0–5 /HPF", "відсутні", "ok"],
    ["Negative", "Negative (0.2)", "ok"], ["Negative", "не знайдено", "ok"], ["Normal", "норма", "ok"], ["Yellow", "жовтий", "ok"], ["Light yellow to yellow", "жовта", "ok"], ["від світло-жовтого до жовтого", "солом'яний", "ok"],
    ["Light yellow to yellow", "темно-жовта", "odd"], ["Clear", "каламутна", "odd"], ["Single per HPF", "поодинокі в полі зору", "ok"], ["<0.14 g/L", "not detected", "ok"], ["Negative", "позитивний", "odd"],
  ])("%s with %s: %s", (range, value, want) => expect(tone(range, value)).toBe(want));

  it("shows IgG after common infections quietly, and everything else on the overview", () => {
    const look = (name: string) => needsLook(rowsOf(file(name, "<10 IU/mL (negative)", 85))[0].verdict);
    expect(["CMV IgG", "Краснуха IgG", "H. pylori IgG"].map(look)).toEqual([false, false, false]);
    expect(["Anti-HCV IgG", "Treponema pallidum IgG", "HIV IgG/IgM", "Anti-CCP IgG", "Toxoplasma IgM / IgG"].map(look)).toEqual([true, true, true, true, true]);
  });
  it("reads a comma by the range, not by what was typed elsewhere", () => {
    const two = (range: string, value: Cell, other: Cell) => {
      const { workbook } = read([["Marker EN", "Category", "Reference", "2025-01-05"], ["TSH", "c", "0.4–4.0", other], ["X", "c", range, value]]);
      return rowsOf(workbook)[1].verdict.tone;
    };
    expect(two("1.005–1.030", "1,018", 2.1)).toBe("ok");
    expect(two("<1,000 pg/mL", 450, 2.1)).toBe("ok");
    expect(two("<1,000 pg/mL", 450, "2,4")).toBe("ok");
    expect(two("200–900", "1,100", "2,4")).toBe("high");
    expect(tone("до 1,030", 1.035)).toBe("none");
  });
});

describe("cells of a spreadsheet", () => {
  const head = ["Marker EN", "Reference", "2024-01-05", "2025-01-05"];
  it("leaves out error cells, and names results that turned into dates", () => {
    const p = read([head, ["HDL", "35–60", 50, { t: "e", v: 42 }], ["Glucose", "3.9–6.1", 5, { t: "n", v: 45813, z: "d-mmm" }]]);
    expect(p.workbook.data[0].markers.map((m) => m.measurements.map((x) => x.raw))).toEqual([["50"], ["5"]]);
    expect(p.unread).toHaveLength(1);
    expect(p.unread![0]).toMatch(/^Glucose, 2025-01-05/);
  });
  it("reads percent cells as the range means them", () => {
    expect(tone("0.40–0.50", { t: "n", v: 0.45, z: "0%" })).toBe("ok");
    expect(tone("40–50", { t: "n", v: 0.45, z: "0%" })).toBe("ok");
    expect(tone("40–50 %", { t: "n", v: 45, z: '0"%"' })).toBe("ok");
  });
  it("reads dates in headings, and names columns it can't read", () => {
    for (const h of ["11.03.25", "2025/03/11", "2025.03.11", "11-03-2025", "11.03.2025 р.", "11.03.2025 Synevo", "Synevo, 11.03.2025"]) {
      const { workbook, unread } = read([["Marker EN", "Reference", h], ["ALT", "<41", 90]]);
      expect([h, isoDay(workbook.data[0].markers[0].measurements[0].date), unread]).toEqual([h, "2025-03-11", undefined]);
    }
    expect(read([["Marker EN", "№ 2", "2025-01-05", "Mar 2025"], ["ALT", "x", 30, 90]]).unread).toEqual(["Blood: Mar 2025"]);
  });
  it("knows workbooks that count days from 1904", () => {
    const { workbook } = read([["Marker EN", { t: "n", v: 43538, z: "dd.mm.yyyy" }], ["ALT", 30]], { Workbook: { WBProps: { date1904: true } } });
    expect(isoDay(workbook.data[0].dates[0])).toBe("2023-03-15");
  });
  it("accepts headings in Ukrainian only, and a column of units", () => {
    const { workbook } = read([["Показник", "Од. вим.", "Норма", "2025-01-05"], ["Глюкоза", "ммоль/л", "3,9–5,6", "7"]]);
    expect(workbook.data[0].markers[0]).toMatchObject({ nameEn: "Глюкоза", standard: { unit: "ммоль/л" } });
  });
});

describe("PDF", () => {
  const pdf = (cells: string[]) => readLabReport([cells.map((text, i): TextItem => ({ text, x: i * 150, y: 10, w: 60, h: 10 }))]).rows[0];
  it("never takes the limit for the result", () => {
    expect(pdf(["D-димер", "1 250", "нг/мл", "< 500"])).toMatchObject({ value: "1250", range: "< 500" });
    expect(pdf(["АСТ", "88 (H)", "Од/л", "< 40"])).toMatchObject({ value: "88", range: "< 40" });
    expect(pdf(["Anti-HCV", "сумнівно", "S/CO", "< 1.0"])).toMatchObject({ value: "сумнівно", range: "< 1.0" });
    expect(pdf(["D-димер 1 250 нг/мл 0 - 500"])).toMatchObject({ value: "" });
    expect(pdf(["Феритин", "450", "нг/мл", "30 - 1 000"])).toMatchObject({ value: "450", range: "30 - 1000" });
  });
});

describe("history", () => {
  it("doesn't judge a childhood result by the adult range", () => {
    const { workbook } = read([["Marker EN", "Reference", "2015-01-05", "2025-01-05"], ["ALP", "100–400 (<18 years); 40–130 (18+ years)", 300, 90]]);
    const rows = rowsOf(workbook, { birthYear: 2003 });
    expect(history(rows[0].marker, "standard").map((p) => p.verdict.tone)).toEqual(["none", "ok"]);
    expect(courses(rows).returned).toEqual([]);
  });
  it("shows a missed medical range although the target can't be judged", () => {
    const [r] = rowsOf(file("X", "<3", 4, "1–2 (men); 1–4 (women)"), {}, "biohacker");
    expect(r).toMatchObject({ source: "standard", verdict: { tone: "high", medical: true } });
  });
  it("corrects the second result of one day, and compares the last ones", () => {
    const { workbook } = read([["Marker EN", "Reference", "2024-01-05", "2025-01-05", "2025-01-05"], ["Cortisol", "100–600", 200, 300, 800]]);
    const day = new Date(2025, 0, 5);
    const m = workbook.data[0].markers[0];
    expect([resultOn(m, day), resultOn(m, day, 1)]).toEqual(["300", "800"]);
    const next = setResults(workbook, "Blood", day, [{ marker: 0, text: "500", nth: 1 }]);
    expect(next.data[0].markers[0].measurements.map((x) => x.raw)).toEqual(["200", "300", "500"]);
    expect(comparePair(workbook, rowsOf(workbook), "standard", "2024-01-05", "2025-01-05")[0].b.m.raw).toBe("800");
  });
});

describe("found by the third review", () => {
  it.each([
    // The superscript of 10⁹ is formatting only, and gets lost.
    ["150-400 109/л", 500, "high"], ["4-9 x109/л", 12, "high"], ["150-400 103/µL", 500, "high"], ["150–400 10^9/л", "250 109/л", "ok"], ["150–400 10^9/L", "250 10^9/L", "ok"], ["<104 КУО/мл", 1000, "none"],
    ["3.4-10.8 x10E3/uL", 12, "high"], [">59 mL/min/1.73", 40, "low"], ["4,000-11,000 /µL", "6,500", "ok"], ["4,000-11,000 /µL", "3,500", "low"],
    // The limit of a negative answer.
    ["Negative (<0.9)", 0.3, "ok"], ["Negative (<0.9)", 1.4, "found"], ["Негативний < 0.9", 0.3, "ok"], ["не виявлено (<15 МО/мл)", "<15", "ok"], ["негативний (0-0.9)", 0.3, "ok"], ["Negative (<0.9)", "positive", "found"],
    // The limit of a positive one isn't what is normal.
    [">1.1 positive", 3.5, "none"], ["≥1.1 (positive)", 3.5, "none"], ["Позитивний: >1.1", 3.5, "none"], ["<20 deficient", 15, "none"], [">90 (higher = better)", 95, "ok"],
    // Titres.
    ["до 1:80", "1:40", "none"], ["Титр <1:80", "<1:80", "none"], ["негативний (<1:80)", "1:40", "none"],
    // Not done, or not found?
    ["<3.0 mmol/L", "немає", "none"], ["<3.0 mmol/L", "не визначено", "none"], ["<3.0 mmol/L", "none", "none"], ["<3.0 mmol/L", "не виявлено", "ok"], ["Negative", "ND", "none"],
    ["Negative", "не реактивний", "ok"], ["Negative", "No growth", "ok"], ["Negative", "(-)", "ok"], ["Negative", "2+", "odd"], ["Negative", 0.2, "none"],
    ["поодинокі", "не виявлено", "ok"], ["відсутні або поодинокі", "не виявлено", "ok"], ["Negative/Not detected", "негативний", "ok"], ["відсутні", "0-1 в п/з", "none"], ["відсутні", "8-10 в п/з", "odd"],
    ["<1.030", "1,025", "ok"], ["0.40-0.50", "45%", "none"], ["0-1", { t: "n", v: 0.02, z: "0%" }, "high"],
  ] as [string, Cell, string][])("%s with %s: %s", (range, value, want) => expect(tone(range, value)).toBe(want));

  it("sees whom a range is for without brackets", () => {
    for (const range of ["130–170 г/л чоловіки", "чоловіки 130-170", "M: 130-170"]) {
      expect(tone(range, 125, "Hemoglobin", { sex: "female" })).toBe("none");
      expect(tone(range, 125, "Hemoglobin", { sex: "male" })).toBe("low");
    }
    for (const range of ["чоловіки 130-170, жінки 120-150", "130–170 (M); 120–150 (F)"]) expect(tone(range, 125, "Hemoglobin", { sex: "female" })).toBe("ok");
    expect(tone("до 170 (чоловіки), до 150 (жінки)", 160, "X", { sex: "female" })).toBe("high");
  });
  it("uses the column of units also beside a note", () => {
    const { workbook } = read([["Marker EN", "Units", "Reference", "2025-01-05"], ["Glucose (Fasting)", "mmol/L", "3.9–5.6 (fasting)", "95 mg/dL"], ["Hemoglobin", "g/L", "130–170 (men); 120–150 (women)", "14.5 g/dL"], ["PLT", "109/л", "150-400", 500]]);
    expect(rowsOf(workbook, { sex: "male" }).map((r) => r.verdict.tone)).toEqual(["ok", "ok", "high"]);
  });
  it("reads American dates month first when a heading proves it", () => {
    const days = (...heads: string[]) => read([["Marker EN", ...heads], ["ALT", ...heads.map((_, i) => 20 + i)]]).workbook.data[0].dates.map(isoDay);
    expect(days("1/25/2025", "2/10/2025")).toEqual(["2025-01-25", "2025-02-10"]);
    expect(days("25/01/2025", "10/02/2025")).toEqual(["2025-01-25", "2025-02-10"]);
  });
  it("leaves out dated columns without results, and gives a second table its own dates", () => {
    const { workbook } = read([["Marker EN", "Reference", "2025-01-05", "Коментар 11.03.2025"], ["ALT", "<41", 90, "повторити"], ["Marker EN", "Reference", "2025-02-07"], ["AST", "<41", 30]]);
    expect(workbook.data[0].markers.map((m) => [m.nameEn, m.measurements.map((x) => `${isoDay(x.date)} ${x.raw}`)])).toEqual([["ALT", ["2025-01-05 90"]], ["AST", ["2025-02-07 30"]]]);
  });

  const lines = (...rows: string[][]) => readLabReport([rows.flatMap((cells, y) => cells.map((text, i): TextItem => ({ text, x: i * 200, y: 10 + y * 20, w: Math.min(190, text.length * 5), h: 10 })))]);
  it.each([
    [["Феритин", "> 2000 нг/мл", "< 400"], "> 2000", "< 400"], [["CRP", "< 0.6 мг/л", "0 - 5"], "< 0.6", "0 - 5"], [["ТТГ", "> 100 мМО/л", "0.4 - 4.0"], "> 100", "0.4 - 4.0"],
    [["Лейкоцити", "10-15", "в п/з", "0 - 5"], "10-15", "0 - 5"], [["Leukocytes", "10-15 /HPF", "<5"], "10-15", "<5"], [["Еритроцити", "0-1", "в п/з", "відсутні"], "0-1", "відсутні"],
    [["Нітрити", "негативно", "негативно"], "негативно", "негативно"], [["Anti-HCV", "не реактивний", "негативний"], "не реактивний", "негативний"], [["Bacteria", "Few", "None seen"], "Few", "None seen"],
    [["Тромбоцити", "500", "150 - 400 109/л"], "500", "150 - 400"], [["Тромбоцити", "250 109/л", "150 - 400"], "250", "150 - 400"], [["Білок", "1+", "г/л", "< 0.14"], "1+", "< 0.14"],
    [["WBC", "6,500", "/µL", "4,000 - 11,000"], "6500", "4000 - 11000"], [["WBC", "12.4 High", "x10E3/uL", "3.4 - 10.8"], "12.4", "3.4 - 10.8"], [["Аналіз X", "3 - 5", "негативний"], "", "3 - 5"],
  ])("PDF %j", (cells, value, range) => expect(lines(cells).rows[0]).toMatchObject({ value, range }));

  it("converts what the report means, and lists lines it can't read", () => {
    const wb = read([["Marker EN", "Reference", "2025-01-05"], ["WBC", "4–10 10^9/L", 6]]).workbook;
    const report = lines(["WBC", "6,500", "/µL", "4,000 - 11,000"], ["Щось інше", "12", "незрозуміло"]);
    const rows = matchRows(report.rows, wb).map((match) => ({ match, target: match.target, value: match.value, use: true }));
    expect(applyImport(wb, rows, new Date(2025, 5, 1)).data[0].markers[0].measurements.at(-1)!.raw).toBe("6.5");
    expect(report.skipped).toEqual(["Щось інше  12  незрозуміло"]);
  });
});

describe("found by the fourth review", () => {
  const results = (rows: Cell[][]) => {
    const { workbook, unread } = read(rows);
    return { all: workbook.data[0].markers.map((m) => [m.nameEn, ...m.measurements.map((x) => `${isoDay(x.date)} ${x.raw}`)]), unread };
  };
  it("never drops a dated column in silence", () => {
    for (const h of ["11.03.2025 (зміна дози)", "11.03.2025 change of dose", "11.03.2025, од/л", "Результат, од. 11.03.2025", "11.03.2025 (Units: mg/dL)", "11.03.2025 (note: fasting)", "11.03.2025 different lab", "11.03.2025 Differential", "11.03.2025 Норма-лаб"]) {
      expect(results([["Marker EN", "Reference", "11.03.2024", h], ["ALT", "<41", 30, 90]])).toEqual({ all: [["ALT", "2024-03-11 30", "2025-03-11 90"]], unread: undefined });
    }
    expect(results([["Marker EN", "11.03.2024", "11.03.2025", "Зміна з 11.03.2024", "11.03.2025 change"], ["ALT", 30, 90, 60, 200]])).toEqual({ all: [["ALT", "2024-03-11 30", "2025-03-11 90"]], unread: ["Blood: Зміна з 11.03.2024", "Blood: 11.03.2025 change"] });
    expect(results([["Marker EN", "11.03.2024", "11.03.2025 (note: fasting)"], ["Nitrite", "negative", "positive"]]).unread).toEqual(["Blood: 11.03.2025 (note: fasting)"]);
  });
  it("reads all dates of a file the same way", () => {
    expect(results([["Marker EN", "1/25/2025", "2/10/2025 LabCorp"], ["ALT", 30, 90], ["Marker EN", "3/11/2025"], ["AST", 5]]).all).toEqual([["ALT", "2025-01-25 30", "2025-02-10 90"], ["AST", "2025-03-11 5"]]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Marker EN", "2/10/2025"], ["pH", 6]]), "Urine");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Marker EN", "1/25/2025"], ["ALT", 6]]), "Blood");
    const p = parseBytes("x.xlsx", XLSX.write(wb, { type: "array", bookType: "xlsx" }));
    expect(p.ok && p.workbook.data.map((x) => isoDay(x.dates[0]))).toEqual(["2025-02-10", "2025-01-25"]);
    // A planned day without results proves nothing.
    const next = `01/09/${new Date().getFullYear() + 1}`;
    expect(results([["Marker EN", "05/02/2020", next], ["ALT", 30, ""]]).all).toEqual([["ALT", "2020-02-05 30"]]);
  });
  it("finds every table of a sheet", () => {
    expect(results([["Marker EN", "Reference", "11.03.2024"], ["ALT", "<41", 30], ["", "Marker EN", "Reference", "11.03.2025"], ["", "AST", "<41", 90]]).all).toEqual([["ALT", "2024-03-11 30"], ["AST", "2025-03-11 90"]]);
    expect(results([["Показник", "Норма", "11.03.2024"], ["АЛТ", "<41", 30], ["Гормони", "Норма", "11.03.2025"], ["ТТГ", "0.4-4.0", 9]]).all).toEqual([["АЛТ", "2024-03-11 30"], ["ТТГ", "2025-03-11 9"]]);
    expect(results([["Marker EN", "11.03.2024"], ["ALT", 30], ["Marker EN", "2025-03-11", "May 2025"], ["AST", 90, 80]]).unread).toEqual(["Blood: May 2025"]);
  });
  it("doesn't take a row of dates for a heading", () => {
    for (const row of [["Дата останньої менструації", "", "05.03.2024", "01.03.2025"], ["COVID-19 щеплення", "", "11.03.2021", ""], ["Попередній аналіз", "", "", "20.01.2025"], ["Колір", "Норма", "норма", "20.01.2025 норма"]]) {
      const { all } = results([["Marker EN", "Reference", "2024-03-11", "2025-03-11"], ["ALT", "<41", 20, 25], row, ["AST", "<41", 30, 90]]);
      expect(all.at(-1)).toEqual(["AST", "2024-03-11 30", "2025-03-11 90"]);
    }
  });
  const percent = (v: number): Cell => ({ t: "n", v, z: "0.0%" });
  it.each([
    ["Ретикулоцити", "0,2-1,2", 0.008, "ok"], ["Базофіли", "0-1,2", 0.02, "high"], ["HbA1c %", "<0.06", 0.055, "ok"], ["Basophils %", "0-0.01", 0.005, "ok"], ["Basophils %", "0-0.5", 0.008, "high"], ["Basophils", "0-0.5", 0.008, "none"],
    ["Протромбіновий індекс", "0,8-1,1", 0.95, "ok"], ["Antithrombin", "0.80-1.20", 1, "ok"], ["Factor VIII", "0.5-1.5", 1.1, "ok"], ["SpO2", "0.95-1.00", 0.98, "ok"], ["SpO2", ">0.95", 0.98, "ok"], ["SpO2", ">95", 0.98, "ok"], ["SpO2", "95-100", 0.93, "low"],
  ])("percent cell: %s %s %s is %s", (name, range, v, want) => expect(tone(range, percent(v), name)).toBe(want));
  it.each([
    ["4-10 10^9/л", "6 500 /мкл", "ok"], ["150-400 10^9/л", "250 000 /мкл", "ok"], ["150-400 10^9/л", "250\u00a0000 /мкл", "ok"], ["150-400 10^9/л", "250 109/л", "ok"],
    ["≥1.0 reactive", 3.5, "none"], ["> 1.0 реактивний", 0.1, "none"], ["≥1.0 S/CO reactive", 3.5, "none"], ["≥ 6.5 % diabetes", 7.2, "none"], ["≥6.5 (diabetes)", 7.2, "none"], [">240 high risk", 300, "none"], [">5.0 високий ризик", 6, "none"], [">6.2 high", 5, "none"],
    ["<5.0 low risk", 4, "ok"], ["<5,0 низький ризик", 6, "high"], ["<1.0 non-reactive", 0.3, "ok"], ["<1.0 не реактивний", 0.3, "ok"], [">90 (higher = better)", 95, "ok"], ["<5.7 % no diabetes", 5, "ok"],
    ["<1.0 ng/mL (low = better)", 1.04, "high"], ["0.8-1.2", "95%", "none"], ["0.95-1.00", "98%", "none"], ["80-120", "95%", "ok"], ["0-1", "2%", "high"], ["<1.0 (low cardiovascular risk)", 2, "high"], ["<3.0 mg/L (high sensitivity)", 2, "ok"],
    ["Negative", "не виявлено росту", "ok"], ["Negative", "відсутність", "ok"], ["Negative", "none detected", "ok"], ["Negative", "негат.", "ok"], ["Negative", "н/в", "none"], ["жовтий", "солом'яно-жовтий", "ok"], ["жовтий", "соломʼяно-жовтий", "ok"],
  ] as [string, Cell, string][])("%s with %s: %s", (range, value, want) => expect(tone(range, value)).toBe(want));

  it("writes numbers into a file as they are shown, and leaves what nobody can tell", () => {
    const again = (rows: Cell[][]) => {
      const { workbook } = read([["Marker EN", "Reference", "2025-01-05"], ...rows]);
      const p = parseBytes("x.xlsx", exportWorkbook(workbook));
      if (!p.ok) throw new Error(p.code);
      const say = (wb: ParsedWorkbook) => rowsOf(wb).map((r) => [r.marker.nameEn, r.verdict.tone]);
      expect(say(p.workbook)).toEqual(say(workbook));
      return p.workbook.data[0].markers.map((m) => `${m.standard.raw} | ${m.measurements[0].raw}`);
    };
    expect(again([["TSH", "0,4-4,0", "2,4"], ["B12", "200-1,100", "1,250"], ["Ferritin", "30-400", "1,234"], ["X", "200-900", "1,100"]])[2]).toMatch(/^30-400 \| 1,234/);
    expect(again([["TSH", "0.4-4.0", 2.4], ["SG", "1.005-1.030", "1,018"]])[1]).toBe("1.005-1.030 | 1.018");
    expect(again([["TSH", "0.4-4.0", 2.4], ["B12", "200-1,100", "1,050"]])[1]).toBe("200-1100 | 1050");
    expect(again([["Glucose", "3,9-5,6", 5.1], ["TSH", "0.4-4.0", 2.4], ["Ferritin", "<400", "1,749"], ["Y", "<1,000", 450]])).toHaveLength(4);
  });

  const lines = (...rows: string[][]) => readLabReport([rows.flatMap((cells, y) => cells.map((text, i): TextItem => ({ text, x: i * 400, y: 10 + y * 20, w: Math.min(390, text.length * 5), h: 10 })))]);
  it.each([
    [["Ferritin", "> 2000 ng/mL H", "< 400"], "> 2000", "< 400"], [["Ferritin", "> 2000 H", "ng/mL", "< 400"], "> 2000", "< 400"], [["CRP", "> 5.0 mg/dL High", "< 0.5"], "> 5.0", "< 0.5"], [["D-димер", "> 20 мг/л FEU", "< 0.5"], "> 20", "< 0.5"],
    [["Anti-CCP", "> 200 RU/ml", "< 17"], "> 200", "< 17"], [["HBsAg", "> 250 COI", "< 1.0"], "> 250", "< 1.0"], [["HIV", "> 100 Index", "< 1.0"], "> 100", "< 1.0"], [["eGFR", ">90 mL/min/1.73m2", ">59"], ">90", ">59"],
    [["Anti-HCV", "< 0.1 Index", "< 1.0"], "< 0.1", "< 1.0"], [["Anti-TPO", "менше 5.0", "МО/мл", "< 34"], "< 5.0", "< 34"], [["Феритин", "450 нг/мл", "< 400 нг/мл"], "450", "< 400"], [["Anti-HCV", "щось дивне", "S/CO", "< 1.0"], "", "< 1.0"],
    [["Лейкоцити", "0-5", "в п/з", "10-15"], "", "0-5"], [["Лейкоцити", "2-4", "в п/з", "10-15", "0 - 5"], "", "0 - 5"], [["Еритроцити 8 - 10 в п/з 0 - 2"], "8 - 10", "0 - 2"],
    [["Феритин", "< 5", "5 - 150"], "", "5 - 150"], [["ТТГ", "< 0.01", "0.4 - 4.0"], "< 0.01", "0.4 - 4.0"], [["Anti-HCV", "< 0.1 негативний", "< 1.0"], "< 0.1", "< 1.0"],
  ])("PDF %j", (cells, value, range) => expect(lines(cells).rows[0]).toMatchObject({ name: cells[0].split(/ \d/)[0], value, range }));
  it.each([
    ["Холестерин загальний", "< 5.2 бажаний", "5.2 - 6.2 межовий", "> 6.2 високий"], ["HbA1c", "< 5.7 % норма", "5.7 - 6.4 % предіабет", "≥ 6.5 % діабет"], ["HbA1c", "< 5.7 % normal", "≥ 6.5 % diabetes"], ["Anti-HCV", "< 1.0 негативний", "≥ 1.0 позитивний"],
    ["Вітамін D", "< 20 дефіцит", "20 - 30 недостатність", "30 - 100 норма"], ["LDL", "< 2.6 mmol/L", "2.6 - 3.3 mmol/L", "> 4.9 mmol/L"], ["Вітамін D", "< 20", "20 - 30", "30 - 100"], ["HbA1c", "< 5.7 % normal"],
  ])("PDF: %s %s explains results", (...cells) => {
    const { rows, skipped } = lines(cells);
    expect([rows, skipped]).toEqual([[], [cells.join("  ")]]);
  });
  it("doesn't take explanations for results, and lists what it can't read", () => {
    const wb = read([["Marker EN", "Reference", "2025-01-05"], ["ALT", "<41", 6]]).workbook;
    const { rows } = lines(["Вітамін D", "45 нг/мл", "30 - 100"], ["Дефіцит", "< 20 нг/мл"], ["Феритин", "< 5 нг/мл", "30 - 400"]);
    expect(matchRows(rows, wb).map((m) => [m.row.name, startsTicked(m)])).toEqual([["Вітамін D", true], ["Дефіцит", false], ["Феритин", true]]);
    expect(lines(["Нітрити негативно негативно"], ["WBC 12.4 High 3.4-10.8 x10E3/uL"], ["Результати дійсні разом із бланком"]).skipped).toHaveLength(2);
  });
  it("reads the date of an American report", () => {
    const day = (...x: string[]) => isoDay(readLabReport([x.map((text, i) => ({ text, x: 0, y: 10 + i * 20, w: 100, h: 10 }))], new Date(2025, 11, 1)).date!);
    expect(day("Date Collected: 02/10/2025", "Date Reported: 02/13/2025")).toBe("2025-02-10");
    expect(day("Дата взяття: 02/10/2025", "Дата видачі: 03/10/2025")).toBe("2025-10-02");
  });
});
