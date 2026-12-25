import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseBytes } from "./parseFile";
import { needsLook } from "./rows";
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
    const look = items.map((i) => needsLook(i.verdict));
    expect(look).toEqual([...look].sort((a, b) => Number(b) - Number(a)));
    const later = items.slice(items.findIndex((i) => i.verdict.tone === "ok"));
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
