import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { FileText, Plus, X } from "lucide-react";
import type { ParsedWorkbook } from "../types";
import { addMarker, resultOn, setResults, toMarker, type NewMarker } from "../lib/edit";
import { isoDay } from "../lib/dates";
import { flagStatus } from "../lib/flagStatus";
import { formatDateLong, parseDateText } from "../lib/format";
import { formatRange, rangeUnit } from "../lib/parseReferenceRange";
import { forPerson } from "../lib/person";
import { parseValue } from "../lib/parseValue";
import { matchesQuery } from "../lib/search";
import { useI18n } from "../i18n/I18n";
import { StatusPill } from "./StatusPill";

interface Props {
  /** In the file's own units: what is typed is what gets saved. */
  workbook: ParsedWorkbook;
  sheet: string;
  /** Edit this day (from a marker's history); omitted → today. */
  date?: Date;
  query?: string;
  onSave: (wb: ParsedWorkbook, sheet: string) => void;
  onClose: () => void;
  onPdf: (file: File) => void;
}

const field =
  "rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:focus:border-teal-400";
const label = "flex flex-col gap-1 text-xs font-medium text-slate-600 dark:text-slate-300";
const BLANK: NewMarker = { nameEn: "", nameUa: "", category: "", standard: "", biohacker: "" };

/** Add or correct the results of one day, and add markers the file doesn't have. */
export function ResultsEditor({ workbook, sheet: initialSheet, date: initialDate, query: initialQuery, onSave, onClose, onPdf }: Props) {
  const { t, lang } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(workbook);
  const [sheet, setSheet] = useState(initialSheet);
  const [day, setDay] = useState(isoDay(initialDate ?? new Date()));
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [query, setQuery] = useState(initialQuery ?? "");
  const [adding, setAdding] = useState(workbook.data.every((s) => s.markers.length === 0));
  const [marker, setMarker] = useState<NewMarker>(BLANK);

  useEffect(() => dialog.current?.showModal(), []);

  const current = draft.data.find((s) => s.name === sheet) ?? draft.data[0];
  // Same order as `draft`, with the ranges that hold for this person.
  const judged = useMemo(() => forPerson(draft), [draft]).data.find((s) => s.name === current.name)!;
  const parsedDate = parseDateText(day);
  const today = isoDay(new Date());
  const date = parsedDate && day <= today && parsedDate.getFullYear() >= 1900 ? parsedDate : null;
  const categories = useMemo(() => [...new Set(draft.data.flatMap((s) => s.categories))], [draft]);
  const key = (s: string, i: number) => JSON.stringify([s, i]);
  const dirty = Object.keys(typed).length > 0 || draft !== workbook || marker.nameEn !== "" || marker.nameUa !== "";

  const close = () => {
    if (!dirty || window.confirm(t.editor.discard)) onClose();
  };

  // Typed values belong to the day they were typed for, so changing the day of
  // existing results loads that day instead of carrying the text over.
  const changeDay = (next: string) => {
    if (initialDate && Object.keys(typed).length > 0 && !window.confirm(t.editor.discard)) return;
    if (initialDate) setTyped({});
    setDay(next);
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!date) return;
    let next = draft;
    for (const s of draft.data) {
      const entries = s.markers.flatMap((_, i) => {
        const text = typed[key(s.name, i)];
        return text === undefined ? [] : [{ marker: i, text }];
      });
      if (entries.length) next = setResults(next, s.name, date, entries);
    }
    onSave(next, sheet);
  };

  const name = (marker.nameEn || marker.nameUa).trim();
  const duplicate = current.markers.some((m) => [m.nameEn, m.nameUa].some((n) => n && n.toLowerCase() === name.toLowerCase()));
  const add = () => {
    if (!name || duplicate) return;
    setDraft(addMarker(draft, sheet, marker));
    setMarker(BLANK);
    setQuery("");
    setAdding(false);
  };
  const preview = name ? toMarker(marker, sheet).standard : null;

  return (
    <dialog
      ref={dialog}
      aria-labelledby="editor-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      className="m-auto h-full max-h-[44rem] w-full max-w-3xl rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
    >
      <form onSubmit={save} className="flex h-full flex-col">
        <header className="space-y-3 border-b border-slate-200 p-4 dark:border-slate-800">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="editor-title" className="text-lg font-semibold">{t.editor.title}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t.editor.help}</p>
            </div>
            <button type="button" onClick={close} aria-label={t.editor.close} className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className={label}>
              {t.editor.date}
              <input type="date" required min="1900-01-01" max={today} value={day} onChange={(e) => changeDay(e.target.value)} className={field} />
            </label>
            {draft.data.length > 1 && (
              <label className={label}>
                {t.editor.sheet}
                <select value={sheet} onChange={(e) => setSheet(e.target.value)} className={field}>
                  {draft.data.map((s) => <option key={s.name}>{s.name}</option>)}
                </select>
              </label>
            )}
            <label className={`${label} min-w-40 flex-1`}>
              {t.search.label}
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} className={field} />
            </label>
            {!initialDate && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-teal-700 px-3 py-1.5 text-sm font-medium text-teal-700 focus-within:ring-2 focus-within:ring-teal-500 hover:bg-teal-50 dark:border-teal-400 dark:text-teal-300 dark:hover:bg-teal-950/40">
                <FileText className="h-4 w-4" aria-hidden />
                {t.pdf.import}
                <input
                  type="file"
                  accept=".pdf"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file && (!dirty || window.confirm(t.editor.discard))) onPdf(file);
                  }}
                />
              </label>
            )}
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4">
          {current.markers.length === 0 && <p className="py-4 text-sm text-slate-500 dark:text-slate-400">{t.editor.noMarkers}</p>}
          <ul>
            {current.markers.map((m, i) => {
              if (!matchesQuery(m, query)) return null;
              const k = key(sheet, i);
              const saved = resultOn(m, date);
              const text = typed[k] ?? saved;
              const value = parseValue(text);
              const latest = m.measurements.filter((x) => !date || x.date < date).at(-1);
              const [first, second] = lang === "uk" && m.nameUa ? [m.nameUa, m.nameEn] : [m.nameEn, m.nameUa];
              return (
                <li key={k} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 py-2 last:border-b-0 dark:border-slate-800">
                  <label htmlFor={`result-${i}`} className="min-w-40 flex-1">
                    <span className="block text-sm font-medium">{first}</span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      {second && `${second} · `}{formatRange(judged.markers[i].standard)}
                      {latest && ` · ${t.editor.previous(latest.raw, formatDateLong(latest.date, t.locale))}`}
                    </span>
                  </label>
                  <span className="w-28 text-right">
                    {value.kind !== "empty" && <StatusPill status={flagStatus(value, judged.markers[i].standard)} size="xs" />}
                  </span>
                  <input
                    id={`result-${i}`}
                    value={text}
                    maxLength={60}
                    autoComplete="off"
                    onChange={(e) => setTyped((x) => ({ ...x, [k]: e.target.value }))}
                    className={`${field} w-28 text-right tabnum`}
                  />
                  <span className="w-16 truncate text-xs text-slate-500 dark:text-slate-400">{rangeUnit(m.standard)}</span>
                </li>
              );
            })}
          </ul>

          <div className="py-4">
            {!adding ? (
              <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1.5 text-sm font-medium text-teal-700 hover:underline dark:text-teal-300">
                <Plus className="h-4 w-4" aria-hidden />{t.editor.addMarker}
              </button>
            ) : (
              <fieldset className="grid gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-2 dark:border-slate-800">
                <legend className="px-1 text-sm font-medium">{t.editor.addMarker}</legend>
                {(["nameEn", "nameUa", "category", "standard", "biohacker"] as const).map((f) => (
                  <label key={f} className={label}>
                    {t.editor.fields[f]}
                    <input
                      value={marker[f]}
                      maxLength={120}
                      placeholder={t.editor.examples[f]}
                      list={f === "category" ? "editor-categories" : undefined}
                      onChange={(e) => setMarker({ ...marker, [f]: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter") return;
                        e.preventDefault();
                        add();
                      }}
                      className={field}
                    />
                  </label>
                ))}
                <datalist id="editor-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
                <div className="flex flex-col items-start justify-end gap-1">
                  <button type="button" onClick={add} disabled={!name || duplicate} className="rounded-md border border-teal-700 px-3 py-1.5 text-sm font-medium text-teal-700 hover:bg-teal-50 disabled:opacity-40 dark:border-teal-400 dark:text-teal-300 dark:hover:bg-teal-950/40">
                    {t.editor.add}
                  </button>
                </div>
                <p aria-live="polite" className="text-xs text-slate-500 sm:col-span-2 dark:text-slate-400">
                  {duplicate ? t.editor.duplicate : preview?.kind === "qualitative" ? t.editor.textRange(preview.expected) : preview?.kind === "none" ? t.editor.noRange : ""}
                </p>
              </fieldset>
            )}
          </div>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 p-4 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400" role="status">
            {date ? t.editor.saveHint : t.editor.badDate}
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={close} className="rounded-md px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-800">{t.editor.cancel}</button>
            <button type="submit" disabled={!date || (!Object.keys(typed).length && draft === workbook)} className="rounded-md bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-40">
              {t.editor.save}
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
