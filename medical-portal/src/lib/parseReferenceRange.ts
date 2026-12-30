import type { ReferenceRange } from "../types";
import { restorePower, toNumber } from "./parseValue";

const NUM = String.raw`[+-]?\d+(?:[.,]\d+)?`;
const OP_RE = new RegExp(String.raw`^(<=|>=|<|>|≤|≥)\s*(${NUM})\s*(.*)$`);
const BETWEEN_RE = new RegExp(String.raw`^(${NUM})\s*(?:–|—|-|to|до)\s*(${NUM})\s*(.*)$`, "i");

// Word forms used on Ukrainian (and some English) lab reports.
// \b doesn't work for Cyrillic, so require whitespace or a digit after the word.
const AFTER = String.raw`(?:\s+|(?=[+-]?\d))`;
const WORD_OPS: [RegExp, string][] = [
  [new RegExp(String.raw`^(?:від|from)${AFTER}(${NUM})\s*(?:до|to)${AFTER}(${NUM})`, "i"), "$1–$2"],
  [new RegExp(String.raw`^(?:до|не більше(?:\s+ніж)?|не вище|not more than|up to|max\.?)${AFTER}`, "i"), "≤"],
  [new RegExp(String.raw`^(?:від|не менше(?:\s+ніж)?|не нижче|not less than|min\.?)${AFTER}`, "i"), "≥"],
  [new RegExp(String.raw`^(?:більше|понад|вище|above|over|more than|greater than)${AFTER}`, "i"), ">"],
  [new RegExp(String.raw`^(?:менше|нижче|below|under|less than)${AFTER}`, "i"), "<"],
];

/** "до 5,0 ммоль/л" → "≤5,0 ммоль/л"; "від 3 до 5" → "3–5". */
function wordsToSymbols(body: string): string {
  for (const [re, replacement] of WORD_OPS) {
    if (re.test(body)) return body.replace(re, replacement);
  }
  return body;
}

/** Splits "<5.0 mmol/L (men) (fasting)" into body "<5.0 mmol/L" and note "men; fasting". */
function splitNotes(raw: string): { body: string; note?: string } {
  const notes: string[] = [];
  const body = raw
    .replace(/\(([^()]*)\)/g, (_, inner: string) => {
      if (inner.trim()) notes.push(inner.trim());
      return " ";
    })
    .replace(/\s+/g, " ")
    .trim();
  return { body, note: notes.length ? notes.join("; ") : undefined };
}

const GROUP_WORD = String.raw`(?:men|man|males?|women|woman|females?|чол(?:овіки|овіків|\.)?|жін(?:ки|ок|\.)?|дорослі|adults?|діти|children)`;
/** "Negative (<0.9)", "не виявлено < 20 IU/mL": the limit below which the answer is that word. */
const WORD_LIMIT = /^((?:negativ|негатив|не виявл|not detected|non-?reactive|не ?реактивн)[^\d<>≤≥(]*?)\s*[:(–-]?\s*((?:[<≤]=?|до\s|менше\s|up to\s|0(?:[.,]0+)?\s*[-–—])\s*\d+(?:[.,]\d+)?(?![\d:])[^()]*)\)?$/iu;
/** These words say what is wrong, not what is normal: "> 1.1 positive", "≥ 6.5 % diabetes". */
const WRONG = /(?<![\p{L}-])(?<!(?:no|non|not|without|без|не)\s)(?:(?:слабо)?позитив|positiv|reactive|(?:слабо)?реактивн|borderline|gr[ae]y|elevated|high(?!er)|low(?!er)|підвищ|висок|низьк|знижен|межов|сумнівн|deficien|insufficien|дефіцит|недостатн|(?:pre-?)?diabet|(?:перед)?діабет|abnormal|risk|ризик)/iu;
const HARMLESS = /(?<!\p{L})(?:(?:low|no|minimal)(?:\s+\p{L}+){0,2}\s+risk|(?:низьк|мінімальн)\p{L}*(?:\s+\p{L}+){0,2}\s+ризик\p{L}*|без\s+ризику|(?:high|low|низьк\p{L}*|висок\p{L}*)\s*(?:=|is|[-–—])\s*(?:better|good|краще|добре)|high[\s-]sensitiv\p{L}*|висок\p{L}*\s+чутлив\p{L}*)/giu;
const isWrong = (text: string | undefined) => !!text && WRONG.test(text.replace(HARMLESS, " "));
/** A power without its superscript: "<10⁴ КУО/мл" as "<104 КУО/мл". */
const LOST_CULTURE = /^\D*10[2-8]\s*(?:КУО|КОЕ|CFU)/iu;

/** The same range written in the way the patterns below expect. */
function tidy(raw: string): { body: string; note?: string } {
  const limit = WORD_LIMIT.exec(raw);
  let { body, note } = splitNotes(restorePower(limit ? `${limit[2]} (${limit[1].trim()})` : raw).replace(/\u2212/g, "-"));
  // "(3.9–5.6)": the brackets are around the range itself.
  if (!body && note) [body, note] = [note, undefined];
  // "Adults: 3.9–5.6", "> 18 years: 0.4–4.0": who or what the range is for.
  // Not "до 1:80", a titre.
  const label = /^([^:]*\p{L}[^:]*)(?:(?<!\d):|:(?=\s))\s*(?=[\d<>≤≥]|до\s|від\s)(.+)$/u.exec(body) ?? new RegExp(String.raw`^(${GROUP_WORD})\s+(?=[\d<>≤≥]|до\s|від\s)(.+)$`, "iu").exec(body);
  if (label) [body, note] = [label[2], [label[1].trim(), note].filter(Boolean).join("; ")];
  body = body
    .replace(/^\[([^[\]]*)\]/, "$1")
    .replace(/^(?:норма|норм\.|normal|ref\.?)\s*:?\s*(?=[<>≤≥\d])/i, "")
    .replace(/^(?:=\s*([<>])|([<>])\s*(?:або|or)\s*=)/, "$1$2=")
    .replace(/^(\d+(?:[.,]\d+)?)\.\.\.?(?=\d)/, "$1–")
    // "1 000" and "4.0 % – 5.6 %"
    .replace(/(?<![\d.,^*])([1-9]\d{0,2})((?: \d{3})+)(?![\d.,]*\d)/g, (_, a: string, b: string) => a + b.replace(/ /g, ""))
    .replace(new RegExp(String.raw`^(${NUM})\s*([^\d\s–—-][^\d–—-]*?)\s*([–—-])\s*(${NUM})\s*(?=\2(?:\s|$))`), "$1$3$4 ");
  return { body, note };
}

const POWER = /(?:x|×|х)?\s*10(?:[\^*]\d{1,2}|[⁰¹²³⁴-⁹]+)|1[.,]73\s*(?:кв\.?\s*)?(?:(?:m|м)(?:2|²)?)?|\/\s*100(?=\s*\p{L})|\/\s*24(?=\s*\p{L})|(?<=\p{L})[2²³]/giu;
const WORDS = /^(?:(.*?)[-–—:,\s]+)?((?:negativ|негатив|не виявл|not detected|normal|норма|optimal|оптимал|desirabl|бажан|acceptabl|рекоменд|positiv|позитив|borderline|elevated|підвищ|deficien|дефіцит|(?:low|no|minimal)(?:\s+\p{L}+){0,2}\s+risk|(?:низьк|мінімальн)\p{L}*(?:\s+\p{L}+){0,2}\s+ризик|без\s|no\s|non-?)\p{L}*(?:\s+\p{L}+)*)$/iu;
const FOR_WHOM = new RegExp(String.raw`^(.*?)\s*(?<!\p{L})((?:for\s+|для\s+)?${GROUP_WORD})$`, "iu");
/** What stands after the numbers: a unit, a word about them, or something that makes the whole range unsafe to use. */
function after(text: string): { unit?: string; word?: string } | null {
  const tail = text.trim();
  const word = WORDS.exec(tail) ?? FOR_WHOM.exec(tail);
  if (word) {
    const before = after(word[1] ?? "");
    return before && { unit: before.unit, word: word[2] };
  }
  return /[\d;,:<>≤≥^]/.test(tail.replace(POWER, "")) ? null : { unit: tail || undefined };
}

/** 1100 for "1,100", which may also be 1.1 written with a decimal comma. */
const thousands = (text: string) => (/^[1-9]\d{0,2},\d{3}$/.test(text) ? Number(text.replace(",", "")) : undefined);

/**
 * Parses a reference-range cell. Recognized forms:
 *   "3.9–5.6 mmol/L", "0-16 µmol/L", "<5.0 mmol/L", "≥75 nmol/L", ">90 (higher = better)",
 *   "Negative", "Not detected", "Light yellow to yellow", "Constant per individual", "N/A (…)".
 * Parenthetical annotations are moved to `note`.
 */
export function parseReferenceRange(input: unknown): ReferenceRange {
  const raw = input == null ? "" : String(input).trim();
  if (raw === "" || /^n\/?a\b/i.test(raw) || raw === "—" || raw === "-") {
    return { kind: "none", note: splitNotes(raw).note, raw };
  }

  const split = tidy(raw);
  const { body } = split;
  let { note } = split;

  const unclear = (): ReferenceRange => ({ kind: "none", note, raw, unclear: true });
  if (/constant/i.test(body)) return { kind: "constant", note, raw };

  if (LOST_CULTURE.test(body)) return unclear();
  let m = OP_RE.exec(wordsToSymbols(body));
  if (m) {
    const value = toNumber(m[2]);
    const big = thousands(m[2]);
    const high = big && { grouped: { high: big } };
    const low = big && { grouped: { low: big } };
    const rest = after(m[3]);
    if (!rest) return unclear();
    const { unit } = rest;
    if (isWrong(note) || isWrong(m[3])) return unclear();
    note = [note, rest.word].filter(Boolean).join("; ") || undefined;
    switch (m[1]) {
      case "<":
        return { kind: "lt", high: value, ...high, unit, note, raw };
      case "<=":
      case "≤":
        return { kind: "lte", high: value, ...high, unit, note, raw };
      case ">":
        return { kind: "gt", low: value, ...low, unit, note, raw };
      default:
        return { kind: "gte", low: value, ...low, unit, note, raw };
    }
  }

  m = BETWEEN_RE.exec(wordsToSymbols(body));
  if (m) {
    const rest = after(m[3]);
    if (!rest) return unclear();
    const { unit } = rest;
    if (isWrong(note) || isWrong(m[3])) return unclear();
    note = [note, rest.word].filter(Boolean).join("; ") || undefined;
    let low = toNumber(m[1]);
    let high = toNumber(m[2]);
    const [bigLow, bigHigh] = [thousands(m[1]), thousands(m[2])];
    // "200–1,100" makes sense in one way only.
    if (low > high && (bigLow ?? low) <= (bigHigh ?? high)) [low, high] = [bigLow ?? low, bigHigh ?? high];
    else if (bigLow || bigHigh) return { kind: "between", low, high, grouped: { low: bigLow ?? low, high: bigHigh ?? high }, unit, note, raw };
    if (low > high) [low, high] = [high, low];
    return { kind: "between", low, high, unit, note, raw };
  }

  // "Титр <1:80", "Positive (> 1.1)": more than a word, but not something results can be compared with.
  if (/\d\s*:\s*\d/.test(body) || (note && /\d/.test(note) && isWrong(body))) return unclear();
  return { kind: "qualitative", expected: body || raw, note, raw };
}

/** Display text for a range, without annotations: "3.9–5.6 mmol/L", "<5.0 mmol/L". */
export function formatRange(range: ReferenceRange): string {
  switch (range.kind) {
    case "none":
      return "—";
    case "constant":
      return "Constant";
    case "qualitative":
      return range.expected;
    default: {
      // Use the file's own text so precision is preserved ("5.0", not "5").
      const body = tidy(range.raw)
        .body.replace(/(\d)\s*-\s*(\d)/, "$1–$2")
        .replace(/^<=/, "≤")
        .replace(/^>=/, "≥");
      // The unit may have been inherited from the other range column.
      if (range.unit && !body.includes(range.unit)) return `${body} ${range.unit}`;
      return body;
    }
  }
}

/** Unit of a numeric range, if the file states one. */
export function rangeUnit(range: ReferenceRange): string | undefined {
  switch (range.kind) {
    case "between":
    case "lt":
    case "lte":
    case "gt":
    case "gte":
    case "none":
      return range.unit;
    default:
      return undefined;
  }
}

export function isNumericRange(range: ReferenceRange): boolean {
  return (
    range.kind === "between" ||
    range.kind === "lt" ||
    range.kind === "lte" ||
    range.kind === "gt" ||
    range.kind === "gte"
  );
}
