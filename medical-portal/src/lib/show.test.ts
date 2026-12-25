import { describe, expect, it } from "vitest";
import { STRINGS } from "../i18n/strings";
import { parseReferenceRange } from "./parseReferenceRange";
import { showDate, showNumber, showRange, showUnit, showValue, showVerdict } from "./show";

describe("display in the interface language", () => {
  it("uses the language's decimal separator and leaves other text alone", () => {
    expect(showValue("4.26", "uk")).toBe("4,26");
    expect(showValue("0,42", "en")).toBe("0.42");
    expect(showValue("<9.0", "uk")).toBe("<9,0");
    expect(showValue("0.5 mmol/L (+)", "uk")).toBe("0.5 mmol/L (+)");
    expect(showValue("Not detected", "uk")).toBe("не виявлено");
    expect(showValue("не виявлено", "en")).toBe("not detected");
    expect(showValue("A (II)", "uk")).toBe("A (II)");
  });
  it("translates units both ways", () => {
    expect(showUnit("mmol/L", "uk")).toBe("ммоль/л");
    expect(showUnit("ммоль/л", "en")).toBe("mmol/L");
    expect(showUnit("mL/min/1.73 m²", "uk")).toBe("мл/хв/1,73 м²");
    expect(showUnit("×10⁹/L", "uk")).toBe("×10⁹/л");
    expect(showUnit("μU/mL", "uk")).toBe("мкОд/мл");
    expect(showUnit("S/CO", "uk")).toBe("S/CO");
    expect(showUnit(undefined, "uk")).toBe("");
  });
  it("says exactly whether the limit itself is in range", () => {
    const uk = (s: string) => showRange(parseReferenceRange(s), STRINGS.uk, "uk");
    expect(uk("<5.0 mmol/L")).toBe("менше 5");
    expect(uk("≤5.5")).toBe("до 5,5");
    expect(uk("≥75 nmol/L")).toBe("від 75");
    expect(uk(">1.0")).toBe("понад 1");
    expect(uk("3.9–5.6 mmol/L")).toBe("3,9–5,6");
    expect(uk("Not detected")).toBe("не виявлено");
  });
  it("words verdicts and dates", () => {
    const v = { tone: "high", percent: 42.3, soft: false } as const;
    expect(showVerdict(v, STRINGS.uk, "uk")).toBe("Вище норми на 42\u00a0%");
    expect(showVerdict({ ...v, percent: 0.2 }, STRINGS.uk, "uk")).toBe("Вище норми менш ніж на 1 %");
    expect(showVerdict(v, STRINGS.en, "en", { target: true })).toBe("42% above the target");
    expect(showDate(new Date(2026, 10, 22), STRINGS.uk)).toBe("22\u00a0лист.\u00a02026");
    expect(showNumber(0.1 + 0.2, "uk")).toBe("0,3");
    expect(showNumber(12345.6, "en")).toBe("12345.6");
  });
});
