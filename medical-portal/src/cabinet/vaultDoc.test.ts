import { describe, expect, it } from "vitest";
import { comparable } from "../lib/comparable";
import { parseReferenceRange } from "../lib/parseReferenceRange";
import { parseValue } from "../lib/parseValue";
import { buildRows } from "../lib/rows";
import type { Marker, ParsedWorkbook } from "../types";
import { clashes, combine, emptyDoc, getWorkbook, mergeDocs, putWorkbook, removeProfile, sameDoc, type VaultDoc } from "./vaultDoc";

const mk = (en: string, std: string, bio: string, res: Record<string, string>): Marker => ({
  nameEn: en, nameUa: "", category: "c", standard: parseReferenceRange(std), biohacker: parseReferenceRange(bio),
  measurements: Object.entries(res).map(([d, raw]) => ({ date: new Date(`${d}T00:00`), raw, value: parseValue(raw) })),
});
const book = (...markers: Marker[]): ParsedWorkbook => ({ fileName: "", info: [], events: [], person: {}, data: [{ name: "Blood", categories: ["c"], dates: [], markers }] });
/** Each row as it's judged: results in time and the last verdict. */
const seen = (wb: ParsedWorkbook) => buildRows(comparable(wb), "standard").map((r) => [r.marker.nameEn, r.marker.measurements.map((m) => m.raw).join(" "), r.verdict.tone]);
const base = putWorkbook(emptyDoc(), "p", "Я", book(), 1);
const with_ = (at: number, ...m: Marker[]) => putWorkbook(base, "p", "Я", book(...m), at);
const joined = (a: VaultDoc, b: VaultDoc) => getWorkbook(mergeDocs(a, b), "p")!;

describe("adding a file in other units", () => {
  it("judges both in the unit of the range that is kept", () => {
    const old = book(mk("ApoB", "N/A", "<80 mg/dL", { "2024-01-01": "75" }));
    const add = book(mk("ApoB", "<1.0 g/L", "", { "2025-01-01": "0.9" }));
    for (const wb of [combine(old, add), getWorkbook(putWorkbook(emptyDoc(), "p", "", combine(old, add), 1), "p")!]) expect(seen(wb)).toEqual([["ApoB", "0.75 0.9", "ok"]]);
  });
  it("reads 1,050 as its own file means it", () => {
    const old = book(mk("Fibrinogen", "2.0–4.0 g/L", "", { "2024-01-01": "3.1" }));
    const add = book(mk("Fibrinogen", "200–400 mg/dL", "", { "2025-01-01": "1,050" }), mk("X", "0.1–0.9", "", { "2025-01-01": "0.5" }));
    expect(seen(combine(old, add))[0]).toEqual(["Fibrinogen", "3.1 10.5", "high"]);
    const commas = book(mk("Glucose", "3,9–5,6 mmol/L", "", { "2024-01-01": "5,1" }), mk("Density", "1,005–1,030", "", { "2024-01-01": "1,018" }));
    const dots = book(mk("Glucose", "3.9–5.6 mmol/L", "", { "2025-01-01": "5.2" }), mk("Density", "", "", { "2025-01-01": "1.020" }), mk("B12", "200–1,100 pg/mL", "", { "2025-01-01": "1,050" }));
    expect(seen(combine(commas, dots)).map((r) => r[2])).toEqual(["ok", "ok", "ok"]);
  });
  it("doesn't judge results of an unknown unit by an adopted range", () => {
    const old = book(mk("Hemoglobin", "", "", { "2024-01-01": "14.1" }), mk("Vitamin D, 25-OH", "", "", { "2024-01-01": "35" }));
    const add = book(mk("Hemoglobin", "135–175 g/L", "", { "2025-01-01": "141" }), mk("Vitamin D, 25-OH", ">75 nmol/L", "", { "2025-01-01": "80" }));
    expect(seen(combine(old, add)).map((r) => r.slice(1))).toEqual([["14.1", "none"], ["35", "none"], ["141", "ok"], ["80", "ok"]]);
    // The same numbers in a plausible size stay one history.
    const same = book(mk("Hemoglobin", "", "", { "2024-01-01": "139" }));
    expect(seen(combine(same, add))[0].slice(1)).toEqual(["139 141", "ok"]);
  });
  it("finds the same results in both", () => {
    const old = book(mk("Hemoglobin", "135–175 g/L", "", { "2024-01-01": "141" }));
    const add = book(mk("Hemoglobin", "13.5–17.5 g/dL", "", { "2024-01-01": "14.1" }));
    expect(clashes(old, add).n).toBe(0);
    expect(seen(combine(old, add))).toEqual([["Hemoglobin", "141", "ok"]]);
  });
});

describe("merging two devices", () => {
  it("converts a test that each of them added in its own unit", () => {
    const a = with_(10, mk("Hemoglobin", "135–175 g/L", "", { "2024-01-01": "141" }));
    const b = with_(20, mk("Hemoglobin", "13.5–17.5 g/dL", "", { "2025-01-01": "14.5" }));
    expect(seen(joined(a, b))).toEqual([["Hemoglobin", "14.1 14.5", "ok"]]);
    const bare = with_(30, mk("Hemoglobin", "", "", { "2025-01-01": "14.5" }));
    expect(seen(joined(with_(40, mk("Hemoglobin", "135–175 g/L", "", { "2024-01-01": "141" })), bare)).map((r) => r.slice(1))).toEqual([["141", "ok"], ["14.5", "none"]]);
  });
  it("keeps both results entered separately for one test and day", () => {
    const [a, b] = ["111", "222"].map((v, i) => with_(10 + i, mk("ALT", "<41 U/L", "", { "2024-02-01": v })));
    const m = mergeDocs(a, b);
    expect(getWorkbook(m, "p")!.data[0].markers[0].measurements.map((x) => x.raw).sort()).toEqual(["111", "222"]);
    for (const again of [mergeDocs(b, a), mergeDocs(m, a), mergeDocs(b, m), mergeDocs(m, m)]) expect(sameDoc(again, m)).toBe(true);
    // Deleting one of them is final, although a device that still has it joins again.
    const wb = getWorkbook(m, "p")!;
    const one = putWorkbook(m, "p", "Я", { ...wb, data: wb.data.map((s) => ({ ...s, markers: s.markers.map((x) => ({ ...x, measurements: x.measurements.filter((y) => y.raw === "222") })) })) }, 50);
    expect(getWorkbook(mergeDocs(one, a), "p")!.data[0].markers[0].measurements.map((x) => x.raw)).toEqual(["222"]);
  });
  it("lets the later correction of one result win", () => {
    const first = with_(10, mk("ALT", "", "", { "2024-02-01": "111" }));
    const fix = (d: VaultDoc, raw: string, at: number) => putWorkbook(d, "p", "Я", book(mk("ALT", "", "", { "2024-02-01": raw })), at);
    expect(seen(joined(fix(first, "11", 20), fix(first, "12", 30)))).toEqual([["ALT", "12", "none"]]);
  });
  it("lets a deletion of a person win over a later rename, and leaves nothing of them", () => {
    const old = with_(10, mk("ALT", "", "", { "2024-02-01": "30" }));
    const gone = mergeDocs(putWorkbook(old, "p", "Марія", getWorkbook(old, "p")!, 30), removeProfile(old, "p"));
    expect(getWorkbook(gone, "p")).toBeNull();
    expect(JSON.stringify(gone)).not.toContain("alt");
  });
  it("gives the same whichever side is first, however often it's repeated", () => {
    let x = 3;
    const rnd = (n: number) => (x = (x * 48271) % 2147483647) % n;
    const start = with_(1, mk("A", "", "", { "2024-01-01": "1" }), mk("B", "", "", { "2024-01-01": "2" }));
    const change = (d: VaultDoc) => {
      for (let i = 0; i < 3; i++) {
        const w = getWorkbook(d, "p");
        const r = rnd(9);
        if (!w) return d;
        d = r === 0 ? removeProfile(d, "p") : putWorkbook(d, "p", `n${rnd(2)}`, book(mk("A", "", rnd(2) ? "<5 g/L" : "<1 g/dL", { [`2024-01-0${1 + rnd(4)}`]: String(rnd(9)) }), mk("B", "", "", {})), 2 + rnd(6));
      }
      return d;
    };
    for (let k = 0; k < 400; k++) {
      const [a, b] = [change(start), change(start)];
      const m = mergeDocs(a, b);
      expect(sameDoc(m, mergeDocs(b, a))).toBe(true);
      expect(sameDoc(m, mergeDocs(m, a)) && sameDoc(m, mergeDocs(b, m))).toBe(true);
    }
  });
});
