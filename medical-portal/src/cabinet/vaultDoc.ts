// What the cabinet stores, before encryption: small items, each with the time
// it last changed. Two devices that changed the cabinet separately are merged
// item by item: the later change of one thing wins, and results entered
// separately for one test and day are both kept.
// A deleted item leaves a marker without content, so it doesn't come back.
import type { DataSheet, HealthEvent, InfoSheet, Marker, Measurement, ParsedWorkbook, Person } from "../types";
import { byDay, isoDay } from "../lib/dates";
import { type Comma, brought, commaOf, factorBetween, likelyIn, plainNumbers, withUnit } from "../lib/comparable";
import { markerKey } from "../lib/markerKey";
import { parseReferenceRange, rangeUnit } from "../lib/parseReferenceRange";
import { parseValue } from "../lib/parseValue";
import { toMarker } from "../lib/edit";

interface Stamp {
  /** When it last changed, ms. */
  u: number;
}
type Gone = Stamp & { x: 1; c?: number };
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
  /** Position in the sheet. */
  o: number;
}
interface ResultData {
  r: string;
  /** The marker's unit when it was saved ("" if it had none): another device may give the marker a range in another one. */
  n: string;
  /** When it was first entered. Differs between results that two devices entered separately. */
  c: number;
}
interface EventData {
  d: string;
  t: string;
}

export interface VaultDoc {
  v: 1;
  /** Keys of the first three: the person. Apart, so that a new name and a new birth year both survive a merge. */
  people: Items<PersonData>;
  facts: Items<FactsData>;
  files: Items<FileData>;
  /** Keys: `${person}/${sheet}/${marker}/${n}`; n tells rows of one name apart. */
  markers: Items<MarkerData>;
  /** Keys: `${marker key}@${day}`, with `#…` for further results of one day. */
  results: Items<ResultData>;
  /** Keys: `${person}/${id}`. */
  events: Items<EventData>;
  /** About the cabinet itself. "key": the person confirmed that the recovery key is saved. */
  notes: Items<{ ok: true }>;
}
const TABLES = ["people", "facts", "files", "markers", "results", "events", "notes"] as const;

export const emptyDoc = (): VaultDoc => ({ v: 1, people: {}, facts: {}, files: {}, markers: {}, results: {}, events: {}, notes: {} });

const live = <T,>(i: Item<T> | undefined): i is Stamp & T => !!i && !("x" in i);
const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** Accepts only what this version writes; a newer format must not be half-read and then overwritten. */
export function readDoc(x: unknown): VaultDoc | null {
  if (!isRecord(x) || x.v !== 1) return null;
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
      const [won, lost] = !j || rank(i) > rank(j) || (rank(i) === rank(j) && canonical(i) > canonical(j)) ? [i, j] : [j, i];
      merged[k] = won;
      if (t === "results" && lost && apart(won as Item<ResultData>, lost as Item<ResultData>)) {
        // Always the same key for the same result, so repeating the merge changes nothing.
        const extra = `${k}#c${(lost as Stamp & ResultData).c.toString(36)}`;
        const there = Object.hasOwn(merged, extra) ? merged[extra] : Object.hasOwn(y, extra) ? y[extra] : undefined;
        if (!there || lost.u > there.u) merged[extra] = lost;
      }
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
/** Two results that were entered separately and differ, rather than one that was corrected. */
const apart = (a: Item<ResultData>, b: Item<ResultData>) => live(a) && live(b) && a.c !== b.c && (a.r !== b.r || a.n !== b.n);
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
function markerIds(person: string, sheet: DataSheet): string[] {
  const seen = new Map<string, number>();
  return sheet.markers.map((m) => {
    const base = `${person}/${sheet.name}/${markerKey(m.nameEn || m.nameUa)}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}/${n}`;
  });
}
const eventId = (person: string, e: HealthEvent) => `${person}/${isoDay(e.date)} ${e.text}`;

function itemsOf(id: string, name: string, wb: ParsedWorkbook) {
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
    s.markers.forEach((m, o) => {
      const data: MarkerData = {
        sheet: s.name,
        en: m.nameEn,
        ua: m.nameUa,
        cat: m.category,
        std: m.source?.standard ?? m.standard.raw,
        bio: m.source?.biohacker ?? m.biohacker.raw,
        o,
      };
      want.markers[ids[o]] = data;
      for (const [k, x] of byDay(m.measurements)) want.results[`${ids[o]}@${k}`] = { r: x.raw, n: unitOf(m) ?? "" } satisfies Omit<ResultData, "c">;
    });
  }
  for (const e of wb.events) want.events[eventId(id, e)] = { d: isoDay(e.date), t: e.text } satisfies EventData;
  return want;
}
const belongs = (key: string, person: string) => key === person || key.startsWith(`${person}/`);

/** The document after one person's workbook became `wb` (null: the person was removed). */
export function putWorkbook(doc: VaultDoc, id: string, name: string, wb: ParsedWorkbook | null, now = Date.now()): VaultDoc {
  const want = wb && itemsOf(id, name, wb);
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
    for (const [k, data] of Object.entries(target)) {
      const old = Object.hasOwn(have, k) ? have[k] : undefined;
      const full = t === "results" ? { ...data, c: (old as Gone | undefined)?.c ?? now } : data;
      if (old && !("x" in old) && canonical({ ...full, u: 0 }) === canonical({ ...old, u: 0 })) continue;
      // Later than what it replaces, even if this device's clock is behind.
      next[k] = { ...full, u: Math.max(now, (old?.u ?? 0) + 1) };
    }
    for (const [k, old] of Object.entries(have)) {
      if (belongs(k, id) && !Object.hasOwn(target, k) && !("x" in old)) next[k] = { u: Math.max(now, old.u + 1), x: 1, ...("c" in old && { c: old.c as number }) };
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
  const results = new Map<string, [string, ResultData][]>();
  for (const [k, r] of Object.entries(doc.results)) {
    if (!live(r) || !belongs(k, id)) continue;
    const cut = k.lastIndexOf("@");
    const list = results.get(k.slice(0, cut)) ?? [];
    list.push([k.slice(cut + 1), r]);
    results.set(k.slice(0, cut), list);
  }
  const sheets = new Map<string, { o: number; k: string; m: Marker }[]>((about?.sheets ?? []).map((s) => [s, []]));
  for (const [k, m] of Object.entries(doc.markers)) {
    if (!live(m) || !belongs(k, id)) continue;
    const marker = toMarker({ nameEn: m.en, nameUa: m.ua, category: m.cat, standard: m.std, biohacker: m.bio }, m.sheet);
    const unit = unitOf(marker) ?? "";
    const range = rangeUnit(marker.standard) ? marker.standard : marker.biohacker;
    const strange: Measurement[] = [];
    for (const [d, r] of (results.get(k) ?? []).sort(([a], [b]) => (a < b ? -1 : 1))) {
      const x: Measurement = { date: day(d.slice(0, 10)), raw: r.r, value: parseValue(r.r) };
      if (x.value.kind === "empty") continue;
      if (unit && !r.n && !likelyIn(range, m.en, [x])) strange.push(x);
      else marker.measurements.push(r.n === unit ? x : withUnit(x, r.n));
    }
    if (!sheets.has(m.sheet)) sheets.set(m.sheet, []);
    sheets.get(m.sheet)!.push({ o: m.o, k, m: marker });
    // Entered without a unit, while another device gave the test a range in some unit: apart and without a verdict.
    if (strange.length) sheets.get(m.sheet)!.push({ o: m.o, k: `${k}~`, m: { ...marker, ...NO_RANGE, measurements: strange } });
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
/** Two files that write numbers differently: "1,100" has to say which it is before they become one. */
function agreeing(old: ParsedWorkbook, add: ParsedWorkbook): { old: ParsedWorkbook; add: ParsedWorkbook; commas: [Comma, Comma] } {
  const commas: [Comma, Comma] = [commaOf(old), commaOf(add)];
  return commas[0].ranges === commas[1].ranges && commas[0].results === commas[1].results ? { old, add, commas } : { old: plainNumbers(old, commas[0]), add: plainNumbers(add, commas[1]), commas };
}

/**
 * A newly opened file added to what is already there: results of both are
 * kept; for the same test on the same day `prefer` decides.
 */
export function combine(before: ParsedWorkbook, added: ParsedWorkbook, prefer: "old" | "new" = "new"): ParsedWorkbook {
  const { old, add, commas } = agreeing(before, added);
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
      const [mine, theirs] = [byDay(inUnitOf(o, unit, commas[0])), byDay(inUnitOf(m, unit, commas[1]))];
      const results = new Map(prefer === "new" ? [...mine, ...theirs] : [...theirs, ...mine]);
      const source = { ...(std.source?.standard && { standard: std.source.standard }), ...(bio.source?.biohacker && { biohacker: bio.source.biohacker }) };
      const { source: _, ...rest } = o;
      markers[at] = {
        ...rest,
        nameUa: o.nameUa || m.nameUa,
        standard: std.standard,
        biohacker: bio.biohacker,
        ...(Object.keys(source).length > 0 && { source }),
        measurements: [...results].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, x]) => x),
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
    info: old.info.length ? old.info : add.info,
    events: [...events.values()].sort((a, b) => +a.date - +b.date),
    person: { ...add.person, ...old.person },
  };
}
/** Whether two workbooks would be saved as the same thing. */
export const sameWorkbook = (a: ParsedWorkbook, b: ParsedWorkbook) => sameDoc(putWorkbook(emptyDoc(), "p", "", a, 1), putWorkbook(emptyDoc(), "p", "", b, 1));

const sameText = (a: string, b: string) => a.replace(/\s+/g, "").replace(",", ".") === b.replace(/\s+/g, "").replace(",", ".");

/** Results that both have for the same test and day, with different values. */
export function clashes(before: ParsedWorkbook, added: ParsedWorkbook): { n: number; dates: Date[] } {
  const { old, add, commas } = agreeing(before, added);
  let n = 0;
  const dates = new Map<number, Date>();
  for (const s of add.data) {
    const target = old.data.find((x) => sameName(x.name, s.name));
    if (!target) continue;
    for (const { at, m } of pair(target.markers, s.markers)) {
      if (at === undefined) continue;
      const o = target.markers[at];
      const mine = byDay(o.measurements);
      for (const [k, x] of byDay(inUnitOf(m, unitOf(o) ?? unitOf(m), commas[1]))) {
        const was = mine.get(k);
        if (!was || sameText(was.raw, x.raw)) continue;
        n++;
        dates.set(+x.date, x.date);
      }
    }
  }
  return { n, dates: [...dates.values()].sort((a, b) => +a - +b) };
}
