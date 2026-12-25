import { describe, expect, it } from "vitest";
import type { Marker, Measurement } from "../types";
import { parseReferenceRange } from "./parseReferenceRange";
import { parseValue } from "./parseValue";
import { activeRange, latestStatus } from "./ranges";

function marker(standard: string, biohacker: string, values: unknown[] = []): Marker {
  return {
    nameEn: "X",
    nameUa: "",
    category: "C",
    standard: parseReferenceRange(standard),
    biohacker: parseReferenceRange(biohacker),
    measurements: values.map((v, i) => meas(v, i)),
  };
}

function meas(v: unknown, i = 0): Measurement {
  return { date: new Date(2024, 0, 1 + i), raw: String(v), value: parseValue(v) };
}

describe("activeRange", () => {
  it("uses the column for the mode and reports the other one", () => {
    const m = marker("<5.0 mmol/L", "4.0–5.0 mmol/L");
    expect(activeRange(m, "standard")).toMatchObject({ source: "standard", fellBack: false });
    expect(activeRange(m, "standard").other?.raw).toBe("4.0–5.0 mmol/L");
    expect(activeRange(m, "biohacker")).toMatchObject({ source: "biohacker", fellBack: false });
    expect(activeRange(m, "biohacker").other?.raw).toBe("<5.0 mmol/L");
  });

  it("falls back to standard, and says so, when there is no biohacker target", () => {
    const m = marker("<16 RU/mL (negative)", "N/A (must be negative)");
    const a = activeRange(m, "biohacker");
    expect(a).toMatchObject({ source: "standard", fellBack: true, other: undefined });
    expect(a.range.raw).toBe("<16 RU/mL (negative)");
    expect(activeRange(m, "standard").fellBack).toBe(false);
  });

  it("latestStatus follows the mode", () => {
    const m = marker("<1.0 g/L", "<0.65 g/L", [1.28, 0.71]);
    expect(latestStatus(m, "standard")).toBe("normal");
    expect(latestStatus(m, "biohacker")).toBe("high");
    expect(latestStatus(marker("<1", "<1"), "standard")).toBe("unknown");
  });
});
