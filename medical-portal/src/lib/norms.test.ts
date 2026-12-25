import { describe, expect, it } from "vitest";
import { MARKER_CATALOG } from "../data/markerCatalog";
import { NORMS, SOURCES } from "../data/norms";
import type { Marker, ParsedWorkbook, Person } from "../types";
import { comparable } from "./comparable";
import { applyImport } from "./importRows";
import type { ReportRow } from "./labReport";
import { markerKey } from "./markerKey";
import { matchRows } from "./matchMarker";
import { aboutNorm, withNorms } from "./norms";
import { parseReferenceRange } from "./parseReferenceRange";
import { parseValue } from "./parseValue";
import { forPerson, needsPerson } from "./person";
import { buildRows, judgeOn } from "./rows";
import { convertWorkbook } from "./units";

const MAN: Person = { sex: "male", birthYear: 1980 };
const WOMAN: Person = { sex: "female", birthYear: 1980 };
type Given = { ua?: string; range?: string; target?: string; category?: string; sheet?: string; years?: number[]; units?: "si" | "us" };
function book(name: string, values: string | string[], p: Person, g: Given = {}): ParsedWorkbook {
  const list = [values].flat();
  const marker: Marker = {
    nameEn: name, nameUa: g.ua ?? "", category: g.category ?? "", source: { standard: g.range ?? "", biohacker: g.target ?? "" },
    standard: parseReferenceRange(g.range ?? ""), biohacker: parseReferenceRange(g.target ?? ""),
    measurements: list.map((raw, i) => ({ date: new Date(g.years?.[i] ?? 2025, 5, 1), raw, value: parseValue(raw) })),
  };
  return { person: p, events: [], data: [{ name: g.sheet ?? "Blood", markers: [marker] }] } as unknown as ParsedWorkbook;
}
const look = (...a: Parameters<typeof book>) => {
  const mine = forPerson(book(...a));
  const view = convertWorkbook(withNorms(comparable(mine), mine), a[3]?.units ?? "si");
  const m = view.data[0].markers[0];
  const r = buildRows(view, "standard")[0];
  return { m, r, view, says: r.verdict.unsure ?? r.verdict.tone, state: m.norm?.state };
};
const says = (...a: Parameters<typeof book>) => look(...a).says;

describe("reference ranges where the file has none", () => {
  it("judges a known marker with a unit for a known adult", () => {
    expect(says("Hemoglobin", "120 g/L", MAN)).toBe("low");
    expect(says("Hemoglobin", "125 g/L", WOMAN)).toBe("ok");
    expect(says("Гемоглобін (HGB)", "12.0 g/dL", MAN)).toBe("low");
    expect(says("Potassium", "4.2 mmol/L", MAN)).toBe("none");
    expect(says("LDL Cholesterol", "3.6 mmol/L", MAN)).toBe("high");
    expect(says("Холестерин ЛПНЩ", "3,6 ммоль/л", MAN)).toBe("high");
  });

  it("leaves the laboratory's own range alone, whatever it is", () => {
    for (const range of ["100–200 g/L", "100–200 g/L (women)", "see the note", "1,100–1,500", "negative"]) {
      expect(look("Hemoglobin", "120 g/L", MAN, { range }).m.norm, range).toBeUndefined();
    }
    for (const range of ["", "-", "N/A", "—"]) expect(look("Hemoglobin", "120 g/L", MAN, { range }).state, range).toBe("used");
  });

  it("needs the unit", () => {
    expect(look("Hemoglobin", "120", MAN)).toMatchObject({ says: "none", state: "unit" });
    expect(look("Lp(a)", "30 mg/dL", MAN)).toMatchObject({ says: "none", state: "unit" });
    // One bare number among others may be in another unit.
    expect(look("Hemoglobin", ["120 g/L", "13"], MAN)).toMatchObject({ says: "none", state: "unit" });
    expect(look("Hemoglobin", "120", MAN, { target: "140–160 g/L" })).toMatchObject({ says: "none", state: "unit" });
    expect(look("LDL Cholesterol", "4.5", MAN, { target: "<70 mg/dL" })).toMatchObject({ says: "none", state: "unit" });
    expect(says("Cholesterol", "250 mg/dL", MAN)).toBe("high");
  });

  it("needs the sex and the age, and says so", () => {
    for (const p of [{}, { sex: "male" as const }, { birthYear: 1980 }]) expect(says("Hemoglobin", "120 g/L", p), JSON.stringify(p)).toBe("person");
    expect(says("LDL Cholesterol", "2 mmol/L", { birthYear: 1980 })).toBe("ok");
    expect(needsPerson(look("Hemoglobin", "120 g/L", {}).view)).toBe(true);
    expect(needsPerson(look("Hemoglobin", "120 g/L", MAN).view)).toBe(false);
  });

  it("isn't for children, nor for what they had as children", () => {
    expect(look("Hemoglobin", "120 g/L", { sex: "male", birthYear: 2007 })).toMatchObject({ says: "none", state: "age" });
    expect(says("Hemoglobin", "120 g/L", { sex: "male", birthYear: 2006 })).toBe("low");
    const { m } = look("Hemoglobin", ["120 g/L", "120 g/L"], { sex: "male", birthYear: 2000 }, { years: [2010, 2025] });
    expect(m.measurements.map((x) => judgeOn(x, m, "standard").tone)).toEqual(["none", "low"]);
  });

  it("takes the PSA limit of the age, both in the year between", () => {
    const psa = (v: string, birthYear: number) => says("PSA total", `${v} ng/mL`, { sex: "male", birthYear });
    expect([psa("3", 1980), psa("3", 1970), psa("4", 1960), psa("6", 1950)]).toEqual(["high", "ok", "ok", "ok"]);
    expect([psa("3", 1975), psa("2", 1975), psa("4", 1975)]).toEqual(["person", "ok", "high"]);
    expect([psa("3", 1985), psa("3", 1990), psa("3", 1944)]).toEqual(["none", "none", "none"]);
    expect(look("PSA total", "3 ng/mL", WOMAN).m.norm).toBeUndefined();
  });

  it("doesn't take a test for a fasting one", () => {
    expect(says("Glucose (Fasting)", "6.5 mmol/L", MAN)).toBe("high");
    expect(says("Глюкоза", "6,5 ммоль/л", MAN)).toBe("fasting");
    expect(look("Glucose 2 h after a load", "7 mmol/L", MAN).m.norm).toBeUndefined();
    expect(["1.5", "1.8", "2.2"].map((v) => says("Triglycerides", `${v} mmol/L`, MAN))).toEqual(["ok", "fasting", "high"]);
    expect(says("Triglycerides (fasting)", "1.8 mmol/L", MAN)).toBe("high");
  });

  it("leaves open what depends on the menopause", () => {
    expect(["100", "250", "350"].map((v) => says("Ferritin", `${v} ng/mL`, WOMAN))).toEqual(["ok", "person", "high"]);
    expect(says("Ferritin", "250 ng/mL", MAN)).toBe("ok");
  });

  it("gives no verdict where publications disagree", () => {
    const at = (name: string, unit: string, ...v: number[]) => v.map((x) => says(name, `${x} ${unit}`, MAN));
    expect(at("Vitamin B12", "pg/mL", 150, 200, 400, 900)).toEqual(["low", "grey", "ok", "high"]);
    expect(at("Vitamin D (25-OH)", "nmol/L", 40, 60, 80)).toEqual(["low", "grey", "ok"]);
    expect(at("WBC", "10^9/L", 6, 9.2, 12)).toEqual(["ok", "grey", "high"]);
    expect(at("Lp(a)", "nmol/L", 30, 100, 130)).toEqual(["ok", "grey", "high"]);
    expect(at("GFR (CKD-EPI)", "mL/min/1.73 m²", 95, 75, 50)).toEqual(["ok", "grey", "low"]);
    expect(at("Folate", "ng/mL", 2, 4, 8)).toEqual(["low", "grey", "ok"]);
    expect(at("Eosinophils #", "10^9/L", 0, 0.6)).toEqual(["ok", "high"]);
  });

  it("only shows ranges that depend on the laboratory's method", () => {
    expect(look("Free T4 (FT4)", "30 pmol/L", MAN)).toMatchObject({ says: "none", state: "shown" });
    expect(look("ESR", "40 mm/h", MAN)).toMatchObject({ says: "none", state: "shown" });
  });

  it("is for blood and for the same test only", () => {
    expect(look("Creatinine", "9000 µmol/L", MAN, { sheet: "Urine" }).m.norm).toBeUndefined();
    expect(look("Creatinine", "9000 µmol/L", MAN, { category: "Urine" }).m.norm).toBeUndefined();
    expect(look("Creatinine (urine)", "9000 µmol/L", MAN).m.norm).toBeUndefined();
    for (const sheet of ["CSF", "Ліквор", "ЗАС", "Копрограма", "Pleural fluid", "Синовіальна рідина", "Слина"]) expect(look("WBC", "4 10^9/L", MAN, { sheet }).m.norm, sheet).toBeUndefined();
    expect(look("ТГ", "60 нг/мл", MAN).m.norm).toBeUndefined();
    expect(says("ТГ", "2.5 ммоль/л", MAN)).toBe("high");
    expect(look("Hemoglobin", "120 g/L", MAN, { ua: "Гемоглобін глікований" }).m.norm).toBeUndefined();
    // Percent and count share the name.
    expect(look("Neutrophils", "9 10^9/L", MAN)).toMatchObject({ says: "high" });
    expect(look("Neutrophils", "60 %", MAN)).toMatchObject({ state: "shown" });
    expect(look("Neutrophils", "60", MAN).m.norm).toBeUndefined();
  });

  it("judges the same in US units and leaves words alone", () => {
    expect(look("LDL Cholesterol", "3.6 mmol/L", MAN, { units: "us" })).toMatchObject({ says: "high", state: "used" });
    expect(look("Hemoglobin", "normal", MAN).m.norm).toBeUndefined();
  });
});

describe("a report without ranges", () => {
  const imported = (name: string, unit: string, value: string, own: string[] = []) => {
    const wb = { ...book("x", [], MAN), data: [{ name: "Blood", markers: own.map((nameEn) => ({ ...book(nameEn, [], MAN).data[0].markers[0] })) }] } as unknown as ParsedWorkbook;
    const match = matchRows([{ name, unit, value, range: "", section: null } as unknown as ReportRow], wb)[0];
    const next = applyImport(wb, [{ match, target: match.target, value: match.value, use: true }], new Date(2025, 5, 1));
    const mine = forPerson(next);
    const r = buildRows(withNorms(comparable(mine), mine), "standard")[0];
    return [r.marker.nameEn, r.verdict.tone, r.marker.norm?.state];
  };
  it("keeps the words that make it another test", () => {
    for (const [name, unit] of [["PSA (free)", "ng/mL"], ["Creatinine (urine)", "µmol/L"], ["Феритин (сеча)", "нг/мл"], ["Альбумін (сеча)", "g/L"], ["Folate (RBC)", "ng/mL"], ["ТГ", "нг/мл"], ["Глюкоза (2 год)", "ммоль/л"]]) {
      expect(imported(name, unit, "5"), name).toEqual([name, "none", undefined]);
    }
    expect(imported("Глюкоза", "ммоль/л", "5.2")).toEqual(["Глюкоза", "none", "fasting"]);
    expect(imported("Гемоглобін (HGB)", "г/л", "150")).toEqual(["Hemoglobin", "ok", "used"]);
  });
  it("doesn't file them under the fasting or total one", () => {
    for (const [name, own] of [["Глюкоза (ГТТ)", "Glucose (Fasting)"], ["Глюкоза (2 год)", "Glucose (Fasting)"], ["PSA (free)", "PSA total"], ["Creatinine (urine)", "Creatinine"]]) {
      expect(imported(name, "mmol/L", "5.4", [own])[0], name).toBe(name);
    }
  });
});

describe("the table", () => {
  const keys = new Set(MARKER_CATALOG.map((c) => markerKey(c.en)));
  it("fits the catalogue, and every text can be read as a range in its unit", () => {
    for (const [key, n] of Object.entries(NORMS)) {
      expect(keys, key).toContain(key);
      expect(n.src.length, key).toBeGreaterThan(0);
      expect(n.src.every((i) => SOURCES[i]), key).toBe(true);
      for (const text of [n.all, n.men, n.women, n.later, n.fed, n.grey, ...(n.ages ?? []).map((x) => x[2])].filter(Boolean)) {
        const r = parseReferenceRange(`${text} ${n.unit}`);
        expect(["between", "lt", "lte", "gt", "gte"], `${key}: ${text}`).toContain(r.kind);
        expect("unit" in r ? (r.unit ?? "") : "", key).toBe(n.unit);
      }
    }
    for (const [url] of SOURCES) expect(url).toMatch(/^https:\/\/(pubmed|pmc)\.ncbi\.nlm\.nih\.gov\//);
  });
  it("tells the page both ranges while the sex isn't known", () => {
    expect(aboutNorm({ key: "ferritin", state: "person" }, {}).lines.map((x) => x.who)).toEqual(["men", "women", "later"]);
    expect(aboutNorm({ key: "ferritin", state: "used" }, MAN).lines).toHaveLength(1);
    expect(aboutNorm({ key: "psa total", state: "age" }, MAN).lines).toHaveLength(4);
  });
});
