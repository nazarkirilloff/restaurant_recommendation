import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { combine, clashes } from "../cabinet/vaultDoc";
import type { ParsedWorkbook, RangeMode } from "../types";
import { comparable, typed } from "./comparable";
import { addMarker, emptyWorkbook, setResults, toMarker } from "./edit";
import { history, room } from "./history";
import { parseWorkbook } from "./parseWorkbook";
import { parseReferenceRange } from "./parseReferenceRange";
import { forPerson } from "./person";
import { BAR, buildRows, needsLook, place } from "./rows";
import { showRange, showValue } from "./show";
import { convertWorkbook } from "./units";
import { STRINGS } from "../i18n/strings";

const D = [new Date(2024, 0, 5), new Date(2025, 0, 5), new Date(2026, 0, 5)];
type Line = [name: string, standard: string, biohacker: string, ...values: string[]];
function book(...list: Line[]): ParsedWorkbook {
  let wb = emptyWorkbook();
  list.forEach(([nameEn, standard, biohacker, ...values], i) => {
    wb = addMarker(wb, "Blood", { nameEn, nameUa: "", category: "", standard, biohacker });
    values.forEach((text, d) => text && (wb = setResults(wb, "Blood", D[d], [{ marker: i, text }])));
  });
  return wb;
}
const rows = (wb: ParsedWorkbook, mode: RangeMode = "standard") => buildRows(comparable(forPerson(wb)), mode);
const tone = (l: Line, mode?: RangeMode) => rows(book(l), mode)[0].verdict.tone;

describe("something found is never called in range", () => {
  it.each([
    ["HBsAg", "<1.0 S/CO (negative)", "3.2"], ["Anti-HCV", "<0.9 (negative)", "Positive"], ["Anti-HCV", "<0.9 (negative)", "позитивний"],
    ["Anti-HCV", "<0.9 (негативний)", "виявлено"], ["HIV Ag/Ab", "<1 (not detected)", "reactive"],
  ])("%s %s: %s", (name, range, value) => {
    const [r] = rows(book([name, range, "", value]));
    expect(r.verdict.tone).toBe("found");
    expect(needsLook(r.verdict)).toBe(true);
  });
  it("keeps the trace of an old infection quiet, but not in range", () => {
    const [r] = rows(book(["CMV IgG", "<6 IU/mL (negative)", "", "120"]));
    expect(r.verdict).toMatchObject({ tone: "found", quiet: true });
    expect(needsLook(r.verdict)).toBe(false);
  });
  it.each(["negative", "Негативна", "негативне", "негативні", "відсутнє", "не виявлена", "норма", "0.2"])("%s is in range", (value) => {
    expect(tone(["HBsAg", "<1.0 (negative)", "", value])).toBe("ok");
  });
  it("a word nobody knows is not in range", () => expect(tone(["HBsAg", "<1.0 (negative)", "", "сумнівний"])).toBe("odd"));
});

describe("units", () => {
  it("a result that carries its own unit is compared in the range's unit", () => {
    const [r] = rows(book(["Creatinine", "62–106 µmol/L", "", "0.9 mg/dL"]));
    expect(r.verdict.tone).toBe("ok");
    expect(Number(r.latest.raw)).toBeCloseTo(79.6, 0);
    expect(tone(["Creatinine", "62–106 µmol/L", "", "1.6 mg/dL"])).toBe("high");
  });
  it("gives no verdict when a unit can't be converted", () => expect(tone(["WBC", "4–9 10^9/L", "", "55 %"])).toBe("none"));
  it("brings the target to the unit of the medical range", () => {
    const [r] = rows(book(["LDL Cholesterol", "<3.0 mmol/L", "<70 mg/dL", "2.5"]), "biohacker");
    expect(r.verdict).toMatchObject({ tone: "high", soft: true });
    expect(showRange(r.range, STRINGS.en, "en")).toBe("below 1.81");
  });
  it("ignores a target in a unit that doesn't fit", () => {
    const [r] = rows(book(["Something", "<3.0 mmol/L", "<70 mg/dL", "2.5"]), "biohacker");
    expect(r).toMatchObject({ source: "standard", verdict: { tone: "ok" } });
  });
  it("never shows a value and a limit that contradict the verdict", () => {
    for (let v = 4.9; v < 5.1; v += 0.007) {
      const wb = comparable(book(["Total Cholesterol", "<5.0 mmol/L", "", v.toFixed(3)]));
      const [si] = buildRows(wb, "standard");
      const [us] = buildRows(convertWorkbook(wb, "us"), "standard");
      expect(us.verdict.tone).toBe(si.verdict.tone);
      const limit = "high" in us.range ? us.range.high : 0;
      expect(Number(us.latest.raw) >= limit).toBe(us.verdict.tone === "high");
    }
  });
});

describe("thousands separators", () => {
  it.each([
    ["200–1,100 pg/mL", "450", "ok"], ["200–1,100 pg/mL", "1300", "high"], ["1.005–1,030", "1.018", "ok"],
    ["1,005–1,030", "1.018", "ok"], ["1,500–4,500", "3000", "ok"], ["1,500–4,500", "5200", "high"], ["1,005–1,030", "1.035", "high"], ["1,005–1,030", "1.002", "low"],
  ])("%s: %s is %s", (range, value, want) => expect(tone(["X", range, "", value])).toBe(want));
  it("doesn't guess where both readings are possible", () => {
    const [r] = rows(book(["NT-proBNP", "<1,000 pg/mL", "", "450"]));
    expect(r.verdict.tone).toBe("none");
    expect(r.marker.standard).toMatchObject({ kind: "none", unclear: true });
  });
  it("follows the rest of the file", () => {
    const dots = book(["NT-proBNP", "<1,000 pg/mL", "", "450"], ["TSH", "0.4–4.0", "", "2.1"]);
    const commas = book(["Density", "<1,030", "", "1,018"], ["TSH", "0,4–4,0", "", "2,1"]);
    expect(rows(dots).map((r) => r.verdict.tone)).toEqual(["ok", "ok"]);
    expect(rows(commas).map((r) => r.verdict.tone)).toEqual(["ok", "ok"]);
  });
});

describe("Excel numbers", () => {
  const sheet = (range: string, v: number, z: string) => {
    const ws = XLSX.utils.aoa_to_sheet([["Marker EN", "Standard", "2024-03-11"], ["X", range, v]]);
    ws.C2 = { t: "n", v, z };
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Blood");
    const p = parseWorkbook(XLSX.read(XLSX.write(wb, { type: "array", bookType: "xlsx" }), { type: "array", cellNF: true, cellText: true }), "x.xlsx");
    if (!p.ok) throw new Error(p.code);
    return rows(p.workbook)[0];
  };
  it("a rounded display doesn't change the result", () => {
    const r = sheet("<4.2 mmol/L", 4.4, "0");
    expect([r.latest.raw, r.verdict.tone]).toEqual(["4.4", "high"]);
  });
  it("a grouping comma is not a decimal one", () => {
    const r = sheet("200–2000", 1234, "#,##0");
    expect([r.latest.raw, r.verdict.tone]).toEqual(["1234", "ok"]);
  });
  it("percent cells", () => {
    const r = sheet("4.0–5.6 %", 0.057, "0.0%");
    expect([r.latest.raw, r.verdict.tone]).toEqual(["5.7", "high"]);
  });
  it("keeps zeros that mean precision", () => expect(sheet("<6", 5, "0.0").latest.raw).toBe("5.0"));
  it("formulas don't fill the screen", () => expect(showValue(sheet("<6", 5 / 3, "General").latest.raw, "en")).toBe("1.667"));
});

describe("target and medical range together", () => {
  it("a met target doesn't hide a missed medical range", () => {
    const [r] = rows(book(["X", "10–20", "<30", "25"]), "biohacker");
    expect(r).toMatchObject({ source: "standard", verdict: { tone: "high", medical: true } });
  });
});

describe("sex and age", () => {
  const line: Line = ["Hemoglobin", "130–170 (men); 120–150 (women)", "", "125"];
  it("gives no verdict while the answer depends on them", () => {
    const [r] = rows(book(line));
    expect(r.verdict).toMatchObject({ tone: "none", unsure: "person" });
  });
  it("gives one when all agree, or once they are known", () => {
    expect(tone(["Hemoglobin", "130–170 (men); 120–150 (women)", "", "140"])).toBe("ok");
    expect(rows({ ...book(line), person: { sex: "female" } })[0].verdict.tone).toBe("ok");
    expect(rows({ ...book(line), person: { sex: "male" } })[0].verdict.tone).toBe("low");
  });
});

describe("what is being typed", () => {
  it("is judged as it will be after saving", () => {
    const m = toMarker({ nameEn: "Creatinine", nameUa: "", category: "", standard: "62–106 µmol/L", biohacker: "" }, "Blood");
    expect(typed("0.9 mg/dL", m, { ranges: null, results: null }).value).toMatchObject({ kind: "number" });
    expect(typed("0.9 mg/dL", m, { ranges: null, results: null }).marker.measurements).toHaveLength(1);
  });
});

describe("adding a file in other units", () => {
  const mine = book(["Creatinine", "62–106 µmol/L", "", "80", "84"]);
  it("converts it", () => {
    const both = combine(mine, book(["Creatinine", "0.7–1.2 mg/dL", "", "", "", "0.9"]));
    expect(both.data[0].markers).toHaveLength(1);
    expect(Number(both.data[0].markers[0].measurements.at(-1)!.raw)).toBeCloseTo(79.6, 0);
    expect(rows(both)[0].verdict.tone).toBe("ok");
  });
  it("the same result in another unit is found as a clash only if it differs", () => {
    expect(clashes(mine, book(["Creatinine", "62–106 µmol/L", "", "80"])).n).toBe(0);
  });
  it("keeps cells and percent of one name apart", () => {
    const wb = book(["Neutrophils", "2–7 10^9/L", "", "4"], ["Neutrophils", "45–70 %", "", "55"]);
    const both = combine(wb, book(["Neutrophils", "45–70 %", "", "", "58"], ["Neutrophils", "2–7 10^9/L", "", "", "4.4"]));
    expect(both.data[0].markers.map((m) => m.measurements.map((x) => x.raw))).toEqual([["4", "4.4"], ["55", "58"]]);
  });
  it("adds a marker of its own when nothing converts", () => {
    expect(combine(book(["Neutrophils", "2–7 10^9/L", "", "4"]), book(["Neutrophils", "45–70 %", "", "", "58"])).data[0].markers).toHaveLength(2);
  });
});

describe("limits", () => {
  it("a result equal to an excluded limit stands outside", () => {
    expect(place(5, parseReferenceRange("<5"))!).toBeGreaterThan(BAR.high);
    expect(place(90, parseReferenceRange(">90"))!).toBeLessThan(BAR.low);
    expect(place(5, parseReferenceRange("≤5"))!).toBeLessThan(BAR.high);
  });
  it("negative limits have a distance too", () => expect(room(0, parseReferenceRange("-2–2"))).toBe(100));
  it("two results of one day both stay when one is corrected", () => {
    const wb = book(["Cortisol", "100–500", "", "300"]);
    const m = wb.data[0].markers[0];
    m.measurements.push({ ...m.measurements[0], raw: "120", value: { kind: "number", numeric: 120, text: "120" } });
    const next = setResults(wb, "Blood", D[0], [{ marker: 0, text: "310" }]);
    expect(history(next.data[0].markers[0], "standard").map((p) => p.m.raw)).toEqual(["310", "120"]);
  });
});
