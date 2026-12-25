// Which known blood test a name means.
import { MARKER_CATALOG, type CatalogEntry } from "../data/markerCatalog";
import { foldName } from "./foldName";
import { parseUnit } from "./unitMath";

export const catalogIndex = new Map<string, CatalogEntry[]>();
for (const c of MARKER_CATALOG) for (const n of new Set([c.en, c.uk, ...c.aliases].map(foldName))) catalogIndex.set(n, [...(catalogIndex.get(n) ?? []), c]);

export const inParentheses = (name: string) => [...name.matchAll(/\(([^()]+)\)/g)].map((m) => m[1].trim());
export const withoutParentheses = (name: string) => name.replace(/\([^()]*\)/g, " ");

const TIMED = /gluc|глюк|insul|інсул|cortis|кортиз/i;
const AFTER_LOAD = /(?<!\p{L})(?:after|post\p{L}*|random|ogtt|гтт|через|після|випадков\p{L}*|навантаж\p{L}*)(?!\p{L})|\d\s*(?:h|hours?|min|год\p{L}*|хв\p{L}*)(?!\p{L})/iu;
/** "Glucose, 2 h after a load" is another test than fasting glucose. */
export const afterLoad = (name: string) => TIMED.test(name) && AFTER_LOAD.test(name);

const OTHER = /(?<!\p{L})(?:free|вільн\p{L}*|іон\p{L}*|ioni[sz]ed|urin\p{L}*|сеч[аіу]|добов\p{L}*|24|stool|f(?:a?e)cal|кал[іу]?|csf|ліквор\p{L}*|saliva\p{L}*|слин\p{L}*)(?!\p{L})|^(?:в |у )?(?:rbc|red cells?|erythrocytes?|еритроцит\p{L}*)$/iu;
/** "PSA (free)", "Creatinine (urine)", "Folate (RBC)": the words in parentheses make it another test than the name before them. */
export function otherTest(name: string): boolean {
  const outer = withoutParentheses(name);
  const known = catalogIndex.get(foldName(outer)) ?? [];
  return afterLoad(name) || inParentheses(name).some((x) => OTHER.test(x) && !OTHER.test(outer) && !catalogIndex.get(foldName(x))?.some((c) => known.includes(c)));
}

/** "TG" is short for triglycerides, but in ng/mL for thyroglobulin. */
export function unfit(name: string, unit: string | undefined): boolean {
  const u = unit ? parseUnit(unit) : null;
  return /^(?:tg|tг)$/.test(foldName(name)) && u !== null && u.dim === "g" && u.k < 1e-3;
}

/** Words in parentheses that surely don't make it another test. */
const HARMLESS = /^(?:(?:в|у)\s+)?(?:serum|blood|plasma|крові|сироватк\p{L}*|плазм\p{L}*|venous|венозн\p{L}*|fasting|натще\p{L}*)$/iu;
/** The tests a name means for certain: nothing in it is left unexplained. */
export function entriesOf(name: string): CatalogEntry[] {
  const whole = catalogIndex.get(foldName(name));
  if (whole) return whole;
  const found = catalogIndex.get(foldName(withoutParentheses(name))) ?? [];
  // "Лейкоцити (WBC)" says one thing twice; "Creatinine (urine)" is another test.
  return found.filter((c) => inParentheses(name).every((x) => HARMLESS.test(x) || parseUnit(x)?.dim.startsWith("=") === false || catalogIndex.get(foldName(x))?.includes(c)));
}
