import { useEffect, useRef, useState, type FormEvent } from "react";
import { TriangleAlert, X } from "lucide-react";
import type { ParsedWorkbook } from "../types";
import { isoDay } from "../lib/dates";
import { resultOn, toMarker } from "../lib/edit";
import { flagStatus } from "../lib/flagStatus";
import { parseDateText } from "../lib/format";
import { applyImport, newMarkerFor, type ImportRow } from "../lib/importRows";
import { matchRows, rangeDiffers, valueFor } from "../lib/matchMarker";
import { formatRange, rangeUnit } from "../lib/parseReferenceRange";
import { forPerson } from "../lib/person";
import { parseValue } from "../lib/parseValue";
import { readPdf, type PdfError } from "../lib/readPdf";
import { useI18n } from "../i18n/I18n";
import { StatusPill } from "./StatusPill";

interface Props {
  file: File;
  workbook: ParsedWorkbook;
  onSave: (wb: ParsedWorkbook, sheet: string) => void;
  onClose: () => void;
}

const field =
  "rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:focus:border-teal-400";

/** Reads a lab PDF and lets the user check every line before anything is added. */
export function PdfImport({ file, workbook: given, onSave, onClose }: Props) {
  const { t, lang } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [workbook] = useState(given);
  // Same order as `workbook`, with the ranges that hold for this person.
  const [judged] = useState(() => forPerson(given));
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [error, setError] = useState<PdfError | null>(null);
  const [day, setDay] = useState("");
  const [guessed, setGuessed] = useState(false);

  useEffect(() => dialog.current?.showModal(), []);
  useEffect(() => {
    let cancelled = false;
    void readPdf(file).then((r) => {
      if (cancelled) return;
      if (!r.ok) return setError(r.error);
      setRows(
        matchRows(r.report.rows, workbook).map((match) => ({
          match,
          target: match.target,
          value: match.value,
          use: match.issue !== "unitMismatch",
        })),
      );
      if (r.report.date) {
        setDay(isoDay(r.report.date));
        setGuessed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [file, workbook]);

  const today = isoDay(new Date());
  const parsed = parseDateText(day);
  const date = parsed && day <= today && parsed.getFullYear() >= 1900 ? parsed : null;
  const markerAt = (r: ImportRow) => (r.target ? workbook.data.find((s) => s.name === r.target!.sheet)!.markers[r.target.marker] : null);
  const targetKey = (x: ImportRow["target"]) => (x ? `${workbook.data.findIndex((s) => s.name === x.sheet)}:${x.marker}` : "new");
  const change = (i: number, patch: Partial<ImportRow>) => setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const used = rows?.filter((r) => r.use) ?? [];
  const twice = (r: ImportRow) => r.use && !!r.target && used.filter((u) => targetKey(u.target) === targetKey(r.target)).length > 1;
  const canSave = !!date && used.length > 0 && !used.some(twice) && used.every((r) => parseValue(r.value).kind !== "empty");

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    const first = used[0];
    onSave(applyImport(workbook, rows!, date), first.target?.sheet ?? first.match.sheet);
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="pdf-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={`m-auto w-full max-w-4xl rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 ${rows ? "h-full max-h-[46rem]" : ""}`}
    >
      <form onSubmit={save} className="flex h-full flex-col">
        <header className="space-y-3 border-b border-slate-200 p-4 dark:border-slate-800">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id="pdf-title" className="text-lg font-semibold">{rows ? t.pdf.title : t.pdf.import}</h2>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">{file.name}{rows && ` · ${t.pdf.found(rows.length)}`}</p>
            </div>
            <button type="button" onClick={onClose} aria-label={t.editor.close} className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>
          {rows && (
            <>
              <p className="flex gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{t.pdf.help}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-sm font-medium">
                  {t.editor.date}
                  <input type="date" required min="1900-01-01" max={today} value={day} onChange={(e) => { setDay(e.target.value); setGuessed(false); }} className={field} />
                </label>
                <span className="text-xs text-slate-500 dark:text-slate-400" role="status">
                  {guessed ? t.pdf.dateGuess : day === "" ? t.pdf.dateMissing : date ? "" : t.editor.badDate}
                </span>
              </div>
            </>
          )}
        </header>

        {!rows && (
          <p role={error ? "alert" : "status"} className="p-6 text-sm">
            {error ? t.pdf.errors[error] : t.pdf.reading}
          </p>
        )}

        {rows && (
          <ul className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto px-4 dark:divide-slate-800">
            {rows.map((r, i) => {
              const { row } = r.match;
              const marker = markerAt(r);
              const fresh = newMarkerFor(r.match, workbook);
              const range = marker ? judged.data.find((s) => s.name === r.target!.sheet)!.markers[r.target!.marker].standard : toMarker(fresh, r.match.sheet).standard;
              const unit = marker ? rangeUnit(marker.standard) ?? rangeUnit(marker.biohacker) : row.unit;
              const value = parseValue(r.value);
              const existing = marker ? resultOn(marker, date) : "";
              const auto = valueFor(row, marker);
              const notes = [
                twice(r) && t.pdf.twice,
                auto.issue === "converted" && r.value === auto.value && t.pdf.converted(`${row.value} ${row.unit}`),
                auto.issue === "unitMismatch" && !r.use && (row.unit ? t.pdf.unitMismatch : t.pdf.noUnit),
                marker && rangeDiffers(row, marker) && t.pdf.rangeDiffers,
                existing && r.use && existing !== r.value && t.pdf.replaces(existing),
              ].filter((x): x is string => !!x);
              return (
                <li key={i} className={`grid items-start gap-x-3 gap-y-2 py-3 sm:grid-cols-[auto_1fr_1fr_auto] ${r.use ? "" : "opacity-70"}`}>
                  <input
                    type="checkbox"
                    checked={r.use}
                    onChange={(e) => change(i, { use: e.target.checked })}
                    aria-label={t.pdf.use(row.name)}
                    className="mt-1 h-4 w-4 accent-teal-700"
                  />
                  <div className="min-w-0 text-sm">
                    <span className="block break-words font-medium">{row.name}</span>
                    <span className="block break-words text-xs text-slate-500 dark:text-slate-400">
                      {t.pdf.onReport} {row.value} {row.unit}{row.range && ` · ${t.pdf.range} ${row.range}`}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <select
                      aria-label={t.pdf.target(row.name)}
                      value={targetKey(r.target)}
                      onChange={(e) => {
                        const [s, m] = e.target.value.split(":").map(Number);
                        const target = e.target.value === "new" ? null : { sheet: workbook.data[s].name, marker: m };
                        const v = valueFor(row, target ? workbook.data[s].markers[m] : null);
                        change(i, { target, value: v.value, use: v.issue !== "unitMismatch" });
                      }}
                      className={`${field} w-full`}
                    >
                      <option value="new">{t.pdf.newNamed((lang === "uk" && fresh.nameUa) || fresh.nameEn)}</option>
                      {workbook.data.map((s, si) => s.markers.length > 0 && (
                        <optgroup key={s.name} label={s.name}>
                          {s.markers.map((m, mi) => <option key={mi} value={`${si}:${mi}`}>{(lang === "uk" && m.nameUa) || m.nameEn}</option>)}
                        </optgroup>
                      ))}
                    </select>
                    {notes.map((n) => <p key={n} className="mt-1 text-xs text-amber-700 dark:text-amber-300">{n}</p>)}
                  </div>
                  <div className="flex items-center gap-2 sm:justify-end">
                    <input
                      aria-label={t.pdf.value(row.name)}
                      value={r.value}
                      maxLength={60}
                      onChange={(e) => change(i, { value: e.target.value })}
                      className={`${field} w-24 text-right tabnum`}
                    />
                    <span className="w-16 truncate text-xs text-slate-500 dark:text-slate-400" title={formatRange(range)}>{unit}</span>
                    <span className="w-24">{r.use && value.kind !== "empty" && <StatusPill status={flagStatus(value, range)} size="xs" />}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <footer className="flex justify-end gap-2 border-t border-slate-200 p-4 dark:border-slate-800">
          <button type="button" onClick={onClose} className="rounded-md px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-800">{rows ? t.editor.cancel : t.editor.close}</button>
          {rows && (
            <button type="submit" disabled={!canSave} className="rounded-md bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-40">
              {t.pdf.add(used.length)}
            </button>
          )}
        </footer>
      </form>
    </dialog>
  );
}
