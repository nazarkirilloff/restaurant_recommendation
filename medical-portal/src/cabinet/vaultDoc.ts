// What the cabinet stores, before encryption: small items, each with the time
// it last changed. Two devices that changed the cabinet separately are merged
// item by item: the later change of one thing wins, and different results
// entered for one test and day are all kept.
// A deleted item leaves a marker without content, so it doesn't come back.
import type { DataSheet, HealthEvent, InfoSheet, Marker, Measurement, ParsedWorkbook, Person, Reading } from "../types";
import { isoDay } from "../lib/dates";
import { type Comma, brought, commaOf, doubtful, factorBetween, inUnit, likelyIn, withCommas, withUnit } from "../lib/comparable";
import { markerKey } from "../lib/markerKey";
import { parseReferenceRange, rangeUnit } from "../lib/parseReferenceRange";
import { parseValue } from "../lib/parseValue";
import { toMarker } from "../lib/edit";

interface Stamp {
  /** When it last changed, ms. */
  u: number;
}
type Gone = Stamp & { x: 1 };
type Item<T> = (Stamp & T) | Gone;
type Items<T> = Record<string, Item<T>>;

interface PersonData {
  name: string;
}
interface FactsData {
  sex?: Person["sex"];
  birthYear?: number;
}
interface FileData {
  sheets: string[];
  info: InfoSheet[];
}
interface MarkerData {
  sheet: string;
  en: string;
  ua: string;
  cat: string;
  std: string;
  bio: string;
  /** How its file meant "1,100" in these ranges. */
  qs?: Reading;
  qb?: Reading;
  /** Position in the sheet. */
  o: number;
}
interface ResultData {
  r: string;
  /** The marker's unit when it was saved ("" if it had none): another device may give the marker a range in another one. */
  n: string;
  /** When it was first entered: the order of results of one day. */
  c: number;
  /** How its file meant "1,100". */
  q?: Reading;
}
interface EventData {
  d: string;
  t: string;
}

export interface VaultDoc {
  v: 2;
  /** Keys of the first three: the person. Apart, so that a new name and a new birth year both survive a merge. */
  people: Items<PersonData>;
  facts: Items<FactsData>;
  files: Items<FileData>;
  /** Keys: `${person}/${sheet}/${marker}/${n}`; n tells rows of one name apart. */
  markers: Items<MarkerData>;
  /**
   * Keys: `${marker key}@${day}#${id}`. The id is made when the result is first entered (see
   * `identified`) and stays when it's corrected. So one file opened on two devices is stored once,
   * different results of one day never replace each other, and a correction or a deletion always
   * meets the result it is about.
   */
  results: Items<ResultData>;
  /** Keys: `${person}/${id}`. */
  events: Items<EventData>;
  /** About the cabinet itself. "key": the person confirmed that the recovery key is saved. */
  notes: Items<{ ok: true }>;
}
const TABLES = ["people", "facts", "files", "markers", "results", "events", "notes"] as const;

export const emptyDoc = (): VaultDoc => ({ v: 2, people: {}, facts: {}, files: {}, markers: {}, results: {}, events: {}, notes: {} });

const live = <T,>(i: Item<T> | undefined): i is Stamp & T => !!i && !("x" in i);
const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** Accepts only what this version writes; a newer format must not be half-read and then overwritten. */
export function readDoc(x: unknown): VaultDoc | null {
  if (!isRecord(x) || x.v !== 2) return null;
  for (const t of TABLES) {
    const table = x[t];
    if (!isRecord(table) || !Object.values(table).every((i) => isRecord(i) && typeof i.u === "number")) return null;
  }
  return x as unknown as VaultDoc;
}

/** The same result whichever side is `a`, however often it is repeated. */
export function mergeDocs(a: VaultDoc, b: VaultDoc): VaultDoc {
  const out = emptyDoc();
  for (const t of TABLES) {
    const x = a[t] as Items<object>;
    const y = b[t] as Items<object>;
    const merged: Items<object> = { ...x };
    for (const [k, i] of Object.entries(y)) {
      const j = Object.hasOwn(x, k) ? x[k] : undefined;
      // Deleting a person is final, even if another device renamed them later.
      const rank = (a: Item<object>) => (t === "people" && "x" in a ? Infinity : a.u);
      if (!j || rank(i) > rank(j) || (rank(i) === rank(j) && canonical(i) > canonical(j))) merged[k] = i;
    }
    if (t !== "people" && t !== "notes") {
      // Whatever a deleted person had goes without a trace, also what another device entered meanwhile.
      for (const k of Object.keys(merged)) {
        const id = k.split("/", 1)[0];
        const p = Object.hasOwn(out.people, id) ? out.people[id] : undefined;
        if (p && "x" in p) delete merged[k];
      }
    }
    (out[t] as Items<object>) = merged;
  }
  return out;
}
const canonical = (i: object) => JSON.stringify(Object.entries(i).sort(([a], [b]) => (a < b ? -1 : 1)));
export const sameDoc = (a: VaultDoc, b: VaultDoc) =>
  TABLES.every((t) => {
    const x = a[t] as Items<object>;
    const y = b[t] as Items<object>;
    const k = Object.keys(x);
    return k.length === Object.keys(y).length && k.every((n) => Object.hasOwn(y, n) && (x[n] === y[n] || canonical(x[n]) === canonical(y[n])));
  });

export interface Profile {
  id: string;
  name: string;
}
/** Ids sort by the time they were made, so the first profile stays the first on every device. */
export const newPersonId = (now = Date.now()) => now.toString(36).padStart(9, "0") + crypto.randomUUID().slice(0, 4);

export const profiles = (doc: VaultDoc): Profile[] =>
  Object.entries(doc.people).flatMap(([id, p]) => (live(p) ? [{ id, name: p.name }] : [])).sort((a, b) => (a.id < b.id ? -1 : 1));

// --- workbook ⇄ items ------------------------------------------------------------
const isApart = (m: Marker) => !!m.apart && m.standard.kind === "none" && m.biohacker.kind === "none";
function markerIds(person: string, sheet: DataSheet): string[] {
  const seen = new Map<string, number>();
  return sheet.markers.map((m) => {
    const base = `${person}/${sheet.name}/${markerKey(m.nameEn || m.nameUa)}`;
    const n = seen.get(base) ?? 0;
    // Shown apart from the marker above it, but kept with it.
    if (isApart(m) && n > 0) return `${base}/${n - 1}`;
    seen.set(base, n + 1);
    return `${base}/${n}`;
  });
}
/**
 * Gives every new result its lasting id: its text and a mark of everything that came with it for
 * that day. One file opened on two devices gives the same ids, so it's stored once. "Negative" in
 * two different files gives different ones, so deleting one file's day leaves the other's results.
 * `salt` tells apart what was typed by hand at different times.
 */
export function identified(wb: ParsedWorkbook, salt = ""): ParsedWorkbook {
  const days = new Map<string, string[]>();
  for (const s of wb.data) {
    for (const m of s.markers) {
      for (const x of m.measurements) {
        if (x.id !== undefined) continue;
        const d = isoDay(x.date);
        days.set(d, [...(days.get(d) ?? []), `${markerKey(m.nameEn || m.nameUa)} ${x.raw}`]);
      }
    }
  }
  if (!days.size) return wb;
  const marks = new Map([...days].map(([d, all]) => [d, hash(`${salt} ${all.sort().join("\n")}`)]));
  const id = (x: Measurement) => {
    const text = x.raw.replace(/\s+/g, " ").trim();
    return `${/^[\p{L}\d.,<>≤≥+ -]{1,24}$/u.test(text) ? text : `*${hash(text)}`}.${marks.get(isoDay(x.date))}`;
  };
  return { ...wb, data: wb.data.map((s) => ({ ...s, markers: s.markers.map((m) => ({ ...m, measurements: m.measurements.map((x) => (x.id === undefined ? { ...x, id: id(x) } : x)) })) })) };
}
/** Where a marker's results are kept, in their order: `${day}#${id}`, each once. */
function resultIds(list: Measurement[]): string[] {
  const all = new Set(list.map((x) => `${isoDay(x.date)}#${x.id}`));
  const used = new Set<string>();
  return list.map((x) => {
    const own = `${isoDay(x.date)}#${x.id}`;
    let free = own;
    for (let n = 1; used.has(free) || (free !== own && all.has(free)); n++) free = `${own}~${n}`;
    used.add(free);
    return free;
  });
}
/** A short name for a long text (53 bits, cyrb53). */
function hash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
const RESULT_KEY = /^(.*)@(\d{4}-\d\d-\d\d)#([^@]*)$/s;
const eventId = (person: string, e: HealthEvent) => `${person}/${isoDay(e.date)} ${e.text}`;

function itemsOf(id: string, name: string, given: ParsedWorkbook, now: number) {
  const wb = identified(withCommas(given), String(now));
  const facts: FactsData = {};
  if (wb.person.sex) facts.sex = wb.person.sex;
  if (wb.person.birthYear) facts.birthYear = wb.person.birthYear;
  const want = {
    people: { [id]: { name } satisfies PersonData } as Record<string, object>,
    facts: { [id]: facts } as Record<string, object>,
    files: { [id]: { sheets: wb.data.map((s) => s.name), info: wb.info } satisfies FileData } as Record<string, object>,
    markers: {} as Record<string, object>,
    results: {} as Record<string, object>,
    events: {} as Record<string, object>,
  };
  for (const s of wb.data) {
    const ids = markerIds(id, s);
    let o = 0;
    s.markers.forEach((m, at) => {
      const key = ids[at];
      const data: MarkerData = {
        sheet: s.name,
        en: m.nameEn,
        ua: m.nameUa,
        cat: m.category,
        std: m.source?.standard ?? m.standard.raw,
        bio: m.source?.biohacker ?? m.biohacker.raw,
        o: o++,
        ...(m.comma?.standard !== undefined && { qs: m.comma.standard }),
        ...(m.comma?.biohacker !== undefined && { qb: m.comma.biohacker }),
      };
      if (Object.hasOwn(want.markers, key)) o--;
      else want.markers[key] = data;
      const own = resultIds(m.measurements);
      m.measurements.forEach((x, i) => {
        want.results[`${key}@${own[i]}`] = { r: x.raw, n: unitOf(m) ?? "", ...(x.comma !== undefined && doubtful(x.raw) && { q: x.comma }) } satisfies Omit<ResultData, "c">;
      });
    });
  }
  for (const e of wb.events) want.events[eventId(id, e)] = { d: isoDay(e.date), t: e.text } satisfies EventData;
  return want;
}
const twin = (key: string, r: ResultData) => `${key.slice(0, key.lastIndexOf("#"))}#${r.r} ${r.n}`;
/** A stored result with its unit written out. */
const shown = (r: ResultData, date: Date): Measurement => withUnit({ date, raw: r.r, value: parseValue(r.r) }, r.n);
/** The time for a change of `doc`: later than anything in it, even if this device's clock is behind the others. */
export const clock = (doc: VaultDoc, now = Date.now()) => TABLES.reduce((t, x) => Object.values(doc[x] as Items<object>).reduce((a, i) => Math.max(a, i.u + 1), t), now);
const belongs = (key: string, person: string) => key === person || key.startsWith(`${person}/`);

/** The document after one person's workbook became `wb` (null: the person was removed). */
export function putWorkbook(doc: VaultDoc, id: string, name: string, wb: ParsedWorkbook | null, now = Date.now()): VaultDoc {
  const want = wb && itemsOf(id, name, wb, now);
  const out = { ...doc };
  for (const t of TABLES) {
    if (t === "notes") continue;
    const have = doc[t] as Items<object>;
    if (!want && t !== "people") {
      (out[t] as Items<object>) = Object.fromEntries(Object.entries(have).filter(([k]) => !belongs(k, id)));
      continue;
    }
    const next: Items<object> = { ...have };
    const target = want?.[t] ?? {};
    let nth = 0;
    for (const [k, data] of Object.entries(target)) {
      const old = Object.hasOwn(have, k) ? have[k] : undefined;
      const was = t === "results" && live(old) ? (old as Stamp & ResultData) : undefined;
      // Shown with its own unit because the marker's is another one now: that isn't a change.
      if (was?.n && was.n !== (data as ResultData).n && shown(was, day("2000-01-01")).raw === (data as ResultData).r) continue;
      const full = t === "results" ? { ...data, c: was?.c ?? now + nth++ } : data;
      if (old && !("x" in old) && canonical({ ...full, u: 0 }) === canonical({ ...old, u: 0 })) continue;
      // Later than what it replaces, even if this device's clock is behind.
      // The marker's unit became known: that must not beat a correction made elsewhere meanwhile.
      const unitOnly = was && !was.n && canonical({ ...was, n: "" }) === canonical({ ...full, n: "", u: was.u });
      next[k] = { ...full, u: unitOnly ? was.u + 1 : Math.max(now, (old?.u ?? 0) + 1) };
    }
    const twins = new Set(t === "results" ? Object.entries(target).map(([k, r]) => twin(k, r as ResultData)) : []);
    for (const [k, old] of Object.entries(have)) {
      if (!belongs(k, id) || Object.hasOwn(target, k) || "x" in old) continue;
      // Not shown because it says the same as another result of that day: it goes when that one does.
      if (t === "results" && twins.has(twin(k, old as Stamp & ResultData))) continue;
      next[k] = { u: Math.max(now, old.u + 1), x: 1 };
    }
    (out[t] as Items<object>) = next;
  }
  return out;
}

/** Renames a person; their results stay as they are. */
export function renameProfile(doc: VaultDoc, id: string, name: string): VaultDoc {
  const wb = getWorkbook(doc, id);
  return wb ? putWorkbook(doc, id, name, wb) : doc;
}
export const keySaved = (doc: VaultDoc) => live(doc.notes.key);
export const noteKeySaved = (doc: VaultDoc, now = Date.now()): VaultDoc => ({ ...doc, notes: { ...doc.notes, key: { u: Math.max(now, (doc.notes.key?.u ?? 0) + 1), ok: true } } });
export const removeProfile = (doc: VaultDoc, id: string) => putWorkbook(doc, id, "", null);

const day = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};

/** One person's results as the workbook the rest of the portal works with; null if there is no such person. */
export function getWorkbook(doc: VaultDoc, id: string): ParsedWorkbook | null {
  const at = <T,>(items: Items<T>) => {
    const i = Object.hasOwn(items, id) ? items[id] : undefined;
    return live(i) ? i : null;
  };
  if (!at(doc.people)) return null;
  const facts = at(doc.facts);
  const about = at(doc.files);
  const results = new Map<string, { d: string; id: string; r: ResultData }[]>();
  for (const [k, r] of Object.entries(doc.results)) {
    if (!live(r) || !belongs(k, id)) continue;
    const [, marker, date, own] = RESULT_KEY.exec(k) ?? [];
    if (!marker) continue;
    const list = results.get(marker) ?? [];
    list.push({ d: date, id: own, r });
    results.set(marker, list);
  }
  const sheets = new Map<string, { o: number; k: string; m: Marker }[]>((about?.sheets ?? []).map((s) => [s, []]));
  for (const [k, m] of Object.entries(doc.markers)) {
    if (!live(m) || !belongs(k, id)) continue;
    const marker = toMarker({ nameEn: m.en, nameUa: m.ua, category: m.cat, standard: m.std, biohacker: m.bio }, m.sheet);
    const unit = unitOf(marker) ?? "";
    const range = rangeUnit(marker.standard) ? marker.standard : marker.biohacker;
    const strange: Measurement[] = [];
    if (m.qs !== undefined || m.qb !== undefined) marker.comma = { ...(m.qs !== undefined && { standard: m.qs }), ...(m.qb !== undefined && { biohacker: m.qb }) };
    const order = (a: { d: string; id: string; r: ResultData }, b: typeof a) => (a.d !== b.d ? (a.d < b.d ? -1 : 1) : a.r.c - b.r.c || (a.id < b.id ? -1 : 1));
    for (const { d, id, r } of (results.get(k) ?? []).sort(order)) {
      const x: Measurement = { date: day(d), raw: r.r, value: parseValue(r.r), id, ...(r.q !== undefined && { comma: r.q }) };
      if (x.value.kind === "empty") continue;
      const bare = unit && !r.n && !likelyIn(range, m.en, [x]);
      const row = bare ? strange : marker.measurements;
      const y = bare || r.n === unit ? x : withUnit(x, r.n);
      // Two devices that corrected to, or entered, the same number.
      if (!row.some((z) => +z.date === +y.date && sameResult(z, y, unit, m.en))) row.push(y);
    }
    if (!sheets.has(m.sheet)) sheets.set(m.sheet, []);
    sheets.get(m.sheet)!.push({ o: m.o, k, m: marker });
    // Entered without a unit, while another device gave the test a range in some unit: apart and without a verdict.
    if (strange.length) sheets.get(m.sheet)!.push({ o: m.o, k: `${k}~`, m: { ...marker, ...NO_RANGE, apart: true, measurements: strange } });
  }
  const data = [...sheets].map(([name, rows]): DataSheet => {
    const markers = rows.sort((a, b) => a.o - b.o || (a.k < b.k ? -1 : 1)).map((r) => r.m);
    const dates = new Map(markers.flatMap((m) => m.measurements.map((x) => [+x.date, x.date] as const)));
    return {
      name,
      markers,
      categories: [...new Set(markers.map((m) => m.category))],
      dates: [...dates.values()].sort((a, b) => +a - +b),
    };
  });
  const events = Object.entries(doc.events)
    .flatMap(([k, e]) => (live(e) && belongs(k, id) ? [{ date: day(e.d), text: e.t }] : []))
    .sort((a, b) => +a.date - +b.date);
  const person: Person = {};
  if (facts?.sex) person.sex = facts.sex;
  if (facts?.birthYear) person.birthYear = facts.birthYear;
  return { fileName: "analiznyk.xlsx", data, info: about?.info ?? [], events, person };
}

const NO_RANGE = { standard: parseReferenceRange(""), biohacker: parseReferenceRange(""), source: undefined };
const unitOf = (m: Marker) => rangeUnit(m.standard) ?? rangeUnit(m.biohacker);
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether results of both can stand in one row. Not if one of them has no unit and its numbers don't tell which it is. */
function together(a: Marker, b: Marker): boolean {
  const [ua, ub] = [unitOf(a), unitOf(b)];
  if (!ua === !ub) return true;
  const [bare, full] = ua ? [b, a] : [a, b];
  return likelyIn(rangeUnit(full.standard) ? full.standard : full.biohacker, full.nameEn, bare.measurements);
}

/**
 * Finds each new marker's place among the old ones. A marker that can't be
 * converted (cells and percent of one name) stays on its own: `at` is undefined.
 */
function pair(old: Marker[], add: Marker[]): { at: number | undefined; m: Marker }[] {
  const taken = new Set<number>();
  return add.map((m) => {
    const key = markerKey(m.nameEn || m.nameUa);
    const fits = old.flatMap((o, i) => {
      const k = taken.has(i) || markerKey(o.nameEn || o.nameUa) !== key ? null : factorBetween(unitOf(m), unitOf(o), m.nameEn);
      return k === null || !together(o, m) ? [] : [{ i, k, rank: (sameName(o.nameUa, m.nameUa) ? 0 : 2) + (k === 1 ? 0 : 1) }];
    });
    const best = fits.sort((a, b) => a.rank - b.rank || a.i - b.i)[0];
    if (!best) return { at: undefined, m };
    taken.add(best.i);
    return { at: best.i, m };
  });
}
/** A marker's results in another unit. */
const inUnitOf = (m: Marker, unit: string | undefined, comma: Comma): Measurement[] => {
  const k = factorBetween(unitOf(m), unit, m.nameEn) ?? 1;
  return m.measurements.map((x) => brought(x, k, unitOf(m), comma));
};
const sameText = (a: string, b: string) => a.replace(/\s+/g, "").replace(",", ".") === b.replace(/\s+/g, "").replace(",", ".");
/** The same number, whatever unit each is written in. */
function sameResult(a: Measurement, b: Measurement, unit: string | undefined, nameEn: string): boolean {
  if (sameText(a.raw, b.raw)) return a.comma === b.comma;
  if (doubtful(a.raw) || doubtful(b.raw)) return false;
  const [x, y] = [inUnit(a, unit, nameEn).value, inUnit(b, unit, nameEn).value];
  return x.kind === "operator" && y.kind === "operator" ? x.op === y.op && x.numeric === y.numeric : x.kind === "number" && y.kind === "number" && Number(x.numeric.toPrecision(4)) === Number(y.numeric.toPrecision(4));
}

/** A day's results of a file beside those already there: which of them differ from which, and which are new. */
function compareDays(mine: Measurement[], theirs: Measurement[], unit: string | undefined, nameEn: string): { differ: [Measurement, Measurement][]; fresh: Measurement[] } {
  const out: ReturnType<typeof compareDays> = { differ: [], fresh: [] };
  for (const d of new Set(theirs.map((x) => +x.date))) {
    const [a, b] = [mine, theirs].map((l) => l.filter((x) => +x.date === d));
    const same = (x: Measurement) => (y: Measurement) => sameResult(x, y, unit, nameEn);
    const left = a.filter((x) => !b.some(same(x)));
    b.filter((x) => !a.some(same(x))).forEach((x, i) => (left[i] ? out.differ.push([left[i], x]) : out.fresh.push(x)));
  }
  return out;
}
/**
 * A newly opened file added to what is already there: results of both are
 * kept; for the same test on the same day `prefer` decides.
 */
export function combine(before: ParsedWorkbook, added: ParsedWorkbook, prefer: "old" | "new" = "new"): ParsedWorkbook {
  const [old, add] = [withCommas(before), withCommas(added)];
  const commas = [commaOf(old), commaOf(add)];
  const data = old.data.map((s) => ({ ...s, markers: [...s.markers] }));
  for (const s of add.data) {
    let target = data.find((x) => sameName(x.name, s.name));
    if (!target) data.push((target = { ...s, markers: [] }));
    const { markers } = target;
    for (const { at, m } of pair([...markers], s.markers)) {
      if (at === undefined) {
        markers.push(m);
        continue;
      }
      const o = markers[at];
      const [std, bio] = [o.standard.kind === "none" ? m : o, o.biohacker.kind === "none" ? m : o];
      // The unit of the range that is kept, whichever file it comes from.
      const unit = rangeUnit(std.standard) ?? rangeUnit(bio.biohacker);
      const mine = inUnitOf(o, unit, commas[0]);
      const { differ, fresh } = compareDays(mine, inUnitOf(m, unit, commas[1]), unit, o.nameEn);
      const instead = new Map(prefer === "new" ? differ : []);
      const results = [...mine.map((x) => (instead.has(x) ? { ...instead.get(x)!, ...(x.id !== undefined && { id: x.id }) } : x)), ...fresh];
      const comma = { ...(std.comma?.standard !== undefined && { standard: std.comma.standard }), ...(bio.comma?.biohacker !== undefined && { biohacker: bio.comma.biohacker }) };
      const source = { ...(std.source?.standard && { standard: std.source.standard }), ...(bio.source?.biohacker && { biohacker: bio.source.biohacker }) };
      const { source: _, comma: __, apart: ___, ...rest } = o;
      markers[at] = {
        ...rest,
        nameUa: o.nameUa || m.nameUa,
        standard: std.standard,
        biohacker: bio.biohacker,
        ...(Object.keys(source).length > 0 && { source }),
        ...(Object.keys(comma).length > 0 && { comma }),
        measurements: results.sort((a, b) => +a.date - +b.date),
      };
    }
  }
  const events = new Map([...old.events, ...add.events].map((e) => [eventId("", e), e]));
  return {
    fileName: old.fileName,
    data: data.map((s) => ({
      ...s,
      categories: [...new Set(s.markers.map((m) => m.category))],
      dates: [...new Map(s.markers.flatMap((m) => m.measurements.map((x) => [+x.date, x.date] as const))).values()].sort((a, b) => +a - +b),
    })),
    info: joinInfo(old.info, add.info),
    events: [...events.values()].sort((a, b) => +a.date - +b.date),
    person: { ...add.person, ...old.person },
  };
}
/** The other sheets of both files; a newer version of a sheet takes the place of the older one, and lines only the older one had follow. */
function joinInfo(old: InfoSheet[], add: InfoSheet[]): InfoSheet[] {
  const out = [...old];
  const name = (s: InfoSheet) => s.name.replace(/ \(\d+\)$/, "").toLowerCase();
  for (const x of add) {
    if (out.some((y) => name(y) === name(x) && x.lines.every((l) => y.lines.includes(l)))) continue;
    const lines = new Set(x.lines);
    const at = out.findIndex((y) => name(y) === name(x) && y.lines.filter((l) => lines.has(l)).length * 2 >= Math.min(y.lines.length, x.lines.length));
    if (at < 0) out.push(x);
    else out[at] = { name: out[at].name, lines: [...x.lines, ...out[at].lines.filter((l) => !lines.has(l))] };
  }
  return out;
}
/** Whether two workbooks would be saved as the same thing. */
export const sameWorkbook = (a: ParsedWorkbook, b: ParsedWorkbook) => sameDoc(...([a, b].map((wb) => putWorkbook(emptyDoc(), "p", "", anonymous(wb), 1)) as [VaultDoc, VaultDoc]));
const anonymous = (wb: ParsedWorkbook): ParsedWorkbook => ({
  ...wb,
  data: wb.data.map((s) => ({ ...s, markers: s.markers.map((m) => ({ ...m, measurements: m.measurements.map(({ id: _, ...x }) => x) })) })),
});

/** Results that both have for the same test and day, with different values. */
export function clashes(before: ParsedWorkbook, added: ParsedWorkbook): { n: number; dates: Date[] } {
  const [old, add] = [withCommas(before), withCommas(added)];
  const commas = [commaOf(old), commaOf(add)];
  let n = 0;
  const dates = new Map<number, Date>();
  for (const s of add.data) {
    const target = old.data.find((x) => sameName(x.name, s.name));
    if (!target) continue;
    for (const { at, m } of pair(target.markers, s.markers)) {
      if (at === undefined) continue;
      const o = target.markers[at];
      const unit = unitOf(o) ?? unitOf(m);
      for (const [, x] of compareDays(o.measurements, inUnitOf(m, unit, commas[1]), unit, o.nameEn).differ) {
        n++;
        dates.set(+x.date, x.date);
      }
    }
  }
  return { n, dates: [...dates.values()].sort((a, b) => +a - +b) };
}
