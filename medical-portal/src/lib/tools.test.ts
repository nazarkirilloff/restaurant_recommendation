import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compareDates } from "./compare";
import { parseBytes } from "./parseFile";
import { calendarFile, monthsBefore, overdue } from "./retest";

const b = readFileSync(fileURLToPath(new URL("../../fixtures/sample_lab_results.xlsx", import.meta.url)));
const r = parseBytes("s.xlsx", b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
if (!r.ok) throw new Error();
const wb = r.workbook;

describe("overdue", () => {
  const today = new Date(2026, 5, 1);
  it("lists old results, problems first, never the blood group", () => {
    const items = overdue(wb, "standard", 12, today);
    const names = items.map((i) => i.marker.nameEn);
    expect(names).toContain("Lp(a)"); // last tested 2023
    expect(names).not.toContain("Blood Group ABO");
    expect(names).not.toContain("Total Cholesterol"); // tested 2026-04-22
    expect(items[0].status).toBe("high");
    const later = items.slice(items.findIndex((i) => i.status === "normal"));
    expect(later.every((i, k) => k === 0 || +later[k - 1].last <= +i.last)).toBe(true);
  });
  it("counts calendar months, also from the 31st", () => {
    expect(monthsBefore(new Date(2026, 4, 31), 3)).toEqual(new Date(2026, 1, 28));
    expect(monthsBefore(new Date(2026, 0, 15), 12)).toEqual(new Date(2025, 0, 15));
  });
});

describe("calendarFile", () => {
  const ics = calendarFile(new Date(2026, 11, 31), "Здати аналізи", "ALT, " + "Вітамін D; ".repeat(12), new Date(Date.UTC(2026, 0, 2, 3, 4, 5)));
  it("is an all-day event ending the next day, with escaped text", () => {
    expect(ics).toContain("DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101\r\n");
    expect(ics).toContain("DTSTAMP:20260102T030405Z");
    expect(ics.replace(/\r\n /g, "")).toContain("DESCRIPTION:ALT\\, Вітамін D\\; ");
  });
  it("keeps every line within 75 bytes", () => {
    expect(ics.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
  });
});

describe("compareDates", () => {
  it("compares only markers tested on both days", () => {
    const s = wb.data[0];
    const { rows, skipped } = compareDates(s, s.dates[0], s.dates[8], "standard");
    const tc = rows.find((x) => x.marker.nameEn === "Total Cholesterol")!;
    expect([tc.from.raw, tc.to.raw, tc.fromStatus, tc.toStatus, tc.change?.tone]).toEqual(["6.12", "4.74", "high", "normal", "better"]);
    expect(rows.some((x) => x.marker.nameEn === "Lp(a)")).toBe(false);
    const neither = s.markers.filter((m) => !m.measurements.some((x) => +x.date === +s.dates[0] || +x.date === +s.dates[8]));
    expect(rows.length + skipped + neither.length).toBe(s.markers.length);
  });
});
