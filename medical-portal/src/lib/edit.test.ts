import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import type { ParsedWorkbook } from "../types";
import { addMarker, emptyWorkbook, resultOn, setResults } from "./edit";
import { exportName } from "./dates";
import { exportWorkbook } from "./exportWorkbook";
import { parseBytes } from "./parseFile";
import { latestStatus } from "./ranges";

function load(name: string): ParsedWorkbook {
  const b = readFileSync(fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url)));
  const r = parseBytes(name, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  if (!r.ok) throw new Error(r.message);
  return r.workbook;
}
function reread(wb: ParsedWorkbook): ParsedWorkbook {
  const r = parseBytes(wb.fileName, exportWorkbook(wb));
  if (!r.ok) throw new Error(r.message);
  return r.workbook;
}
const day = new Date(2026, 9, 5);

describe("export", () => {
  it.each(["sample_lab_results.xlsx", "realistic_lab_results.xlsx", "hostile_markup.xlsx"])(
    "%s survives export and re-import unchanged",
    (name) => {
      const wb = load(name);
      const again = reread(wb);
      // "1,020" is written the way it's understood here.
      expect(again.data).toEqual(JSON.parse(JSON.stringify(wb.data).replace(/1,020/g, "1.020"), (k, v) => (k === "date" ? new Date(v) : k === "dates" ? v.map((d: string) => new Date(d)) : v)));
      expect(again.info).toEqual(wb.info);
    },
  );

  it("keeps events, in date order", () => {
    const wb = { ...load("sample_lab_results.xlsx"), events: [{ date: new Date(2024, 2, 1), text: "=Started a statin" }, { date: new Date(2025, 0, 5), text: "Flu" }] };
    expect(reread(wb).events).toEqual(wb.events);
    expect(reread(wb).info).toEqual(wb.info);
  });

  it("keeps numbers numeric and never writes formulas", () => {
    let wb = addMarker(emptyWorkbook(), "Blood", { nameEn: "=1+1", nameUa: "", category: "", standard: "<5", biohacker: "" });
    wb = setResults(wb, "Blood", day, [{ marker: 0, text: "4.2" }]);
    const ws = XLSX.read(exportWorkbook(wb), { type: "array" }).Sheets.Blood;
    expect(ws.F2).toMatchObject({ t: "n", v: 4.2 });
    expect(ws.A2).toMatchObject({ t: "s", v: "=1+1" });
    expect(Object.values(ws).some((c) => c && typeof c === "object" && "f" in c)).toBe(false);
  });

  it("names the file .xlsx", () => {
    expect(exportName("my results.numbers")).toBe("my results.xlsx");
    expect(exportName(".csv")).toBe("lab_results.xlsx");
  });
});

describe("editing", () => {
  const wb = load("sample_lab_results.xlsx");
  const tc = (w: ParsedWorkbook) => w.data[0].markers[0];

  it("adds a day, changes it, and removes it again without touching the original", () => {
    const before = structuredClone(wb);
    const added = setResults(wb, "Blood", day, [{ marker: 0, text: " 5,3 " }]);
    expect(resultOn(tc(added), day)).toBe("5,3");
    expect(latestStatus(tc(added), "standard")).toBe("high");
    expect(added.data[0].dates).toHaveLength(10);
    const changed = setResults(added, "Blood", new Date(2026, 9, 5, 14, 30), [{ marker: 0, text: "4.5" }]);
    expect(tc(changed).measurements).toHaveLength(8);
    expect(latestStatus(tc(changed), "standard")).toBe("normal");
    const removed = setResults(changed, "Blood", day, [{ marker: 0, text: "" }]);
    expect(removed.data).toEqual(before.data);
    expect(wb).toEqual(before);
  });

  it("keeps results in date order when an old test is added later", () => {
    const w = setResults(wb, "Blood", new Date(2022, 0, 2), [{ marker: 0, text: "7" }]);
    expect(tc(w).measurements[0].raw).toBe("7");
  });

  it("builds a workbook from nothing that exports and reopens", () => {
    let w = addMarker(emptyWorkbook(), "Blood", { nameEn: "ALT", nameUa: "АЛТ", category: "Liver", standard: "до 41 Од/л", biohacker: "<25" });
    w = setResults(w, "Blood", day, [{ marker: 0, text: "52" }]);
    expect(latestStatus(tc(w), "standard")).toBe("high");
    expect(reread(w).data).toEqual(w.data.filter((s) => s.markers.length));
  });
});
