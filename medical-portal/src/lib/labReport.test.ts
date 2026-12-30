import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MARKER_CATALOG } from "../data/markerCatalog";
import type { ParsedWorkbook } from "../types";
import { emptyWorkbook } from "./edit";
import { readLabReport, type ReportRow, type TextItem } from "./labReport";
import { foldName } from "./foldName";
import { matchRows, rangeDiffers } from "./matchMarker";
import { parseBytes } from "./parseFile";

/** Lays rows out like a PDF page: one entry per line, cells at fixed columns. */
const page = (lines: string[][], cols = [40, 300, 380, 460]): TextItem[] =>
  lines.flatMap((cells, r) => cells.map((text, c) => ({ text, x: cols[c], y: 50 + r * 14, w: text.length * 5, h: 10 })));
const read = (...lines: string[][]) => readLabReport([page(lines)], new Date(2026, 11, 1));
const row = (name: string, value: string, unit = "", range = "", section: ReportRow["section"] = null): ReportRow => ({ name, value, unit, range, section });

function sample(): ParsedWorkbook {
  const b = readFileSync(fileURLToPath(new URL("../../fixtures/sample_lab_results.xlsx", import.meta.url)));
  const r = parseBytes("s.xlsx", b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  if (!r.ok) throw new Error();
  return r.workbook;
}

describe("readLabReport", () => {
  it("reads name, value, unit and range in any column order", () => {
    expect(read(["Глюкоза", "5,4", "ммоль/л", "3,9 - 5,6"]).rows[0]).toEqual(row("Глюкоза", "5,4", "ммоль/л", "3,9 - 5,6"));
    expect(read(["Глюкоза", "3,9 - 5,6", "ммоль/л", "5,4"]).rows[0]).toEqual(row("Глюкоза", "5,4", "ммоль/л", "3,9 - 5,6"));
    expect(read(["Ferritin", "312 ng/mL", "(30 - 400)"]).rows[0]).toEqual(row("Ferritin", "312", "ng/mL", "30 - 400"));
    expect(read(["АЛТ", "48 ↑", "Од/л", "< 41"]).rows[0]).toEqual(row("АЛТ", "48", "Од/л", "< 41"));
    expect(read(["АТ-ТПО", "< 9,0", "МО/мл", "< 34"]).rows[0]).toEqual(row("АТ-ТПО", "< 9,0", "МО/мл", "< 34"));
  });

  it("reads a line without column gaps, and a wrapped name", () => {
    expect(read(["Глюкоза 5,4 ммоль/л 3,9 - 5,6"]).rows[0]).toEqual(row("Глюкоза", "5,4", "ммоль/л", "3,9 - 5,6"));
    expect(read(["Середня концентрація гемоглобіну", "336", "г/л", "320 - 360"], ["в еритроциті"]).rows[0].name).toBe("Середня концентрація гемоглобіну в еритроциті");
  });

  it("ignores headers, personal data and page furniture", () => {
    expect(
      read(["Пацієнт", "Тестовий Т. Т."], ["Вік", "47 р."], ["Замовлення №", "123456"], ["Показник", "Результат", "Од.", "Норма"], ["Стор. 1", "2"], ["тел. 0 800 123 456"]).rows,
    ).toEqual([]);
  });

  it("follows section headings", () => {
    const r = read(["Загальний аналіз сечі"], ["Глюкоза", "не виявлено", "ммоль/л", "не виявлено"], ["Біохімічний аналіз крові"], ["Глюкоза", "5,4", "ммоль/л", "3,9 - 5,6"]);
    expect(r.rows.map((x) => x.section)).toEqual(["urine", "blood"]);
  });

  it("prefers the day the sample was taken, never the birth date", () => {
    const d = read(["Дата народження: 12.04.1978", "Дата друку: 20.05.2025"], ["Дата взяття матеріалу: 19.05.2025 08:15"]).date!;
    expect([d.getFullYear(), d.getMonth() + 1, d.getDate()]).toEqual([2025, 5, 19]);
    expect(read(["Дата народження: 12.04.1978"]).date).toBeNull();
  });
});

describe("matchRows", () => {
  const wb = sample();
  const match = (r: ReportRow, w = wb) => {
    const m = matchRows([r], w)[0];
    return { ...m, name: m.target && w.data.find((s) => s.name === m.target!.sheet)!.markers[m.target.marker].nameEn };
  };

  it("matches Ukrainian, English, abbreviations and Cyrillic lookalikes", () => {
    expect(match(row("Холестерин загальний", "5,1", "ммоль/л")).name).toBe("Total Cholesterol");
    expect(match(row("Аланінамінотрансфераза (АЛТ)", "30", "Од/л")).name).toBe("ALT");
    expect(match(row("Т4 вільний", "15", "пмоль/л")).name).toBe("Free T4 (FT4)");
    expect(match(row("Вітамін В12", "400", "пг/мл")).name).toBe("Vitamin B12");
    expect(match(row("С-реактивний білок високочутливий", "0,4", "мг/л")).name).toBe("hs-CRP");
  });

  it("tells shares from counts by unit, and asks when the unit doesn't say", () => {
    expect(match(row("Нейтрофіли", "55", "%")).name).toBe("Neutrophils %");
    expect(match(row("Нейтрофіли", "3,1", "10^9/л")).name).toBe("Neutrophils #");
    expect(match(row("Нейтрофіли", "3,1")).target).toBeNull();
  });

  it("doesn't mistake related tests for each other", () => {
    expect(match(row("С-реактивний білок", "3", "мг/л")).target).toBeNull(); // plain CRP isn't hs-CRP
    expect(match(row("Білірубін прямий", "3", "мкмоль/л")).target).toBeNull();
    expect(match(row("Феритин індекс", "3", "нг/мл")).target).toBeNull();
    expect(match(row("Глюкоза", "не виявлено", "", "", "urine")).name).toBe("Urine Glucose");
    expect(match(row("Лейкоцити", "2", "/HPF", "", "urine")).target).toBeNull(); // two urine leukocyte markers
  });

  it("converts units only when the factor is known, and flags it", () => {
    expect(match(row("Гемоглобін", "15,4", "г/дл"))).toMatchObject({ name: "Hemoglobin", value: "154", issue: "converted" });
    expect(match(row("LDL", "100", "mg/dL"))).toMatchObject({ value: "2.586", issue: "converted" });
    expect(match(row("Анти-ТПО", "5", "Од/л")).issue).not.toBe("converted");
    expect(match(row("Феритин", "150", "пмоль/л"))).toMatchObject({ value: "150", issue: "unitMismatch" });
    expect(match(row("Феритин", "150", "мкг/л"))).toMatchObject({ value: "150", issue: null });
  });

  it("suggests catalog names for a new file", () => {
    const m = match(row("ТТГ", "1,8", "мМО/л", "0,4 - 4,0"), emptyWorkbook());
    expect(m).toMatchObject({ target: null, sheet: "Blood" });
    expect(m.catalog?.en).toBe("TSH");
  });

  it("notices when the report's range differs from the file's", () => {
    const tc = wb.data[0].markers[0]; // <5.0 mmol/L
    expect(rangeDiffers(row("x", "5", "ммоль/л", "< 5,2"), tc)).toBe(true);
    expect(rangeDiffers(row("x", "5", "ммоль/л", "< 5,0"), tc)).toBe(false);
    expect(rangeDiffers(row("x", "5", "mg/dL", "< 193"), tc)).toBe(false);
  });

  it("every catalog alias leads to exactly one marker (share/count pairs aside)", () => {
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const c of MARKER_CATALOG) {
      for (const a of new Set([c.en, c.uk, ...c.aliases].map(foldName))) {
        const key = `${a}|${c.form ?? ""}`;
        if (seen.has(key) && seen.get(key) !== c.en) clashes.push(`${a}: ${seen.get(key)} / ${c.en}`);
        seen.set(key, c.en);
      }
    }
    expect(clashes).toEqual([]);
  });
});
