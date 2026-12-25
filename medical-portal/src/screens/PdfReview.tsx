import { useEffect, useState, type FormEvent } from "react";
import { useApp } from "../app/store";
import { identified } from "../cabinet/vaultDoc";
import { isoDay } from "../lib/dates";
import { commaOf, ownUnit, typed } from "../lib/comparable";
import { emptyWorkbook, resultOn, toMarker } from "../lib/edit";
import { parseDateText } from "../lib/format";
import { applyImport, loneLimit, newMarkerFor, startsTicked, type ImportRow } from "../lib/importRows";
import { matchRows, rangeDiffers, valueFor } from "../lib/matchMarker";
import { rangeUnit } from "../lib/parseReferenceRange";
import { forPerson } from "../lib/person";
import { parseValue } from "../lib/parseValue";
import { readPdf, type PdfError } from "../lib/readPdf";
import { judge } from "../lib/rows";
import { showName, showSheet, showUnit } from "../lib/show";
import { Modal, VerdictLine } from "../ui/parts";

/** Reads a lab PDF and lets the person check every line before anything is added. */
export function PdfImport({ file, onClose }: { file: File; onClose: () => void }) {
  const { t, lang, file: open, demo, commit, toast, go } = useApp();
  const [workbook] = useState(() => (open && !demo ? open : emptyWorkbook()));
  // Same order as `workbook`, with the ranges that hold for this person.
  const [judged] = useState(() => forPerson(workbook));
  const [comma] = useState(() => commaOf(workbook));
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [error, setError] = useState<PdfError | null>(null);
  const [day, setDay] = useState("");
  const [guessed, setGuessed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void readPdf(file).then((r) => {
      if (cancelled) return;
      if (!r.ok) return setError(r.error);
      setRows(matchRows(r.report.rows, workbook).map((match) => ({ match, target: match.target, value: match.value, use: startsTicked(match) })));
      setSkipped(r.report.skipped);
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
  const targetKey = (x: ImportRow["target"]) => (x ? `${workbook.data.findIndex((s) => s.name === x.sheet)}:${x.marker}` : "new");
  const change = (i: number, patch: Partial<ImportRow>) => setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const used = rows?.filter((r) => r.use) ?? [];
  const twice = (r: ImportRow) => r.use && !!r.target && used.filter((u) => targetKey(u.target) === targetKey(r.target)).length > 1;
  const canSave = !!date && used.length > 0 && !used.some(twice) && used.every((r) => parseValue(r.value).kind !== "empty");
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    commit(workbook, identified(applyImport(workbook, rows!, date)));
    toast(t.ui.add.added(used.length));
    onClose();
    go({ at: "over" });
  };

  return (
    <Modal title={rows ? t.pdf.title : t.pdf.import} help={<>{file.name}{rows && `. ${t.pdf.found(rows.length)}`}</>} wide tall={!!rows} onClose={onClose} onSubmit={save} foot={
      <>
        <button type="button" className="bt b2" onClick={onClose}>{rows ? t.editor.cancel : t.editor.close}</button>
        {rows && <button type="submit" className="bt b3" disabled={!canSave}>{t.pdf.add(used.length)}</button>}
      </>
    }>
      {!rows && <p role={error ? "alert" : "status"}>{error ? t.pdf.errors[error] : t.pdf.reading}</p>}
      {rows && (
        <>
          <p className="warn">{t.pdf.help}</p>
          <div className="flds">
            <label className="fd">{t.editor.date}<input className="in" type="date" required min="1900-01-01" max={today} value={day} onChange={(e) => { setDay(e.target.value); setGuessed(false); }} /></label>
            <p className="mu grow" role="status">{guessed ? t.pdf.dateGuess : day === "" ? t.pdf.dateMissing : date ? "" : t.editor.badDate}</p>
          </div>
          {skipped.length > 0 && <div className="unr"><p>{t.pdf.skipped}</p><ul>{skipped.slice(0, 30).map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
          <ul className="pdf">
            {rows.map((r, i) => {
              const { row } = r.match;
              const marker = r.target ? workbook.data.find((s) => s.name === r.target!.sheet)!.markers[r.target.marker] : null;
              const fresh = newMarkerFor(r.match, workbook);
              const target = marker ? judged.data.find((s) => s.name === r.target!.sheet)!.markers[r.target!.marker] : toMarker(fresh, r.match.sheet);
              const unit = marker ? (rangeUnit(marker.standard) ?? rangeUnit(marker.biohacker)) : row.unit;
              // What applyImport will save: a marker without a range gets the unit of the report.
              const { value, marker: judgeBy } = typed(unit || !row.unit || ownUnit(r.value) ? r.value : `${r.value} ${row.unit}`, target, comma);
              const existing = marker ? resultOn(marker, date) : "";
              const auto = valueFor(row, marker);
              const notes = [
                !row.value && !r.value && t.pdf.missing,
                !r.use && loneLimit(r.match) && t.pdf.loneLimit,
                twice(r) && t.pdf.twice,
                auto.issue === "converted" && r.value === auto.value && t.pdf.converted(`${row.value} ${row.unit}`),
                auto.issue === "unitMismatch" && !r.use && (row.unit ? t.pdf.unitMismatch : t.pdf.noUnit),
                marker && rangeDiffers(row, marker) && t.pdf.rangeDiffers,
                existing && r.use && existing !== r.value && t.pdf.replaces(existing),
              ].filter((x): x is string => !!x);
              return (
                <li key={i} className={r.use ? "" : "off"}>
                  <label className="pdf-n"><input type="checkbox" checked={r.use} onChange={(e) => change(i, { use: e.target.checked })} aria-label={t.pdf.use(row.name)} /><span><b>{row.name}</b><small>{t.pdf.onReport} {row.value || "?"} {row.unit}{row.range && `, ${t.pdf.range} ${row.range}`}</small></span></label>
                  <div className="pdf-t">
                    <select className="in" aria-label={t.pdf.target(row.name)} value={targetKey(r.target)} onChange={(e) => {
                      const [s, m] = e.target.value.split(":").map(Number);
                      const target = e.target.value === "new" ? null : { sheet: workbook.data[s].name, marker: m };
                      const v = valueFor(row, target ? workbook.data[s].markers[m] : null);
                      change(i, { target, value: v.value, use: startsTicked({ ...r.match, ...v }) });
                    }}>
                      <option value="new">{t.pdf.newNamed((lang === "uk" && fresh.nameUa) || fresh.nameEn)}</option>
                      {workbook.data.map((s, si) => s.markers.length > 0 && (
                        <optgroup key={s.name} label={showSheet(s.name, t)}>{s.markers.map((m, mi) => <option key={mi} value={`${si}:${mi}`}>{showName(m, lang)}</option>)}</optgroup>
                      ))}
                    </select>
                    {notes.map((n) => <p key={n} className="mu">{n}</p>)}
                  </div>
                  <div className="pdf-v">
                    <input className="in" aria-label={t.pdf.value(row.name)} value={r.value} maxLength={60} onChange={(e) => change(i, { value: e.target.value })} /> <span className="mu">{showUnit(unit, lang)}</span>
                    {r.use && value.kind !== "empty" && <VerdictLine v={judge(value, judgeBy, "standard")} source="standard" words={judgeBy.standard.kind === "qualitative"} size={13} />}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Modal>
  );
}
