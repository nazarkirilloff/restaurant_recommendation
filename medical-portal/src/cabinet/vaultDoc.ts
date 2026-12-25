// What the cabinet stores, before encryption: small items, each with the time
// it last changed. Two devices that changed the cabinet separately are merged
// item by item (the later change wins), so nothing entered on either is lost.
// A deleted item leaves a marker without content, so it doesn't come back.
import type { DataSheet, HealthEvent, InfoSheet, Marker, ParsedWorkbook, Person } from "../types";
import { byDay, isoDay } from "../lib/dates";
import { markerKey } from "../lib/markerKey";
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
  /** Position in the sheet. */
  o: number;
}
interface ResultData {
  r: string;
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
  /** Keys: `${marker key}@${day}`, with `#1`, `#2` for further results of one day. */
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
      if (!j || i.u > j.u || (i.u === j.u && canonical(i) > canonical(j))) merged[k] = i;
    }
    if (t !== "people" && t !== "notes") {
      // Entered on one device while the person was being deleted on another: goes too.
      for (const [k, i] of Object.entries(merged)) {
        const id = k.split("/", 1)[0];
        const p = Object.hasOwn(out.people, id) ? out.people[id] : undefined;
        if (p && "x" in p && !("x" in i)) merged[k] = { u: Math.max(i.u, p.u), x: 1 };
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
      for (const [k, x] of byDay(m.measurements)) want.results[`${ids[o]}@${k}`] = { r: x.raw } satisfies ResultData;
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
    const next: Items<object> = { ...have };
    const target = want?.[t] ?? {};
    for (const [k, data] of Object.entries(target)) {
      const old = Object.hasOwn(have, k) ? have[k] : undefined;
      if (old && !("x" in old) && canonical({ ...data, u: 0 }) === canonical({ ...old, u: 0 })) continue;
      // Later than what it replaces, even if this device's clock is behind.
      next[k] = { ...data, u: Math.max(now, (old?.u ?? 0) + 1) };
    }
    for (const [k, old] of Object.entries(have)) {
      if (belongs(k, id) && !Object.hasOwn(target, k) && !("x" in old)) next[k] = { u: Math.max(now, old.u + 1), x: 1 };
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
  const results = new Map<string, [string, string][]>();
  for (const [k, r] of Object.entries(doc.results)) {
    if (!live(r) || !belongs(k, id)) continue;
    const cut = k.lastIndexOf("@");
    const list = results.get(k.slice(0, cut)) ?? [];
    list.push([k.slice(cut + 1), r.r]);
    results.set(k.slice(0, cut), list);
  }
  const sheets = new Map<string, { o: number; k: string; m: Marker }[]>((about?.sheets ?? []).map((s) => [s, []]));
  for (const [k, m] of Object.entries(doc.markers)) {
    if (!live(m) || !belongs(k, id)) continue;
    const marker = toMarker({ nameEn: m.en, nameUa: m.ua, category: m.cat, standard: m.std, biohacker: m.bio }, m.sheet);
    marker.measurements = (results.get(k) ?? [])
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([d, raw]) => ({ date: day(d.slice(0, 10)), raw, value: parseValue(raw) }))
      .filter((x) => x.value.kind !== "empty");
    if (!sheets.has(m.sheet)) sheets.set(m.sheet, []);
    sheets.get(m.sheet)!.push({ o: m.o, k, m: marker });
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

/**
 * A newly opened file added to what is already there: results of both are
 * kept; for the same test on the same day `prefer` decides.
 */
export function combine(old: ParsedWorkbook, add: ParsedWorkbook, prefer: "old" | "new" = "new"): ParsedWorkbook {
  const data = old.data.map((s) => ({ ...s, markers: [...s.markers] }));
  for (const s of add.data) {
    let target = data.find((x) => x.name.trim().toLowerCase() === s.name.trim().toLowerCase());
    if (!target) data.push((target = { ...s, markers: [] }));
    const at = new Map(markerIds("", target).map((k, i) => [k, i]));
    markerIds("", { ...s, name: target.name }).forEach((k, i) => {
      const m = s.markers[i];
      const j = at.get(k);
      if (j === undefined) {
        target.markers.push(m);
        return;
      }
      const o = target.markers[j];
      const both = prefer === "new" ? [...o.measurements, ...m.measurements] : [...m.measurements, ...o.measurements];
      const byDay = new Map(both.map((x) => [isoDay(x.date), x]));
      const keepRange = o.standard.kind !== "none";
      target.markers[j] = {
        ...o,
        nameUa: o.nameUa || m.nameUa,
        ...(!keepRange && { standard: m.standard, biohacker: m.biohacker, source: m.source }),
        measurements: [...byDay.values()].sort((a, b) => +a.date - +b.date),
      };
    });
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

const sameText = (a: string, b: string) => a.replace(/\s+/g, "").replace(",", ".") === b.replace(/\s+/g, "").replace(",", ".");

/** Results that both have for the same test and day, with different values. */
export function clashes(old: ParsedWorkbook, add: ParsedWorkbook): { n: number; dates: Date[] } {
  const have = new Map<string, string>();
  const each = (wb: ParsedWorkbook, f: (key: string, m: { date: Date; raw: string }) => void) => {
    for (const s of wb.data) {
      const ids = markerIds("", { ...s, name: s.name.trim().toLowerCase() });
      s.markers.forEach((m, i) => m.measurements.forEach((x) => f(`${ids[i]}@${isoDay(x.date)}`, x)));
    }
  };
  each(old, (k, x) => have.set(k, x.raw));
  let n = 0;
  const dates = new Map<number, Date>();
  each(add, (k, x) => {
    const mine = have.get(k);
    if (mine === undefined || sameText(mine, x.raw)) return;
    n++;
    dates.set(+x.date, x.date);
  });
  return { n, dates: [...dates.values()].sort((a, b) => +a - +b) };
}
