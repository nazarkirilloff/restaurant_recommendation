const cache = new Map<string, Intl.DateTimeFormat>();

function formatter(locale: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = locale + JSON.stringify(opts);
  let f = cache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, opts);
    cache.set(key, f);
  }
  return f;
}

/** "19 Jan 2023" (en-GB) · "19 січ. 2023 р." (uk-UA) */
export function formatDateLong(d: Date, locale = "en-GB"): string {
  return formatter(locale, { day: "numeric", month: "short", year: "numeric" }).format(d);
}

/** "Jan 23" — for chart axis ticks. */
export function formatDateShort(d: Date, locale = "en-GB"): string {
  return formatter(locale, { month: "short", year: "2-digit" }).format(d);
}

/**
 * Builds a calendar date at local midnight. Lab dates are calendar days, not
 * instants — `new Date("2023-01-19")` would be UTC midnight and render as the
 * previous day in timezones west of UTC.
 */
export function localDate(year: number, month1: number, day: number): Date | null {
  const d = new Date(year, month1 - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month1 - 1 || d.getDate() !== day) {
    return null;
  }
  return d;
}

/**
 * Parses a date written as text: year first (`2023-01-19`, `2023/01/19`, optionally
 * with a time part) or day first (`19.01.2023`, `19/01/2023`, `19-01-2023`, `19.01.23`).
 */
export function parseDateText(text: string): Date | null {
  const s = text.trim();
  let m = /^(\d{4})([-./])(\d{1,2})\2(\d{1,2})(?:[T ].*)?$/.exec(s);
  if (m) return localDate(Number(m[1]), Number(m[3]), Number(m[4]));
  m = /^(\d{1,2})([-./])(\d{1,2})\2(\d{4}|\d{2})(?:\s*(?:р\.?|року))?$/.exec(s);
  if (!m) return null;
  const year = Number(m[4]);
  return localDate(m[4].length === 4 ? year : year > (new Date().getFullYear() + 1) % 100 ? 1900 + year : 2000 + year, Number(m[3]), Number(m[1]));
}

/** Digits after the decimal separator in a cell's text ("1.018" → 3, "5,62" → 2). */
export function decimalsOf(text: string): number {
  const m = /[.,](\d+)/.exec(text);
  return m ? m[1].length : 0;
}

const SLASHED = /(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?![\d/])/;
/** "2/10/2025" → "10/2/2025" */
export const dayBeforeMonth = (text: string) => text.replace(SLASHED, "$2/$1/$3");
/**
 * Whether dates with slashes are written month first: "1/25/2025" can't be anything
 * else; nor, for days already measured (`past`), can one that hasn't come yet.
 */
export function isMonthFirst(texts: string[], past: string[] = []): boolean {
  const all = texts.map((s) => SLASHED.exec(s)).filter((m) => m !== null);
  if (!all.length || all.some((m) => Number(m[1]) > 12)) return false;
  if (all.some((m) => Number(m[2]) > 12)) return true;
  const future = (s: string) => +(parseDateText(s) ?? 0) > Date.now() + 864e5;
  const days = past.flatMap((s) => SLASHED.exec(s)?.[0] ?? []);
  return days.some(future) && !days.some((d) => future(dayBeforeMonth(d)));
}
