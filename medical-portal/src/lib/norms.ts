// Reference ranges for results whose own file or report has none. The
// laboratory's range always comes first, because methods differ. Loaded after
// the first screen, together with the table of ranges.
import { NORMS, SOURCES, type Norm } from "../data/norms";
import type { Marker, NormUse, ParsedWorkbook, Person, ReferenceRange } from "../types";
import { entriesOf, unfit } from "./catalogNames";
import { factorBetween, ownUnit, rangeTimes } from "./comparable";
import { FASTING } from "./foldName";
import { markerKey } from "./markerKey";
import { parseReferenceRange, rangeUnit } from "./parseReferenceRange";
import { isNumeric } from "./rows";
import { isBloodSheet } from "./systems";
import { parseUnit } from "./unitMath";

/** The marker's norm if all its names mean the same known blood test. */
export function normOf(m: Marker, sheet: string, unit?: string): { key: string; name: string; norm: Norm } | null {
  if (!isBloodSheet(sheet) || !isBloodSheet(m.category)) return null;
  if (unfit(m.nameEn, unit) || unfit(m.nameUa, unit)) return null;
  const dim = unit && parseUnit(unit)?.dim;
  const names = [m.nameEn, m.nameUa].filter((n) => n.trim());
  const [first, ...rest] = names.map((n) => entriesOf(n).filter((c) => !c.form || !dim || (c.form === "percent") === (dim === "%")));
  const same = first?.filter((c) => rest.every((x) => x.includes(c))) ?? [];
  if (same.length !== 1) return null;
  const key = markerKey(same[0].en);
  return Object.hasOwn(NORMS, key) ? { key, name: same[0].en, norm: NORMS[key] } : null;
}

/** "N/A" and "-" say nothing; any other text the portal couldn't read is still the laboratory's word. */
const NOTHING = /^\s*(?:n\s*\/?\s*a|н\s*\/\s*д|[-–—]*)\s*$/i;

/** `raw`: the workbook as it is stored; `wb`: the same with comparable units (lib/comparable.ts). */
export function withNorms(wb: ParsedWorkbook, raw: ParsedWorkbook): ParsedWorkbook {
  return { ...wb, data: wb.data.map((s, i) => ({ ...s, markers: s.markers.map((m, j) => withNorm(m, raw.data[i].markers[j], s.name, wb.person)) })) };
}

function withNorm(m: Marker, raw: Marker, sheet: string, p: Person): Marker {
  const own = m.standard;
  if (own.kind !== "none" || own.otherGroup || own.unclear || own.note || !NOTHING.test(raw.source?.standard ?? own.raw)) return m;
  const latest = m.measurements.at(-1);
  if (!latest || !isNumeric(latest.value)) return m;
  // The unit has to stand with every result: a bare number may be in another one than the personal target.
  const unit = raw.measurements.every((x) => !isNumeric(x.value) || ownUnit(x.raw)) ? rangeUnit(own) : undefined;
  const hit = normOf(m, sheet, unit);
  if (!hit) return m;
  const { key, name, norm } = hit;
  const woman = p.sex === "female";
  if (p.sex && !norm.all && !(woman ? norm.women : norm.men)) return m;
  const say = (state: NormUse["state"]): Marker => ({ ...m, norm: { key, state } });
  if (!norm.judge) return say("shown");
  const k = unit ? factorBetween(unit, norm.unit, name) : null;
  if (k === null || !unit) return say("unit");
  if (p.birthYear === undefined || (!norm.all && !p.sex)) return say("person");
  // Only the birth year is known, so in the year of a birthday two ages are possible: both have to agree.
  const y = latest.date.getFullYear();
  const [older, younger] = [y - p.birthYear, y - p.birthYear - 1];
  const ages = norm.ages ?? [[18, 150, norm.all ?? (woman ? norm.women : norm.men) ?? ""] as [number, number, string]];
  const mine = ages.filter(([a, b]) => (younger >= a && younger <= b) || (older >= a && older <= b));
  if (!mine.length || younger < ages[0][0] || older > ages.at(-1)![1]) return say("age");
  const fed = norm.fed !== undefined && !FASTING.test(`${m.nameEn} ${m.nameUa}`);
  if (fed && !norm.fed) return say("fasting");
  const range = (t: string): ReferenceRange => {
    const r = parseReferenceRange(`${t} ${norm.unit}`);
    return k === 1 ? ({ ...r, unit } as ReferenceRange) : rangeTimes(r, 1 / k, unit);
  };
  const all = [...mine.map((x) => x[2]), ...(woman && norm.later ? [norm.later] : []), ...(fed ? [norm.fed!] : []), ...(norm.grey ? [norm.grey] : [])].map(range);
  // Results of other years are judged only if the same range held then.
  const years: [number, number] = mine.length > 1 ? [y, y] : [p.birthYear + mine[0][0] + 1, p.birthYear + mine[0][1]];
  return {
    ...m,
    norm: { key, state: "used", ...((fed || norm.grey) && { open: fed ? "fasting" : "grey" }) },
    standard: all[0],
    ...(all.length > 1 && { options: { ...m.options, standard: all } }),
    ...(m.measurements.some((x) => x.date.getFullYear() < years[0] || x.date.getFullYear() > years[1]) && { years: { ...m.years, standard: years } }),
  };
}

export interface NormLine {
  range: ReferenceRange;
  who?: "men" | "women" | "later" | "notFasting" | [number, number];
}
/** What the marker's page tells: the ranges as published, the note and the sources. */
export function aboutNorm({ key }: NormUse, p: Person): { lines: NormLine[]; note: [string, string]; sources: typeof SOURCES } {
  const n = NORMS[key];
  const line = (text: string | undefined, who?: NormLine["who"]): NormLine[] => (text ? [{ range: parseReferenceRange(`${text} ${n.unit}`), who }] : []);
  return {
    lines: [
      ...line(n.all),
      ...(n.ages ? n.ages.flatMap(([a, b, text]) => line(text, [a, b])) : p.sex !== "female" ? line(n.men, "men") : []),
      ...(p.sex !== "male" ? [...line(n.women, "women"), ...line(n.later, "later")] : []),
      ...line(n.fed, "notFasting"),
    ],
    note: n.note,
    sources: n.src.map((i) => SOURCES[i]),
  };
}
