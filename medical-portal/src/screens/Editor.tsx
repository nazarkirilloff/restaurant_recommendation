import { useMemo, useState, type FormEvent } from "react";
import { useApp } from "../app/store";
import { commaOf, typed as read } from "../lib/comparable";
import { addMarker, resultOn, setResults, toMarker, type NewMarker } from "../lib/edit";
import { isoDay } from "../lib/dates";
import { parseDateText } from "../lib/format";
import { rangeUnit } from "../lib/parseReferenceRange";
import { forPerson } from "../lib/person";
import { judge } from "../lib/rows";
import { matchesQuery } from "../lib/search";
import { fullName, showDate, showName, showRange, showSheet, showUnit, showValue } from "../lib/show";
import type { ParsedWorkbook } from "../types";
import { Modal, VerdictLine } from "../ui/parts";

interface Props {
  /** In the file's own units: what is typed is what gets saved. */
  workbook: ParsedWorkbook;
  sheet?: string;
  /** Edit this day (from a marker's history); omitted → today. */
  date?: Date;
  /** Which of that day's results, if there are several. */
  nth?: number;
  query?: string;
  onSave: (from: ParsedWorkbook, wb: ParsedWorkbook) => void;
  onClose: () => void;
}
const BLANK: NewMarker = { nameEn: "", nameUa: "", category: "", standard: "", biohacker: "" };

/** Add or correct the results of one day, and add markers the file doesn't have. */
export function ResultsEditor({ workbook: given, sheet: initialSheet, date: initialDate, nth: initialNth, query: initialQuery, onSave, onClose }: Props) {
  const { t, lang } = useApp();
  // What was open when the dialog opened; a sync meanwhile must not move rows under the typed values.
  const [workbook] = useState(given);
  const [draft, setDraft] = useState(workbook);
  const [sheet, setSheet] = useState(initialSheet ?? workbook.data[0].name);
  const [day, setDay] = useState(isoDay(initialDate ?? new Date()));
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [query, setQuery] = useState(initialQuery ?? "");
  const [adding, setAdding] = useState(workbook.data.every((s) => s.markers.length === 0));
  const [marker, setMarker] = useState<NewMarker>(BLANK);

  const current = draft.data.find((s) => s.name === sheet) ?? draft.data[0];
  // Same order as `draft`, with the ranges that hold for this person.
  const judged = useMemo(() => forPerson(draft), [draft]).data.find((s) => s.name === current.name)!;
  const comma = useMemo(() => commaOf(draft), [draft]);
  const parsed = parseDateText(day);
  const today = isoDay(new Date());
  const date = parsed && day <= today && parsed.getFullYear() >= 1900 ? parsed : null;
  const categories = useMemo(() => [...new Set(draft.data.flatMap((s) => s.categories))], [draft]);
  const nth = initialDate && day === isoDay(initialDate) ? initialNth : undefined;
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
        return text === undefined ? [] : [{ marker: i, text, nth }];
      });
      if (entries.length) next = setResults(next, s.name, date, entries);
    }
    onSave(workbook, next);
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
    <Modal title={t.editor.title} help={t.editor.help} wide tall onClose={close} onSubmit={save} foot={
      <>
        <p className="er grow" role="status">{date ? "" : t.editor.badDate}</p>
        <button type="button" className="bt b2" onClick={close}>{t.editor.cancel}</button>
        <button type="submit" className="bt b3" disabled={!date || (!Object.keys(typed).length && draft === workbook)}>{t.editor.save}</button>
      </>
    }>
      <div className="flds stick">
        <label className="fd">{t.editor.date}<input className="in" type="date" required min="1900-01-01" max={today} value={day} onChange={(e) => changeDay(e.target.value)} /></label>
        {draft.data.length > 1 && <label className="fd">{t.editor.sheet}<select className="in" value={sheet} onChange={(e) => setSheet(e.target.value)}>{draft.data.map((s) => <option key={s.name} value={s.name}>{showSheet(s.name, t)}</option>)}</select></label>}
        {current.markers.length > 0 && <label className="fd grow">{t.ui.list.findLabel}<input className="in" type="search" maxLength={80} value={query} onChange={(e) => setQuery(e.target.value)} /></label>}
      </div>
      {current.markers.length === 0 && <p className="mu">{t.editor.noMarkers}</p>}
      <ul className="edt">
        {current.markers.map((m, i) => {
          if (!matchesQuery(m, query)) return null;
          const k = key(sheet, i);
          const text = typed[k] ?? resultOn(m, date, nth);
          const { value, marker: mine } = read(text, judged.markers[i], comma);
          const { kind } = mine.standard;
          const latest = m.measurements.filter((x) => !date || x.date < date).at(-1);
          return (
            <li key={k}>
              <label htmlFor={`r-${i}`}>
                <b>{showName(m, lang)}</b>{fullName(m, lang) && <small className="vh">{fullName(m, lang)}</small>}
                <small>{kind !== "none" && kind !== "constant" && `${t.ui.verdict.range} ${showRange(mine.standard, t, lang)} ${showUnit(rangeUnit(mine.standard), lang)}`}</small>
                {latest && <small>{t.editor.previous(showValue(latest.raw, lang), showDate(latest.date, t))}</small>}
              </label>
              <input id={`r-${i}`} className="in" value={text} maxLength={60} autoComplete="off" onChange={(e) => setTyped((x) => ({ ...x, [k]: e.target.value }))} />
              <span className="edt-v">{value.kind !== "empty" && <VerdictLine v={judge(value, mine, "standard")} source="standard" words={kind === "qualitative"} size={13} />}</span>
            </li>
          );
        })}
      </ul>
      {!adding ? <button type="button" className="ln" onClick={() => setAdding(true)}>{t.editor.addMarker}</button> : (
        <fieldset className="newm">
          <legend>{t.editor.addMarker}</legend>
          {(["nameEn", "nameUa", "category", "standard", "biohacker"] as const).map((f) => (
            <label key={f} className="fd">{t.editor.fields[f]}
              <input className="in" value={marker[f]} maxLength={120} placeholder={t.editor.examples[f]} list={f === "category" ? "editor-categories" : undefined}
                onChange={(e) => setMarker({ ...marker, [f]: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  add();
                }} />
            </label>
          ))}
          <datalist id="editor-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          <button type="button" className="bt b2" disabled={!name || duplicate} onClick={add}>{t.editor.add}</button>
          <p aria-live="polite" className="mu">{duplicate ? t.editor.duplicate : preview?.kind === "qualitative" ? t.editor.textRange(preview.expected) : preview?.kind === "none" ? t.editor.noRange : ""}</p>
        </fieldset>
      )}
    </Modal>
  );
}
