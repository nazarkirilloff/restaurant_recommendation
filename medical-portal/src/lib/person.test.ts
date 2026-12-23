import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { addMarker, emptyWorkbook, setResults } from "./edit";
import { exportWorkbook } from "./exportWorkbook";
import { parseBytes } from "./parseFile";
import { formatRange } from "./parseReferenceRange";
import { alternatives, applies, forPerson, groupOf, needsPerson } from "./person";
import { latestStatus } from "./ranges";

const today = new Date(2026, 5, 1);

describe("groupOf", () => {
  it.each([
    ["men", { sex: "male" }],
    ["women", { sex: "female" }],
    ["жінки", { sex: "female" }],
    ["чоловіки 40–50", { sex: "male", minAge: 40, maxAge: 50 }],
    ["men <50", { sex: "male", maxAge: 49 }],
    ["women 50+", { sex: "female", minAge: 50 }],
    ["18-60 років", { minAge: 18, maxAge: 60 }],
    // Not about people:
    ["8–10am", {}],
    ["<30 mg/dL", {}],
    ["low CV risk", {}],
    ["men and women", {}],
    ["men: too high = inflammation", { sex: "male" }],
    ["men, 8–10am", { sex: "male" }],
    ["Attia: aggressive, <70 mg/dL", {}],
  ])("%s", (note, g) => expect(groupOf(note)).toEqual(g));
});

it("applies: unknown facts don't exclude; a birthday not yet reached is allowed for", () => {
  expect(applies({ sex: "male" }, {}, today)).toBe(true);
  expect(applies({ sex: "male" }, { sex: "female" }, today)).toBe(false);
  expect(applies({ maxAge: 49 }, { birthYear: 1976 }, today)).toBe(true); // 49 or 50
  expect(applies({ maxAge: 49 }, { birthYear: 1975 }, today)).toBe(false);
  expect(applies({ minAge: 50 }, { birthYear: 1977 }, today)).toBe(false);
});

it("splits only cells whose parts each name a group", () => {
  expect(alternatives("135–175 g/L (men); 120–155 g/L (women)")).toHaveLength(2);
  expect(alternatives("<5 (a; b)")).toHaveLength(1);
  expect(alternatives("Clear; yellow")).toHaveLength(1);
});

describe("forPerson", () => {
  const two = "135–175 g/L (men); 120–155 g/L (women)";
  let wb = addMarker(emptyWorkbook(), "Blood", { nameEn: "Hemoglobin", nameUa: "", category: "", standard: two, biohacker: "" });
  wb = addMarker(wb, "Blood", { nameEn: "Testosterone", nameUa: "", category: "", standard: "8.6–29.0 nmol/L (men)", biohacker: "" });
  wb = setResults(wb, "Blood", new Date(2026, 0, 1), [{ marker: 0, text: "128" }, { marker: 1, text: "1.2" }]);
  const as = (person: object) => forPerson({ ...wb, person }, today).data[0].markers;

  it("judges by the range for the person", () => {
    expect(latestStatus(as({ sex: "male" })[0], "standard")).toBe("low");
    expect(latestStatus(as({ sex: "female" })[0], "standard")).toBe("normal");
    expect(formatRange(as({ sex: "female" })[0].standard)).toBe("120–155 g/L");
  });

  it("gives no verdict when the only range is for the other sex", () => {
    const m = as({ sex: "female" })[1];
    expect(latestStatus(m, "standard")).toBe("unknown");
    expect(m.standard).toMatchObject({ kind: "none", otherGroup: "men" });
  });

  it("asks for what the file's ranges depend on, and survives export", () => {
    expect(needsPerson(wb)).toBe(true);
    const full = { ...wb, person: { sex: "female" as const, birthYear: 1990 } };
    expect(needsPerson(full)).toBe(false);
    const again = parseBytes("x.xlsx", exportWorkbook(full));
    expect(again.ok && again.workbook.person).toEqual(full.person);
    expect(again.ok && again.workbook.data[0].markers).toEqual(wb.data[0].markers);
  });

  it("changes nothing for the man the sample was written for", () => {
    const b = readFileSync(fileURLToPath(new URL("../../fixtures/sample_lab_results.xlsx", import.meta.url)));
    const r = parseBytes("s.xlsx", b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
    if (!r.ok) throw new Error();
    const man = forPerson({ ...r.workbook, person: { sex: "male", birthYear: 1978 } }, today);
    expect(man.data).toEqual(r.workbook.data);
    const woman = forPerson({ ...r.workbook, person: { sex: "female" } }, today);
    const lost = woman.data[0].markers.filter((m) => m.standard.kind === "none").map((m) => m.nameEn);
    expect(lost).toContain("Hemoglobin");
    expect(lost).not.toContain("TSH");
  });
});
