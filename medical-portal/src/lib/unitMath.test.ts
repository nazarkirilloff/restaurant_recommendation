import { describe, expect, it } from "vitest";
import { conversionFactor } from "./unitMath";

const f = (a: string, b: string, m = "") => conversionFactor(a, b, m);

describe("conversionFactor", () => {
  it.each([
    ["ммоль/л", "mmol/L", 1],
    ["мкмоль/л", "µmol/L", 1],
    ["нмоль/л", "nmol/L", 1],
    ["пмоль/л", "pmol/L", 1],
    ["г/дл", "g/L", 10],
    ["нг/мл", "ng/mL", 1],
    ["мкг/л", "ng/mL", 1],
    ["мг/л", "mg/L", 1],
    ["Од/л", "U/L", 1],
    ["МО/л", "U/L", 1],
    ["мМО/л", "mIU/L", 1],
    ["мкМО/мл", "mIU/L", 1],
    ["µIU/mL", "mIU/L", 1],
    ["мкОд/мл", "µU/mL", 1],
    ["10^9/л", "×10⁹/L", 1],
    ["10*9/л", "10⁹/L", 1],
    ["10^3/мкл", "10⁹/L", 1],
    ["Т/л", "10¹²/L", 1],
    ["мм/год", "mm/h", 1],
    ["фл", "fL", 1],
    ["пг", "pg", 1],
  ])("%s → %s", (a, b, k) => expect(f(a, b)).toBeCloseTo(k, 9));

  it("converts mass ↔ molar only for markers with a known factor", () => {
    expect(f("mg/dL", "mmol/L", "LDL Cholesterol")! * 100).toBeCloseTo(2.586, 3);
    expect(f("мг/дл", "ммоль/л", "Glucose (Fasting)")! * 90).toBeCloseTo(4.996, 2);
    expect(f("mg/L", "mg/dL", "Creatinine")).toBeCloseTo(0.1, 9);
    expect(f("mg/dL", "µmol/L", "Creatinine")! * 1).toBeCloseTo(88.42, 2);
    expect(f("ng/mL", "nmol/L", "Vitamin D 25-OH")! * 30).toBeCloseTo(74.9, 1);
    expect(f("mg/dL", "mmol/L", "Ferritin")).toBeNull();
    expect(f("mg/dL", "mmol/L", "Urea")).toBeNull();
    expect(f("U/L", "mmol/L", "ALT")).toBeNull();
  });
});
