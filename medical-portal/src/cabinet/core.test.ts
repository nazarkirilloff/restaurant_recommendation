import { readFileSync } from "node:fs";
import { argon2id } from "@noble/hashes/argon2.js";
import { beforeAll, describe, expect, it } from "vitest";
import { setResults } from "../lib/edit";
import { parseBytes } from "../lib/parseFile";
import type { ParsedWorkbook } from "../types";
import * as C from "./crypto";
import { clashes, combine, emptyDoc, getWorkbook, mergeDocs, newPersonId, profiles, putWorkbook, readDoc, removeProfile, renameProfile, sameDoc } from "./vaultDoc";

const run: C.RunKdf = async ({ secret, salt, ...o }) => argon2id(secret, salt, o) as C.Bytes;
beforeAll(() => {
  Object.assign(C.KDF.password, { m: 64, t: 1 });
  Object.assign(C.KDF.login, { m: 64, t: 1 });
});

describe("cabinet encryption", () => {
  it("opens the vault with the password and with the recovery key, and with nothing else", async () => {
    const pw = await C.fromPassword("Olena", "correct horse battery", run);
    const text = C.newRecoveryKey();
    const rec = await C.fromRecoveryKey(pw.id, C.readRecoveryKey(text)!);
    const raw = C.newVaultKey();
    const [a, b] = [await C.wrapKey(pw, raw), await C.wrapKey(rec, raw)];
    expect(await C.unwrapKey(pw, a)).toEqual(raw);
    expect(await C.unwrapKey(rec, b)).toEqual(raw);
    expect(await C.unwrapKey(rec, a)).toBeNull();
    expect(await C.unwrapKey(await C.fromPassword("olena", "correct horse batterz", run), a)).toBeNull();
    expect((await C.fromPassword("  OLENA ", "correct horse battery", run)).auth).toBe(pw.auth);
    // Two people with one password have nothing in common.
    expect((await C.fromPassword("taras", "correct horse battery", run)).auth).not.toBe(pw.auth);
    expect(new Set([pw.auth, rec.auth, a, b]).size).toBe(4);
  });

  it("reads a recovery key typed carelessly and refuses a wrong one", () => {
    for (let i = 0; i < 50; i++) {
      const k = C.newRecoveryKey();
      expect(k).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
      const careless = k.toLowerCase().replaceAll("-", " ").replaceAll("0", "o").replaceAll("1", "l");
      expect(C.readRecoveryKey(careless)).toEqual(C.readRecoveryKey(k));
    }
    expect(C.readRecoveryKey("7K2M")).toBeNull();
    expect(C.readRecoveryKey("U".repeat(32))).toBeNull();
  });

  it("binds the vault to its account and revision and detects any change", async () => {
    const key = await C.usable(C.newVaultKey());
    const sealed = await C.sealDoc(key, "aa", 7, { hello: "світ" });
    expect(await C.openDoc(key, "aa", 7, sealed)).toEqual({ hello: "світ" });
    expect(await C.openDoc(key, "aa", 6, sealed)).toBeNull();
    expect(await C.openDoc(key, "bb", 7, sealed)).toBeNull();
    const bytes = C.fromBase64(sealed);
    bytes[40] ^= 1;
    expect(await C.openDoc(key, "aa", 7, C.toBase64(bytes))).toBeNull();
    // Size says little: a small edit doesn't change it.
    expect((await C.sealDoc(key, "aa", 7, { hello: "світ, привіт" })).length).toBe(sealed.length);
    expect(await C.sealDoc(key, "aa", 7, { hello: "світ" })).not.toBe(sealed);
  });
});

function sample(name = "realistic_lab_results.xlsx"): ParsedWorkbook {
  const b = readFileSync(new URL(`../../fixtures/${name}`, import.meta.url));
  const r = parseBytes(name, b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer);
  if (!r.ok) throw new Error(r.message);
  return r.workbook;
}
/** Without what the cabinet notes beside each result. */
const plain = (wb: ParsedWorkbook | null) => ({
  ...wb,
  fileName: "",
  data: wb?.data.map((s) => ({ ...s, markers: s.markers.map((m) => ({ ...m, measurements: m.measurements.map(({ id: _, comma: __, ...x }) => x) })) })),
});

describe("cabinet contents", () => {
  it.each(["sample_lab_results.xlsx", "realistic_lab_results.xlsx"])("keeps everything in %s", (file) => {
    const wb = sample(file);
    const doc = JSON.parse(JSON.stringify(putWorkbook(emptyDoc(), "p", "Я", wb, 5)));
    expect(readDoc(doc)).not.toBeNull();
    expect(plain(getWorkbook(doc, "p"))).toEqual(plain(wb));
    // Saving the same thing again changes nothing.
    expect(putWorkbook(doc, "p", "Я", getWorkbook(doc, "p"), 9)).toEqual(doc);
  });

  it("merges changes from two devices in any order, and deletions stay deleted", () => {
    const wb = sample("sample_lab_results.xlsx");
    const sheet = wb.data[0].name;
    const base = putWorkbook(emptyDoc(), "p", "Я", wb, 1);
    const day = wb.data[0].dates[0];
    const [i, j] = wb.data[0].markers.flatMap((m, n) => (m.measurements.some((x) => +x.date === +day) ? [n] : []));
    const open = getWorkbook(base, "p")!;
    const phone = putWorkbook(base, "p", "Я", setResults(open, sheet, day, [{ marker: i, text: "9,99" }]), 100);
    const laptop = putWorkbook(base, "p", "Я", setResults(open, sheet, day, [{ marker: j, text: "" }]), 90);
    const m = mergeDocs(phone, laptop);
    expect(sameDoc(m, mergeDocs(laptop, phone))).toBe(true);
    expect(sameDoc(m, mergeDocs(m, base))).toBe(true);
    const out = getWorkbook(m, "p")!.data[0].markers;
    expect(out[i].measurements.find((x) => +x.date === +day)?.raw).toBe("9,99");
    expect(out[j].measurements.some((x) => +x.date === +day)).toBe(false);
  });

  it("keeps people apart and leaves no trace of a removed one", () => {
    const wb = sample("sample_lab_results.xlsx");
    let doc = putWorkbook(emptyDoc(), "p1", "Я", wb, 1);
    doc = putWorkbook(doc, "p10", "Мама", wb, 2);
    expect(profiles(doc).map((p) => p.name)).toEqual(["Я", "Мама"]);
    doc = putWorkbook(doc, "p1", "", null, 3);
    expect(profiles(doc).map((p) => p.name)).toEqual(["Мама"]);
    expect(plain(getWorkbook(doc, "p10"))).toEqual(plain(wb));
    const left = Object.entries({ ...doc.people, ...doc.markers, ...doc.results, ...doc.events }).filter(([k]) => /^p1(\/|$)/.test(k));
    expect(left.every(([, v]) => "x" in v && Object.keys(v).length === 2)).toBe(true);
  });

  it("adds a new file to earlier results without losing any", () => {
    const wb = sample("sample_lab_results.xlsx");
    const s = wb.data[0];
    const last = s.dates[s.dates.length - 1];
    const cut = (keep: (d: Date) => boolean): ParsedWorkbook => ({
      ...wb,
      data: wb.data.map((x) => ({ ...x, markers: x.markers.map((m) => ({ ...m, measurements: m.measurements.filter((r) => keep(r.date)) })) })),
    });
    const both = combine(cut((d) => +d !== +last), cut((d) => +d === +last));
    expect(both).toEqual({ ...wb });
    expect(combine(wb, wb)).toEqual({ ...wb });
  });

  it("finds results that differ and takes the side that was chosen", () => {
    const wb = sample("sample_lab_results.xlsx");
    const s = wb.data[0];
    const day = s.dates[s.dates.length - 1];
    const i = s.markers.findIndex((m) => m.measurements.some((x) => +x.date === +day));
    const other = setResults(wb, s.name, day, [{ marker: i, text: "9,99" }]);
    const at = (w: ParsedWorkbook) => w.data[0].markers[i].measurements.find((x) => +x.date === +day)!.raw;
    expect(clashes(wb, wb)).toEqual({ n: 0, dates: [] });
    expect(clashes(wb, other)).toEqual({ n: 1, dates: [day] });
    // "4,74" and "4.74" are the same result.
    expect(clashes(wb, setResults(wb, s.name, day, [{ marker: i, text: at(wb).replace(".", ",") }])).n).toBe(0);
    expect(at(combine(wb, other))).toBe("9,99");
    expect(at(combine(wb, other, "old"))).toBe(at(wb));
  });

  it("renames and removes profiles, and keeps them in the order they were made", () => {
    const wb = sample("sample_lab_results.xlsx");
    const [me, mum] = [newPersonId(1_800_000_000_000), newPersonId(1_800_000_000_001)];
    let doc = putWorkbook(putWorkbook(emptyDoc(), mum, "Мама", wb, 1), me, "Я", wb, 2);
    expect(profiles(doc).map((p) => p.name)).toEqual(["Я", "Мама"]);
    doc = renameProfile(doc, me, "Олена");
    expect(profiles(doc).map((p) => p.name)).toEqual(["Олена", "Мама"]);
    expect(plain(getWorkbook(doc, me))).toEqual(plain(wb));
    doc = removeProfile(doc, me);
    expect(profiles(doc).map((p) => p.name)).toEqual(["Мама"]);
    expect(getWorkbook(doc, me)).toBeNull();
  });

  it("refuses a format it doesn't know", () => {
    expect(readDoc({ ...emptyDoc(), v: 2 })).toBeNull();
    expect(readDoc({ v: 1 })).toBeNull();
    expect(readDoc(null)).toBeNull();
  });
});
