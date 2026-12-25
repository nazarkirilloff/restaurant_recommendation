import type { Marker, ParsedWorkbook, Person, ReferenceRange } from "../types";
import { parseReferenceRange } from "./parseReferenceRange";

// Reference ranges often hold for one sex or age only: "135–175 g/L (men)".
// A cell may also list several, separated by ";":
//   "135–175 g/L (men); 120–155 g/L (women)".
// The portal never supplies ranges of its own: it picks the one written for
// the person, and gives no verdict when the file has none that applies.

export interface Group {
  sex?: "male" | "female";
  minAge?: number;
  maxAge?: number;
}

const FEMALE = /(?<!\p{L})(?:women|woman|females?|жін(?:ки|ок|очий)?|ж)(?!\p{L})/iu;
const MALE = /(?<!\p{L})(?:men|man|males?|чол(?:овіки|овіків|овічий)?|ч)(?!\p{L})/iu;
const YEARS = String.raw`(?:\s*(?:y(?:ears?|rs?)?|рок(?:и|ів)|р\.?))`;

/** Who a note such as "men 40–50", "жінки", "18+ years" is about. */
export function groupOf(note: string | undefined): Group {
  if (!note) return {};
  const g: Group = {};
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
  Object.assign(g, (after && read(after, String.raw`${YEARS}?\s*(?=$|[,;)])`)) || read(sex ? after : note, YEARS) || {});
  return g;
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
    else if (i === text.length || (c === ";" && depth <= 0)) {
      parts.push(text.slice(from, i).trim());
      from = i + 1;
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
export function forPerson(wb: ParsedWorkbook, today?: Date): ParsedWorkbook {
  const p = wb.person;
  const several = (source: string | undefined) => {
    const all = source ? alternatives(source).map((x) => parseReferenceRange(x)).filter((r) => applies(groupOf(r.note), p, today)) : [];
    return all.length > 1 ? all : undefined;
  };
  const change = (m: Marker): Marker => {
    const standard = rangeFor(m.standard, m.source?.standard, p, today);
    const biohacker = rangeFor(m.biohacker, m.source?.biohacker, p, today);
    const options = m.source && { standard: several(m.source.standard), biohacker: several(m.source.biohacker) };
    if (standard === m.standard && biohacker === m.biohacker && !options?.standard && !options?.biohacker) return m;
    return { ...m, standard, biohacker, ...(options && { options }) };
  };
  return { ...wb, data: wb.data.map((s) => ({ ...s, markers: s.markers.map(change) })) };
}

/** Whether any range in the file depends on facts the portal hasn't been told. */
export function needsPerson(wb: ParsedWorkbook): boolean {
  const p = wb.person;
  return wb.data.some((s) =>
    s.markers.some((m) => {
      const g = groupOf(m.standard.note);
      return (g.sex !== undefined && !p.sex) || ((g.minAge !== undefined || g.maxAge !== undefined) && p.birthYear === undefined);
    }),
  );
}
