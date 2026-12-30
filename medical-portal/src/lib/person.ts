import type { Marker, ParsedWorkbook, Person, ReferenceRange } from "../types";
import { parseReferenceRange } from "./parseReferenceRange";

// Reference ranges often hold for one sex or age only: "135–175 g/L (men)".
// A cell may also list several, separated by ";":
//   "135–175 g/L (men); 120–155 g/L (women)".
// This picks the one written for the person, and gives no verdict when the file
// has only others. For markers without any range see lib/norms.ts.

export interface Group {
  sex?: "male" | "female";
  minAge?: number;
  maxAge?: number;
}

const FEMALE = /(?<!\p{L})(?:women|woman|females?|жін(?:ки|ок|очий)?|ж)(?!\p{L})/iu;
const MALE = /(?<!\p{L})(?:men|man|males?|чол(?:овіки|овіків|овічий)?|ч)(?!\p{L})/iu;
const CHILD = /(?<!\p{L})(?:child(?:ren)?|kids?|діти|дітей|дитячий)(?!\p{L})/iu;
const ADULT = /(?<!\p{L})(?:adults?|дорослі|дорослих)(?!\p{L})/iu;
const YEARS = String.raw`(?:\s*(?:y(?:ears?|rs?)?|рок(?:и|ів)|р\.?))`;

/** Who a note such as "men 40–50", "жінки", "18+ years" is about. */
export function groupOf(note: string | undefined): Group {
  if (!note) return {};
  const g: Group = {};
  // "F: 120–150". In a longer text a single Latin letter may be anything.
  const letter = /^\s*([FMМ])\s*$/.exec(note)?.[1];
  if (letter) return { sex: letter === "F" ? "female" : "male" };
  const sex = FEMALE.exec(note) ?? MALE.exec(note);
  if (FEMALE.test(note) !== MALE.test(note)) g.sex = FEMALE.test(note) ? "female" : "male";
  // Ages count only right after the sex or with a word for years, so that
  // "(8–10am)" or "(<30 mg/dL)" is never taken for an age.
  const after = sex ? note.slice(sex.index + sex[0].length) : "";
  const read = (text: string, tail: string) => {
    let m = new RegExp(String.raw`^[\s,]*(\d{1,3})\s*[-–—]\s*(\d{1,3})${tail}`, "iu").exec(text);
    if (m) return { minAge: Number(m[1]), maxAge: Number(m[2]) };
    m = new RegExp(String.raw`^[\s,]*([<>≤≥]|до|від|over|under)\s*(\d{1,3})${tail}`, "iu").exec(text);
    if (m) {
      const n = Number(m[2]);
      const op = m[1].toLowerCase();
      if (op === "<" || op === "under") return { maxAge: n - 1 };
      if (op === "≤" || op === "до") return { maxAge: n };
      if (op === ">" || op === "over") return { minAge: n + 1 };
      return { minAge: n };
    }
    m = new RegExp(String.raw`^[\s,]*(\d{1,3})\s*\+${tail}`, "iu").exec(text);
    return m ? { minAge: Number(m[1]) } : null;
  };
  if (CHILD.test(note)) g.maxAge = 17;
  if (ADULT.test(note)) g.minAge = 18;
  Object.assign(g, (after && read(after, String.raw`${YEARS}?\s*(?=$|[,;)])`)) || read(sex ? after : note, YEARS) || {});
  return g;
}

/** "чоловіки 130–170, жінки 120–150" */
const GROUP_FIRST = /^(?:men|women|males?|females?|[FMМЖЧ]|чол\p{L}*\.?|жін\p{L}*\.?)\s+(?:[\d<>≤≥]|до\s|від\s)/iu;
/** ";" always; "," "/" or a space only between "… (men)" and the next range, or before "women: …". */
function separates(text: string, i: number): boolean {
  if (text[i] === ";") return true;
  if (!/[,/ ]/.test(text[i])) return false;
  const next = text.slice(i + 1).trimStart();
  return (/\)\s*$/.test(text.slice(0, i)) && /^(?:[\d<>≤≥]|(?:до|від|up to)\s)/i.test(next)) || (text[i] !== " " && (/^\p{L}[^:;,/]*:\s*(?:[\d<>≤≥]|до\s|від\s)/u.test(next) || GROUP_FIRST.test(next)));
}

/** Splits a cell into its alternatives; one element unless each names a group. */
export function alternatives(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (i === text.length || (depth <= 0 && separates(text, i))) {
      parts.push(text.slice(from, i).trim());
      from = c === ";" || c === "," || c === "/" ? i + 1 : i;
    }
  }
  const some = parts.filter(Boolean);
  const named = (p: string) => {
    const g = groupOf(parseReferenceRange(p).note);
    return g.sex !== undefined || g.minAge !== undefined || g.maxAge !== undefined;
  };
  return some.length > 1 && some.every(named) ? some : [text];
}

/** Does a range written for `g` hold for this person? Unknown facts don't exclude it. */
export function applies(g: Group, p: Person, today = new Date()): boolean {
  if (g.sex && p.sex && g.sex !== p.sex) return false;
  if (p.birthYear === undefined || (g.minAge === undefined && g.maxAge === undefined)) return true;
  // Only the birth year is asked for, so the age may be one less until the birthday.
  const oldest = today.getFullYear() - p.birthYear;
  return oldest >= (g.minAge ?? 0) && oldest - 1 <= (g.maxAge ?? 999);
}

/** The range for this person, or none (with a note saying who the file's range is for). */
export function rangeFor(range: ReferenceRange, source: string | undefined, p: Person, today?: Date): ReferenceRange {
  const options = source ? alternatives(source).map((x) => parseReferenceRange(x)) : [range];
  const unit = "unit" in range ? range.unit : undefined;
  const hit = options.find((o) => applies(groupOf(o.note), p, today));
  if (!hit) return { kind: "none", raw: "", unit, otherGroup: options.map((o) => o.note).filter(Boolean).join("; ") };
  if ("unit" in hit && !hit.unit && unit) hit.unit = unit;
  return hit;
}

/** Judges every marker by the ranges that hold for the person. */
export function forPerson(wb: ParsedWorkbook, given?: Date): ParsedWorkbook {
  const p = wb.person;
  const several = (source: string | undefined, today?: Date) => {
    const all = source ? alternatives(source).map((x) => parseReferenceRange(x)).filter((r) => applies(groupOf(r.note), p, today)) : [];
    const unit = all.map((r) => ("unit" in r ? r.unit : undefined)).find(Boolean);
    for (const r of all) if ("unit" in r && !r.unit && unit) r.unit = unit;
    return all.length > 1 ? all : undefined;
  };
  /** Calendar years in which the person was of the age the range is for. */
  const yearsOf = (r: ReferenceRange): [number, number] | undefined => {
    const { minAge, maxAge } = groupOf(r.note);
    if (p.birthYear === undefined || r.kind === "none" || (minAge === undefined && maxAge === undefined)) return undefined;
    return [p.birthYear + (minAge ?? 0), p.birthYear + (maxAge ?? 998) + 1];
  };
  const change = (m: Marker): Marker => {
    // An old result is judged by the age at that time.
    const today = given ?? m.measurements.at(-1)?.date;
    const standard = rangeFor(m.standard, m.source?.standard, p, today);
    const biohacker = rangeFor(m.biohacker, m.source?.biohacker, p, today);
    const options = m.source && { standard: several(m.source.standard, today), biohacker: several(m.source.biohacker, today) };
    const some = (y: [number, number] | undefined) => (y && m.measurements.some((x) => x.date.getFullYear() < y[0] || x.date.getFullYear() > y[1]) ? y : undefined);
    const years = { standard: some(yearsOf(standard)), biohacker: some(yearsOf(biohacker)) };
    const aged = years.standard || years.biohacker;
    if (standard === m.standard && biohacker === m.biohacker && !options?.standard && !options?.biohacker && !aged) return m;
    return { ...m, standard, biohacker, ...(options && { options }), ...(aged && { years }) };
  };
  return { ...wb, data: wb.data.map((s) => ({ ...s, markers: s.markers.map(change) })) };
}

/** Whether any range in the file depends on facts the portal hasn't been told. */
export function needsPerson(wb: ParsedWorkbook): boolean {
  const p = wb.person;
  return wb.data.some((s) =>
    s.markers.some((m) => {
      if (m.norm?.state === "person") return true;
      const g = groupOf(m.standard.note);
      return (g.sex !== undefined && !p.sex) || ((g.minAge !== undefined || g.maxAge !== undefined) && p.birthYear === undefined);
    }),
  );
}
