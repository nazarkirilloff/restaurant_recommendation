import { expect, it } from "vitest";
import { forPerson } from "../lib/person";
import { buildRows, isOff } from "../lib/rows";
import { exampleWorkbook } from "./example";

it("the example is plausible and shows every kind of verdict it should", () => {
  const rows = buildRows(forPerson(exampleWorkbook("uk")), "standard");
  const v = (n: string) => Number(rows.find((r) => r.marker.nameEn === n)!.latest.raw);
  expect(rows.filter((r) => isOff(r.verdict)).map((r) => r.marker.nameEn)).toEqual(["Total Cholesterol", "LDL Cholesterol", "Homocysteine", "ALT", "Ferritin", "Vitamin D 25-OH"]);
  expect(rows.filter((r) => r.system === "other").every((r) => r.sheet === "Urine")).toBe(true);
  expect(v("Total Cholesterol")).toBeCloseTo(v("LDL Cholesterol") + v("HDL Cholesterol") + v("Triglycerides") / 2.2, 1);
  expect(v("HOMA-IR")).toBeCloseTo((v("Glucose (Fasting)") * v("Insulin (Fasting)")) / 22.5, 1);
  expect(["Neutrophils %", "Lymphocytes %", "Monocytes %", "Eosinophils %", "Basophils %"].reduce((a, n) => a + v(n), 0)).toBeCloseTo(100, 1);
  expect(rows.filter((r) => r.verdict.tone === "none").map((r) => r.marker.nameEn)).toEqual(["Blood Group ABO", "Rh Factor"]);
});
