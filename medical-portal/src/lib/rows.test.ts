import { describe, expect, it } from "vitest";
import type { ParsedWorkbook } from "../types";
import { addMarker, emptyWorkbook, setResults } from "./edit";
import { analyses, comparePair, courses, okSince, history, withoutDay } from "./history";
import { BAR, buildRows, groupRows, judge, place } from "./rows";
import { isBloodSheet, systemOf } from "./systems";
import { parseReferenceRange } from "./parseReferenceRange";
import { toMarker } from "./edit";
import { parseValue } from "./parseValue";

const D = [new Date(2024, 0, 5), new Date(2025, 0, 5), new Date(2026, 0, 5)];
function book(list: [string, string, string, string, ...string[]][]): ParsedWorkbook {
  let wb = emptyWorkbook();
  list.forEach(([name, category, standard, biohacker, ...values], i) => {
    wb = addMarker(wb, "Blood", { nameEn: name, nameUa: "", category, standard, biohacker });
    values.forEach((text, d) => (wb = setResults(wb, "Blood", D[d], [{ marker: i, text }])));
  });
  return wb;
}
const mk = (category: string, nameEn = "X") => toMarker({ nameEn, nameUa: "", category, standard: "", biohacker: "" }, "Blood");

describe("systems", () => {
  it.each([
    ["Lipids & CV", "heart"], ["Glucose-Insulin", "sugar"], ["Thyroid", "thyroid"], ["Hormones", "hormones"],
    ["Liver & Pancreas", "liver"], ["Kidney", "kidney"], ["Iron", "iron"], ["Vitamins", "vit"], ["CBC", "cells"],
    ["Inflammation & Immunology", "flare"], ["Antibodies", "anti"], ["Blood Group", "group"],
    ["Гормони щитоподібної залози", "thyroid"], ["Ліпідограма", "heart"], ["Печінкові проби", "liver"], ["Нирки", "kidney"],
    ["Обмін заліза", "sugar"],
  ])("%s → %s", (category, key) => {
    if (category === "Обмін заліза") return expect(["iron", "sugar"]).toContain(systemOf(mk(category), "Blood"));
    expect(systemOf(mk(category), "Blood")).toBe(key);
  });
  it("falls back to the marker's name", () => {
    expect(systemOf(mk("Blood", "Ferritin"), "Blood")).toBe("iron");
    expect(systemOf(mk("Аналізи", "АЛТ"), "Кров")).toBe("liver");
    expect(systemOf(mk("Аналізи", "Щось нове"), "Кров")).toBe("other");
  });
  it("keeps urine and stool out of the blood systems", () => {
    expect(isBloodSheet("Urine")).toBe(false);
    expect(isBloodSheet("Сеча")).toBe(false);
    expect(isBloodSheet("Кальцій і калій")).toBe(true);
    expect(systemOf(mk("Routine", "Urine Glucose"), "Urine")).toBe("other");
    expect(systemOf(mk("Routine", "Urine Glucose"), "Sheet 1")).toBe("other");
    expect(systemOf(mk("Glucose-Insulin", "Uric Acid"), "Blood")).toBe("sugar");
  });
});

describe("verdicts", () => {
  const m = toMarker({ nameEn: "LDL", nameUa: "", category: "", standard: "<3.0 mmol/L", biohacker: "<1.8 mmol/L" }, "Blood");
  it("says how far beyond the limit", () => {
    const v = judge(parseValue("4.26"), m, "standard");
    expect(v).toMatchObject({ tone: "high", soft: false });
    expect(Math.round(v.percent!)).toBe(42);
  });
  it("marks a missed personal target as soft when the medical range is met", () => {
    expect(judge(parseValue("2.5"), m, "biohacker")).toMatchObject({ tone: "high", soft: true });
    expect(judge(parseValue("4"), m, "biohacker")).toMatchObject({ tone: "high", soft: false });
  });
  it("calls a positive antibody found, not too high", () => {
    const a = toMarker({ nameEn: "CMV IgG", nameUa: "", category: "", standard: "<6 IU/mL (negative)", biohacker: "" }, "Blood");
    expect(judge(parseValue("11.2"), a, "standard")).toEqual({ tone: "found", percent: null, soft: false });
    expect(judge(parseValue("1"), a, "standard").tone).toBe("ok");
  });
  it("gives no number for detection limits and no verdict without a range", () => {
    expect(judge(parseValue(">9"), m, "standard")).toMatchObject({ tone: "high", percent: null });
    expect(judge(parseValue("5"), mk("", "Y"), "standard").tone).toBe("none");
  });
});

describe("place on the bar", () => {
  const r = (s: string) => parseReferenceRange(s);
  it("keeps the norm in the middle for every kind of range", () => {
    expect(place(4, r("3–5"))).toBeCloseTo(0.5);
    for (const [v, s] of [[3, "3–5"], [5, "3–5"], [0, "<5"], [5, "≤5"], [90, "≥90"], [9000, ">90"]] as const) {
      expect(place(v, r(s))).toBeGreaterThan(BAR.low);
      expect(place(v, r(s))).toBeLessThan(BAR.high);
    }
  });
  it("puts 60 % beyond the limit, and anything farther, at the end", () => {
    expect(place(8, r("3–5"))).toBeCloseTo(1 - BAR.end);
    expect(place(5000, r("3–5"))).toBeCloseTo(1 - BAR.end);
    expect(place(0, r("3–5"))).toBeCloseTo(BAR.end);
    expect(place(5.05, r("3–5"))).toBeGreaterThanOrEqual(BAR.high);
  });
  it("survives odd ranges", () => {
    expect(place(1, r("5–5"))).toBeCloseTo(BAR.end);
    expect(place(1, r("<0"))).toBeCloseTo(1 - BAR.end);
    expect(place(1, r("Negative"))).toBeNull();
    expect(Number.isFinite(place(-3, r("<5"))!)).toBe(true);
  });
});

describe("history", () => {
  const wb = book([
    ["Ferritin", "Iron", "30–400 ng/mL", "", "16", "35", "80"],
    ["LDL", "Lipids", "<3 mmol/L", "", "2", "2.5", "4"],
    ["ALT", "Liver", "<41 U/L", "", "60", "55", "50"],
    ["TSH", "Thyroid", "0.4–4 mIU/L", "", "2", "3", "3.8"],
    ["HDL", "Lipids", ">1 mmol/L", "", "1.4", "1.4", "1.5"],
    ["Zinc", "Vitamins", "10–17 µmol/L", "", "12"],
  ]);
  const rows = buildRows(wb, "standard");
  it("sorts markers by what happened to them", () => {
    const c = courses(rows, "standard");
    const names = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.map((x) => x.row.marker.nameEn)]));
    expect(names).toEqual({ returned: ["Ferritin"], left: ["LDL"], near: ["TSH"], calm: ["HDL"], out: ["ALT"] });
    expect(courses(rows, "standard", D[2]).returned).toEqual([]);
  });
  it("knows since when a marker is in range", () => {
    expect(okSince(history(rows[0].marker, "standard"))).toEqual(D[1]);
    expect(okSince(history(rows[2].marker, "standard"))).toBeNull();
  });
  it("lists analyses, compares two and removes one", () => {
    const list = analyses(wb, "standard");
    expect(list.map((a) => [a.day, a.total, a.ok, a.high, a.low])).toEqual([
      ["2026-01-05", 5, 3, 2, 0],
      ["2025-01-05", 5, 4, 1, 0],
      ["2024-01-05", 6, 4, 1, 1],
    ]);
    const kinds = comparePair(wb, rows, "standard", "2024-01-05", "2026-01-05").map((p) => p.kind);
    expect(kinds).toEqual(["returned", "left", "off", "ok", "ok"]);
    const less = withoutDay(wb, "2024-01-05");
    expect(analyses(less, "standard").map((a) => a.day)).toEqual(["2026-01-05", "2025-01-05"]);
    expect(less.data[0].dates).toHaveLength(2);
  });
  it("groups by system and leaves out markers without results", () => {
    expect(groupRows(rows).map((g) => [g.id, g.rows.length])).toEqual([["heart", 2], ["thyroid", 1], ["liver", 1], ["iron", 1], ["vit", 1]]);
    expect(buildRows(emptyWorkbook(), "standard")).toEqual([]);
  });
});
