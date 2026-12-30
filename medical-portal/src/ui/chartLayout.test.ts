import { describe, expect, it } from "vitest";
import { toMarker, addMarker, emptyWorkbook, setResults } from "../lib/edit";
import { history } from "../lib/history";
import { layout } from "./chartLayout";

function points(standard: string, values: [string, string][]) {
  let wb = addMarker(emptyWorkbook(), "Blood", { nameEn: "X", nameUa: "", category: "", standard, biohacker: "" });
  for (const [d, text] of values) wb = setResults(wb, "Blood", new Date(`${d}T00:00`), [{ marker: 0, text }]);
  const m = wb.data[0].markers[0];
  return { p: history(m, "standard"), range: m.standard };
}
const box = { width: 360, height: 260 };

describe("history chart layout", () => {
  it("keeps every dot and label inside, with more to the right later", () => {
    const { p, range } = points("3–5 mmol/L", [["2023-01-01", "2.9"], ["2023-02-01", "3"], ["2024-01-01", "4"], ["2025-01-01", "9.5"]]);
    const l = layout(p, range, [new Date(2023, 5, 1), new Date(2030, 0, 1)], box);
    for (const d of l.dots) {
      expect(d.x).toBeGreaterThanOrEqual(20);
      expect(d.x).toBeLessThanOrEqual(box.width - 20);
      expect(d.y).toBeGreaterThan(l.top);
      expect(d.y).toBeLessThan(l.bottom);
      if (d.text !== null) expect(d.text).toBeLessThan(l.bottom);
    }
    expect(l.dots.map((d) => d.dated)).toEqual([true, false, true, true]);
    expect(l.high!).toBeLessThan(l.low!);
    expect(l.events).toHaveLength(1);
  });
  it("puts a single result in the middle", () => {
    const { p, range } = points("≤5", [["2025-01-01", "4"]]);
    const l = layout(p, range, [], box);
    expect(l.dots[0].x).toBe(180);
    expect(l.low).toBeNull();
    expect(l.band![1]).toBe(l.bottom);
  });
  it("draws nothing for words and survives a flat line at zero", () => {
    expect(layout(points("Negative", [["2025-01-01", "negative"]]).p, toMarker({ nameEn: "x", nameUa: "", category: "", standard: "", biohacker: "" }, "").standard, [], box).dots).toEqual([]);
    const flat = points("", [["2024-01-01", "0"], ["2025-01-01", "0"]]);
    const l = layout(flat.p, flat.range, [], box);
    expect(l.dots.every((d) => Number.isFinite(d.y))).toBe(true);
    expect(l.band).toBeNull();
  });
});
