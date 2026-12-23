import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Trash2, X } from "lucide-react";
import type { DataSheet, HealthEvent, Marker, ParsedWorkbook, Person, RangeMode } from "../types";
import { compareDates } from "../lib/compare";
import { isoDay } from "../lib/dates";
import { downloadFile } from "../lib/exportInBrowser";
import { formatDateLong, parseDateText } from "../lib/format";
import { activeRange, isOutOfRange } from "../lib/ranges";
import { rangeUnit } from "../lib/parseReferenceRange";
import { calendarFile, overdue } from "../lib/retest";
import { useI18n } from "../i18n/I18n";
import { StatusPill } from "./StatusPill";

const field =
  "rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:focus:border-teal-400";
const label = "flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300";
const primary = "rounded-md bg-teal-700 px-3 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-40";
const muted = "text-sm text-slate-500 dark:text-slate-400";

export function Dialog({ title, help, onClose, children }: { title: string; help?: string; onClose: () => void; children: ReactNode }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="tool-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-0 text-left text-slate-900 shadow-xl backdrop:bg-slate-900/50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
    >
      <div className="space-y-4 p-4">
        <header className="flex items-start justify-between gap-3">
          <div>
            <h2 id="tool-title" className="text-lg font-semibold">{title}</h2>
            {help && <p className="text-xs text-slate-500 dark:text-slate-400">{help}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label={t.editor.close} className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

const useName = () => {
  const { lang } = useI18n();
  return (m: Marker) => (lang === "uk" && m.nameUa) || m.nameEn;
};

export function EventsDialog({ events, onChange, onClose }: { events: HealthEvent[]; onChange: (e: HealthEvent[]) => void; onClose: () => void }) {
  const { t } = useI18n();
  const [day, setDay] = useState(isoDay(new Date()));
  const [text, setText] = useState("");
  const date = parseDateText(day);
  const add = (e: FormEvent) => {
    e.preventDefault();
    const clean = text.replace(/\s+/g, " ").trim();
    if (!date || !clean) return;
    onChange([...events, { date, text: clean }].sort((a, b) => +a.date - +b.date));
    setText("");
  };
  return (
    <Dialog title={t.events.title} help={t.events.help} onClose={onClose}>
      <form onSubmit={add} className="flex flex-wrap items-end gap-3">
        <label className={label}>
          {t.row.date}
          <input type="date" required min="1900-01-01" max="2100-12-31" value={day} onChange={(e) => setDay(e.target.value)} className={field} />
        </label>
        <label className={`${label} min-w-48 flex-1`}>
          {t.events.what}
          <input required maxLength={80} value={text} placeholder={t.events.example} onChange={(e) => setText(e.target.value)} className={field} />
        </label>
        <button type="submit" disabled={!date || !text.trim()} className={primary}>{t.events.add}</button>
      </form>
      {events.length === 0 ? (
        <p className={muted}>{t.events.none}</p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {events.map((e, i) => (
            <li key={i} className="flex items-center gap-3 py-2 text-sm">
              <span className="w-28 shrink-0 text-slate-500 tabnum dark:text-slate-400">{formatDateLong(e.date, t.locale)}</span>
              <span className="min-w-0 flex-1 break-words">{e.text}</span>
              <button type="button" onClick={() => onChange(events.filter((_, j) => j !== i))} aria-label={t.events.remove(e.text)} className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-rose-700 dark:hover:bg-slate-800">
                <Trash2 className="h-4 w-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

export function PersonDialog({ person, onSave, onClose }: { person: Person; onSave: (p: Person) => void; onClose: () => void }) {
  const { t } = useI18n();
  const [sex, setSex] = useState<string>(person.sex ?? "");
  const [year, setYear] = useState(person.birthYear ? String(person.birthYear) : "");
  const save = (e: FormEvent) => {
    e.preventDefault();
    onSave({ ...(sex && { sex: sex as Person["sex"] }), ...(year && { birthYear: Number(year) }) });
  };
  return (
    <Dialog title={t.person.title} help={t.person.help} onClose={onClose}>
      <form onSubmit={save} className="flex flex-wrap items-end gap-3">
        <label className={label}>
          {t.person.sex}
          <select value={sex} onChange={(e) => setSex(e.target.value)} className={field}>
            <option value="">{t.person.unset}</option>
            <option value="male">{t.person.male}</option>
            <option value="female">{t.person.female}</option>
          </select>
        </label>
        <label className={label}>
          {t.person.birthYear}
          <input type="number" min={1900} max={new Date().getFullYear()} value={year} onChange={(e) => setYear(e.target.value)} className={`${field} w-28`} />
        </label>
        <button type="submit" className={primary}>{t.editor.save}</button>
      </form>
    </Dialog>
  );
}

export function CompareDialog({ sheet, mode, onClose }: { sheet: DataSheet; mode: RangeMode; onClose: () => void }) {
  const { t } = useI18n();
  const name = useName();
  const last = sheet.dates.length - 1;
  const [a, setA] = useState(Math.max(0, last - 1));
  const [b, setB] = useState(last);
  if (last < 1) {
    return (
      <Dialog title={t.compare.title} onClose={onClose}>
        <p className={muted}>{t.compare.onlyOne}</p>
      </Dialog>
    );
  }
  const { rows, skipped } = compareDates(sheet, sheet.dates[a], sheet.dates[b], mode);
  const pick = (value: number, set: (n: number) => void, text: string, from: number, to: number) => (
    <label className={label}>
      {text}
      <select value={value} onChange={(e) => set(Number(e.target.value))} className={field}>
        {sheet.dates.map((d, i) => i >= from && i <= to && <option key={i} value={i}>{formatDateLong(d, t.locale)}</option>)}
      </select>
    </label>
  );
  const tone = { better: "text-emerald-700 dark:text-emerald-400", worse: "text-rose-700 dark:text-rose-400", neutral: "text-slate-500 dark:text-slate-400" };
  return (
    <Dialog title={`${t.compare.title} · ${sheet.name}`} onClose={onClose}>
      <div className="flex flex-wrap gap-3">
        {pick(a, setA, t.compare.from, 0, b - 1)}
        {pick(b, setB, t.compare.to, a + 1, last)}
      </div>
      {rows.length === 0 ? (
        <p className={muted}>{t.compare.none}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-slate-500 dark:text-slate-400">
              <tr className="border-b border-slate-200 dark:border-slate-800">
                <th className="py-2 pr-3 text-left font-medium">{t.compare.marker}</th>
                <th className="py-2 pr-3 text-right font-medium">{t.compare.from}</th>
                <th className="py-2 pr-3 text-right font-medium">{t.compare.to}</th>
                <th className="py-2 pr-3 text-right font-medium">{t.compare.change}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-b border-slate-100 align-top last:border-b-0 dark:border-slate-800/60">
                  <td className="py-2 pr-3">
                    {name(r.marker)}
                    <span className="block text-xs text-slate-500 dark:text-slate-400">{rangeUnit(activeRange(r.marker, mode).range)}</span>
                  </td>
                  <td className="py-2 pr-3 text-right"><span className="block tabnum">{r.from.raw}</span><StatusPill status={r.fromStatus} size="xs" /></td>
                  <td className="py-2 pr-3 text-right"><span className="block font-medium tabnum">{r.to.raw}</span><StatusPill status={r.toStatus} size="xs" /></td>
                  <td className={`py-2 pr-3 text-right tabnum ${r.change ? tone[r.change.tone] : ""}`} title={r.change ? t.trend(r.change) : undefined}>
                    {r.change ? `${r.change.direction === "up" ? "↗" : "↘"} ${r.change.amount}` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {skipped > 0 && <p className="text-xs text-slate-500 dark:text-slate-400">{t.compare.skipped(skipped)}</p>}
    </Dialog>
  );
}

export function RetestDialog({ workbook, mode, onClose }: { workbook: ParsedWorkbook; mode: RangeMode; onClose: () => void }) {
  const { t } = useI18n();
  const name = useName();
  const [months, setMonths] = useState(12);
  const now = new Date();
  const tomorrow = isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const [day, setDay] = useState(isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7)));
  const [withNames, setWithNames] = useState(false);
  const items = overdue(workbook, mode, months, now);
  const date = parseDateText(day);
  const save = () => {
    if (!date) return;
    const ics = calendarFile(date, t.retest.event, withNames ? items.map((i) => name(i.marker)).join(", ") : "");
    downloadFile(new File([ics], "lab-tests.ics", { type: "text/calendar" }));
  };
  return (
    <Dialog title={t.retest.title} help={t.retest.help} onClose={onClose}>
      <label className="flex items-center gap-2 text-sm">
        {t.retest.after}
        <select value={months} onChange={(e) => setMonths(Number(e.target.value))} className={field}>
          {[3, 6, 12, 24].map((n) => <option key={n} value={n}>{t.retest.months(n)}</option>)}
        </select>
      </label>
      {items.length === 0 ? (
        <p className={muted}>{t.retest.none}</p>
      ) : (
        <>
          <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-800">
            {items.map((i, k) => (
              <li key={k} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 text-sm">
                <span>
                  {name(i.marker)}
                  {(isOutOfRange(i.status) || i.status === "mismatch") && <span className="ml-2 text-xs text-rose-700 dark:text-rose-400">{t.retest.attention}</span>}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">{t.retest.since(formatDateLong(i.last, t.locale))}</span>
              </li>
            ))}
          </ul>
          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <label className={label}>
                {t.retest.remind}
                <input type="date" min={tomorrow} max="2100-12-31" value={day} onChange={(e) => setDay(e.target.value)} className={field} />
              </label>
              <button type="button" onClick={save} disabled={!date || day < tomorrow} className={primary}>{t.retest.download}</button>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={withNames} onChange={(e) => setWithNames(e.target.checked)} className="mt-1 accent-teal-700" />
              <span>{t.retest.names}<span className="block text-xs text-slate-500 dark:text-slate-400">{t.retest.namesHint}</span></span>
            </label>
          </div>
        </>
      )}
    </Dialog>
  );
}
