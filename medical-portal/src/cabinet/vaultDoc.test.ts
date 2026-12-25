import { describe, expect, it } from "vitest";
import { comparable } from "../lib/comparable";
import { setResults } from "../lib/edit";
import { parseReferenceRange } from "../lib/parseReferenceRange";
import { parseValue } from "../lib/parseValue";
import { buildRows } from "../lib/rows";
import type { Marker, ParsedWorkbook } from "../types";
import { clashes, combine, emptyDoc, getWorkbook, identified, mergeDocs, putWorkbook, removeProfile, sameDoc, type VaultDoc } from "./vaultDoc";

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
    const fix = (d: VaultDoc, raw: string, at: number) => putWorkbook(d, "p", "Я", setResults(getWorkbook(d, "p")!, "Blood", new Date(2024, 1, 1), [{ marker: 0, text: raw }]), at);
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

describe("several results of one test and day", () => {
  const D = new Date(2024, 1, 1);
  const enter = (d: VaultDoc, at: number, ...raw: string[]) => {
    const wb = getWorkbook(d, "p")!;
    const m = wb.data[0].markers[0];
    return putWorkbook(d, "p", "Я", book({ ...m, measurements: [...m.measurements, ...raw.map((r) => ({ date: D, raw: r, value: parseValue(r) }))] }), at);
  };
  const values = (d: VaultDoc) => getWorkbook(d, "p")!.data[0].markers[0].measurements.map((x) => x.raw);
  const nth = (d: VaultDoc, raw: string) => values(d).indexOf(raw);
  /** Corrects a result, or deletes it (""). */
  const fix = (d: VaultDoc, at: number, raw: string, to: string) => putWorkbook(d, "p", "Я", setResults(getWorkbook(d, "p")!, "Blood", D, [{ marker: 0, text: to, nth: nth(d, raw) }]), at);
  const none = with_(2, mk("ALT", "<41 U/L", "", {}));
  const all = (a: VaultDoc, b: VaultDoc) => {
    const m = mergeDocs(a, b);
    expect(sameDoc(m, mergeDocs(b, a))).toBe(true);
    return values(m);
  };

  it("deleting one never takes another device's result with it", () => {
    expect(all(fix(enter(none, 10, "111"), 40, "111", ""), enter(none, 20, "222"))).toEqual(["222"]);
    const both = mergeDocs(enter(none, 10, "111"), enter(none, 20, "222"));
    expect(all(fix(enter(none, 10, "111"), 40, "111", ""), both)).toEqual(["222"]);
    const again = fix(enter(none, 10, "111"), 20, "111", "");
    expect(all(enter(again, 30, "115"), enter(again, 31, "222")).sort()).toEqual(["115", "222"]);
  });
  it("corrections and deletions meet the result they are about", () => {
    const two = enter(none, 10, "111", "222");
    expect(values(two)).toEqual(["111", "222"]);
    expect(all(fix(two, 20, "111", ""), fix(two, 30, "111", "115"))).toEqual(["115", "222"]);
    expect(all(fix(two, 20, "111", ""), fix(two, 21, "222", ""))).toEqual([]);
    expect(all(fix(two, 20, "111", ""), fix(two, 21, "222", "225"))).toEqual(["225"]);
    expect(all(fix(enter(none, 10, "111"), 30, "111", "115"), mergeDocs(enter(none, 10, "111"), enter(none, 20, "222")))).toEqual(["115", "222"]);
    // One file opened on both.
    expect(all(fix(enter(none, 10, "30"), 30, "30", "33"), enter(none, 40, "31"))).toEqual(["33", "31"]);
    const file = (at: number, d = none) => putWorkbook(d, "p", "Я", combine(getWorkbook(d, "p")!, identified(book(mk("ALT", "<41 U/L", "", { "2024-02-01": "30" })))), at);
    expect(all(fix(file(10), 30, "30", "33"), file(20))).toEqual(["33"]);
    expect(all(fix(file(10), 30, "30", ""), file(20))).toEqual([]);
    // Added again after it was deleted.
    expect(values(file(50, fix(file(10), 30, "30", "")))).toEqual(["30"]);
  });
  it("deleting a file added by mistake leaves equal results of another file", () => {
    const urine = (...v: string[]) => identified(book(...["Protein", "Glucose", "Ketones", "pH"].map((n, i) => mk(n, "", "", { "2024-06-01": v[i] }))));
    const mine = putWorkbook(base, "p", "Я", urine("negative", "negative", "negative", "6"), 10);
    const wrong = putWorkbook(base, "p", "Я", urine("negative", "negative", "trace", "6"), 20);
    const empty = getWorkbook(wrong, "p")!;
    const deleted = putWorkbook(wrong, "p", "Я", { ...empty, data: [{ ...empty.data[0], markers: empty.data[0].markers.map((m) => ({ ...m, measurements: [] })) }] }, 30);
    for (const d of [mergeDocs(mine, deleted), mergeDocs(deleted, mine)]) expect(getWorkbook(d, "p")!.data[0].markers.map((m) => m.measurements.map((x) => x.raw).join())).toEqual(["negative", "negative", "negative", "6"]);
  });
  it("a unit that became known doesn't undo a correction made elsewhere", () => {
    const old = with_(10, mk("ALT", "", "", { "2024-02-01": "52", "2024-03-01": "25" }));
    const phone = (to: string) => fix(old, 20, "52", to);
    const file = combine(getWorkbook(old, "p")!, identified(book(mk("ALT", "<41 U/L", "", { "2025-01-01": "30" }))));
    const computer = putWorkbook(old, "p", "Я", file, 40);
    expect(all(phone("22"), computer).map((x) => x.split(" ")[0])).toEqual(["22", "25", "30"]);
    expect(all(phone(""), computer).map((x) => x.split(" ")[0])).toEqual(["25", "30"]);
  });
  it("results shown apart stay where they are kept", () => {
    const both = mergeDocs(with_(10, mk("Hemoglobin", "", "", { "2024-01-01": "14.1" }), mk("ALT", "", "", {})), with_(20, mk("Hemoglobin", "135–175 g/L", "", { "2025-01-01": "145" }), mk("ALT", "", "", {})));
    const open = getWorkbook(both, "p")!;
    expect(open.data[0].markers.map((m) => m.measurements.map((x) => x.raw))).toEqual([["145"], ["14.1"], []]);
    expect(putWorkbook(both, "p", "Я", open, 30)).toEqual(both);
    const computer = putWorkbook(both, "p", "Я", { ...open, person: { sex: "female" } }, 40);
    const phone = putWorkbook(both, "p", "Я", setResults(open, "Blood", new Date(2024, 0, 1), [{ marker: 1, text: "14.7" }]), 30);
    expect(getWorkbook(mergeDocs(computer, phone), "p")!.data[0].markers.map((m) => m.measurements.map((x) => x.raw))).toEqual([["145"], ["14.7"], []]);
  });
  it("shows the same number once, and lets go of it at once", () => {
    const twice = mergeDocs(fix(enter(none, 10, "111"), 30, "111", "115"), enter(none, 20, "115"));
    expect(values(twice)).toEqual(["115"]);
    expect(values(fix(twice, 50, "115", ""))).toEqual([]);
    expect(values(fix(twice, 50, "115", "120"))).toEqual(["120"]);
    expect(putWorkbook(twice, "p", "Я", getWorkbook(twice, "p")!, 60)).toEqual(twice);
  });
  it("loses nothing and brings nothing back, whatever three devices do and in whatever order they meet", () => {
    let x = 7;
    const rnd = (n: number) => (x = (x * 48271) % 2147483647) % n;
    for (let run = 0; run < 300; run++) {
      const dev = [none, none, none];
      /** What became of every result ever entered: its last text and when it was changed. */
      const truth = new Map<number, { text: string; at: number }>();
      let next = 100;
      for (let step = 1; step <= 14; step++) {
        const i = rnd(3);
        const here = values(dev[i]);
        const at = 10 + step;
        const op = rnd(5);
        if (op < 2) {
          const n = next++;
          truth.set(n, { text: `${n}`, at });
          dev[i] = enter(dev[i], at, `${n}`);
        } else if (op < 4 && here.length) {
          const old = here[rnd(here.length)];
          const n = Math.floor(Number(old));
          const text = op === 2 ? "" : `${n}.${step}`;
          truth.set(n, { text, at });
          dev[i] = fix(dev[i], at, old, text);
        } else dev[i] = mergeDocs(dev[i], dev[rnd(3)]);
      }
      const [a, b, c] = dev;
      const m = mergeDocs(mergeDocs(a, b), c);
      expect(sameDoc(m, mergeDocs(a, mergeDocs(b, c)))).toBe(true);
      expect(sameDoc(m, mergeDocs(c, mergeDocs(b, a)))).toBe(true);
      expect(values(m).sort()).toEqual([...truth.values()].flatMap((v) => (v.text ? [v.text] : [])).sort());
    }
  });
  it("a file with one of the day's results brings nothing new", () => {
    const wb = getWorkbook(enter(none, 10, "222", "111"), "p")!;
    const file = (raw: string) => book(mk("ALT", "<41 U/L", "", { "2024-02-01": raw }));
    expect(clashes(wb, file("111")).n).toBe(0);
    expect(combine(wb, file("111")).data[0].markers[0].measurements.map((r) => r.raw)).toEqual(["222", "111"]);
    expect(clashes(wb, file("333")).n).toBe(1);
  });
});

describe("numbers that can be read in two ways", () => {
  it("stay doubtful whatever is added later", () => {
    const cabinet = book(mk("Glucose", "3,9–5,6 mmol/L", "", { "2024-01-01": "5,1" }));
    const unclear = (range: string) => book(mk("Ferritin", range, "", { "2025-01-01": "1,749" }));
    const dots = book(mk("TSH", "0.4–4.0 mIU/L", "", { "2025-02-01": "2.1" }));
    const stored = (wb: ParsedWorkbook, d = emptyDoc()) => getWorkbook(putWorkbook(d, "p", "Я", wb, 5), "p")!;
    // Two limits tell which number it is; one doesn't.
    for (const [range, want, text] of [["<400 ng/mL", "none", "1,749"], ["30–400 ng/mL", "high", "1749"]]) {
      expect(seen(unclear(range))[0][2]).toBe(want);
      const one = stored(combine(stored(cabinet), unclear(range)));
      expect(seen(one)[1]).toEqual(["Ferritin", text, want]);
      expect(seen(stored(combine(one, dots)))[1]).toEqual(["Ferritin", text, want]);
      expect(seen(joined(with_(10, ...cabinet.data[0].markers), with_(11, ...unclear(range).data[0].markers))).find((r) => r[0] === "Ferritin")![2]).toBe(want);
    }
  });
  it("keeps the other sheets of every file", () => {
    const info = (name: string, line: string): ParsedWorkbook => ({ ...book(), info: [{ name, lines: [line] }] });
    expect(combine(combine(info("Notes", "a"), info("Plan", "b")), info("Notes", "a")).info.map((s) => s.name)).toEqual(["Notes", "Plan"]);
    // A changed version of a sheet takes its place; another sheet of the same name doesn't.
    const notes = (...lines: string[]): ParsedWorkbook => ({ ...book(), info: [{ name: "Notes", lines }] });
    expect(combine(notes("a", "b"), notes("a", "b", "c")).info).toEqual([{ name: "Notes", lines: ["a", "b", "c"] }]);
    expect(combine(notes("a", "b"), notes("x", "y")).info).toHaveLength(2);
    expect(combine(notes("a", "b", "2023: iron"), notes("a", "b", "2024: allergy")).info).toEqual([{ name: "Notes", lines: ["a", "b", "2024: allergy", "2023: iron"] }]);
    expect(combine(notes("a", "b", "c"), notes("a", "b")).info[0].lines).toEqual(["a", "b", "c"]);
  });
});
