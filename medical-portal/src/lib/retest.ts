import brand from "../brand.json";
import type { Marker, ParsedWorkbook, RangeMode } from "../types";
import { activeRange } from "./ranges";
import { judge, needsLook, type Verdict } from "./rows";

export interface RetestItem {
  marker: Marker;
  sheet: string;
  last: Date;
  verdict: Verdict;
  source: RangeMode;
}

/** The same day n months earlier; the month's last day when it's shorter. */
export function monthsBefore(d: Date, n: number): Date {
  const first = new Date(d.getFullYear(), d.getMonth() - n, 1);
  const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return new Date(first.getFullYear(), first.getMonth(), Math.min(d.getDate(), lastDay));
}

/**
 * Markers whose last result is at least `months` old, problems first, then the
 * oldest. Values that don't change (blood group) are never listed.
 */
export function overdue(wb: ParsedWorkbook, mode: RangeMode, months: number, today = new Date()): RetestItem[] {
  const limit = monthsBefore(today, months);
  const items: RetestItem[] = [];
  for (const s of wb.data) {
    for (const marker of s.markers) {
      const latest = marker.measurements.at(-1);
      if (!latest || latest.date > limit || marker.standard.kind === "constant") continue;
      items.push({ marker, sheet: s.name, last: latest.date, verdict: judge(latest.value, marker, mode), source: activeRange(marker, mode).source });
    }
  }
  const bad = (i: RetestItem) => (needsLook(i.verdict) ? 0 : 1);
  return items.sort((a, b) => bad(a) - bad(b) || +a.last - +b.last);
}

const pad = (n: number) => String(n).padStart(2, "0");
const day = (d: Date) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
const escape = (s: string) => s.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");

/** Folds lines to 75 octets, as calendars require (never inside a character). */
function fold(line: string): string {
  const enc = new TextEncoder();
  let out = "";
  let size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > 74) {
      out += "\r\n ";
      size = 1;
    }
    out += ch;
    size += n;
  }
  return out;
}

/** An all-day calendar event with a reminder the day before. */
export function calendarFile(date: Date, title: string, details: string, now = new Date()): string {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  const stamp = now.toISOString().replace(/[-:]|\.\d+/g, "");
  return (
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      `PRODID:-//${brand.en}//EN`,
      "BEGIN:VEVENT",
      `UID:${stamp}-${day(date)}@lab-results-portal`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${day(date)}`,
      `DTEND;VALUE=DATE:${day(next)}`,
      `SUMMARY:${escape(title)}`,
      ...(details ? [`DESCRIPTION:${escape(details)}`] : []),
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escape(title)}`,
      "TRIGGER:-P1D",
      "END:VALARM",
      "END:VEVENT",
      "END:VCALENDAR",
    ]
      .map(fold)
      .join("\r\n") + "\r\n"
  );
}
