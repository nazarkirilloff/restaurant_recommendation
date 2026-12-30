import { lazy, Suspense, useLayoutEffect, useState, type FormEvent, type ReactNode } from "react";
import { useApp, type Dialog } from "../app/store";
import { useI18n } from "../i18n/I18n";
import { downloadFile } from "../lib/exportInBrowser";
import { isoDay } from "../lib/dates";
import { parseDateText } from "../lib/format";
import { comparePair } from "../lib/history";
import { calendarFile, overdue } from "../lib/retest";
import { needsLook } from "../lib/rows";
import { showDate, showName, showUnit, showValue, unitOf } from "../lib/show";
import type { ParsedWorkbook, Person } from "../types";
import { Icon } from "../ui/marks";
import { Check, Modal, Segmented, VerdictLine } from "../ui/parts";

const ResultsEditor = lazy(() => import("./Editor").then((m) => ({ default: m.ResultsEditor })));
const PdfImport = lazy(() => import("./PdfReview").then((m) => ({ default: m.PdfImport })));

export function Dialogs() {
  const { dialog } = useApp();
  return dialog ? <Suspense fallback={null}><Body d={dialog} /></Suspense> : null;
}

function Body({ d }: { d: Dialog }) {
  const { t, ask, add, commit, file } = useApp();
  const close = () => ask(null);
  switch (d.k) {
    case "add": return <AddDialog />;
    case "settings": return <SettingsDialog />;
    case "person": return <PersonDialog />;
    case "events": return <EventsDialog />;
    case "retest": return <RetestDialog />;
    case "privacy": return <PrivacyDialog />;
    case "compare": return <CompareDialog a={d.a} b={d.b} />;
    case "editor": return file && <ResultsEditor key={`${d.sheet}${d.date}${d.nth}`} workbook={file} sheet={d.sheet} date={d.date} nth={d.nth} query={d.query} onSave={(from, wb) => { commit(from, wb); close(); }} onClose={close} />;
    case "pdf": return <PdfImport file={d.file} onClose={close} />;
    case "clash": {
      const dates = d.dates.slice(0, 3).map((x) => showDate(x, t)).join(", ") + (d.dates.length > 3 ? "…" : "");
      return <Ask title={t.ui.add.same} text={t.ui.add.sameText(d.n, dates)} no={t.ui.add.keep} onNo={() => add(d.add, { prefer: "old", to: d.to })} yes={t.ui.add.replace} onYes={() => add(d.add, { prefer: "new", to: d.to })} onClose={d.only ? () => window.confirm(t.editor.discard) && close() : close} />;
    }
    case "offer": return <Offer wb={d.wb} />;
    case "ask": return <Ask title={d.title} text={d.text} no={d.no} yes={d.yes} danger onYes={() => { close(); d.run(); }} />;
  }
}

/** Signed in with results on the screen: which profile are they for? */
function Offer({ wb }: { wb: ParsedWorkbook }) {
  const { t, ask, add, addTo, people, person } = useApp();
  const [who, setWho] = useState(person);
  const id = people.some((p) => p.id === who) ? who : person;
  return (
    <Modal title={t.ui.acc.addTitle} onClose={() => window.confirm(t.editor.discard) && ask(null)} foot={
      <><button type="button" className="bt b2" onClick={() => ask(null)}>{t.ui.acc.addNo}</button><button type="button" className="bt b3" onClick={() => (id ? addTo(id, wb) : add(wb))}>{t.ui.acc.addYes}</button></>
    }>
      <p>{t.ui.acc.addText}</p>
      {people.length > 0 && <label className="fd">{t.ui.data.profile}<select className="in" value={id} onChange={(e) => setWho(e.target.value)}>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
    </Modal>
  );
}

/** Closes a dialog about one person when another device deletes them: the next profile isn't who it was opened for. */
function useSamePerson(): boolean {
  const { person, ask } = useApp();
  const [who] = useState(person);
  useLayoutEffect(() => {
    if (person !== who) ask(null);
  }, [person, who, ask]);
  return person === who;
}

/** A question with two answers; Escape changes nothing. */
function Ask({ title, text, yes, no, onYes, onNo, onClose, danger = false }: { title: string; text: string; yes: string; no: string; onYes: () => void; onNo?: () => void; onClose?: () => void; danger?: boolean }) {
  const { ask } = useApp();
  return (
    <Modal title={title} onClose={onClose ?? (() => ask(null))} foot={
      <><button type="button" className="bt b2" onClick={onNo ?? (() => ask(null))}>{no}</button><button type="button" className={danger ? "bt bd" : "bt b3"} onClick={onYes}>{yes}</button></>
    }><p>{text}</p></Modal>
  );
}

function AddDialog() {
  const { t, ask, pickFile, startManual } = useApp();
  return (
    <Modal title={t.ui.add.title} onClose={() => ask(null)}>
      <div className="col"><button type="button" className="bt b3" onClick={pickFile}>{t.ui.start.open}</button><button type="button" className="bt b2" onClick={startManual}>{t.ui.start.manual}</button><p className="mu">{t.ui.start.formats}</p></div>
    </Modal>
  );
}

function PrivacyDialog() {
  const { t, ask } = useApp();
  return (
    <Modal title={t.ui.privacy.title} wide onClose={() => ask(null)}>
      <dl className="prv">{t.ui.privacy.points.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>
    </Modal>
  );
}

function SettingsDialog() {
  const { t, ask, mode, setMode, units, setUnits, dark, setDark, file, demo } = useApp();
  const { lang, setLang } = useI18n();
  const s = t.ui.set;
  const p = file?.person;
  const who = [p?.sex && t.person[p.sex], p?.birthYear && s.born(p.birthYear)].filter(Boolean).join(", ");
  const row = (label: string, body: ReactNode, note?: string) => <div className="st-r"><div><h3>{label}</h3>{note && <p className="mu">{note}</p>}</div>{body}</div>;
  return (
    <Modal title={s.title} onClose={() => ask(null)}>
      {row(s.compare, <Segmented label={s.compare} value={mode} options={[["standard", s.medical], ["biohacker", s.bio]]} onChange={setMode} />, s.bioNote)}
      {file && !demo && row(s.person, <span className="st-p">{who || s.none} <button type="button" className="ln" onClick={() => ask({ k: "person" })}>{s.change}</button></span>, s.personNote)}
      {row(s.units, <Segmented label={s.units} value={units} options={[["si", s.si], ["us", s.us]]} onChange={setUnits} className="sw-v" />)}
      {row(s.language, <Segmented label={s.language} value={lang} options={[["uk", "Українська"], ["en", "English"]]} onChange={setLang} />)}
      {row(s.theme, <Segmented label={s.theme} value={dark ? "dark" : "light"} options={[["light", s.light], ["dark", s.dark]]} onChange={(v) => setDark(v === "dark")} />)}
    </Modal>
  );
}

function PersonDialog() {
  const { t, ask, file, commit } = useApp();
  const [sex, setSex] = useState<string>(file?.person?.sex ?? "");
  const [year, setYear] = useState(file?.person?.birthYear ? String(file.person.birthYear) : "");
  const same = useSamePerson();
  if (!file || !same) return null;
  const save = (e: FormEvent) => {
    e.preventDefault();
    commit(file, { ...file, person: { ...(sex && { sex: sex as Person["sex"] }), ...(year && { birthYear: Number(year) }) } });
    ask(null);
  };
  return (
    <Modal title={t.person.title} help={t.person.help} onClose={() => ask(null)} onSubmit={save} foot={<><button type="button" className="bt b2" onClick={() => ask(null)}>{t.ui.cancel}</button><button type="submit" className="bt b3">{t.ui.save}</button></>}>
      <div className="flds">
        <label className="fd">{t.person.sex}<select className="in" value={sex} onChange={(e) => setSex(e.target.value)}><option value="">{t.person.unset}</option><option value="male">{t.person.male}</option><option value="female">{t.person.female}</option></select></label>
        <label className="fd">{t.person.birthYear}<input className="in" type="number" inputMode="numeric" min={1900} max={new Date().getFullYear()} value={year} onChange={(e) => setYear(e.target.value)} /></label>
      </div>
    </Modal>
  );
}

function EventsDialog() {
  const { t, ask, file, commit } = useApp();
  const [day, setDay] = useState(isoDay(new Date()));
  const [text, setText] = useState("");
  const same = useSamePerson();
  if (!file || !same) return null;
  const date = parseDateText(day);
  const set = (events: typeof file.events) => commit(file, { ...file, events });
  const add = (e: FormEvent) => {
    e.preventDefault();
    const clean = text.replace(/\s+/g, " ").trim();
    if (!date || !clean) return;
    set([...file.events, { date, text: clean }].sort((a, b) => +a.date - +b.date));
    setText("");
  };
  return (
    <Modal title={t.events.title} help={t.events.help} onClose={() => ask(null)} onSubmit={add} foot={<button type="button" className="bt b2" onClick={() => ask(null)}>{t.events.done}</button>}>
      <div className="flds">
        <label className="fd">{t.row.date}<input className="in" type="date" required min="1900-01-01" max="2100-12-31" value={day} onChange={(e) => setDay(e.target.value)} /></label>
        <label className="fd grow">{t.events.what}<input className="in" required maxLength={80} value={text} placeholder={t.events.example} onChange={(e) => setText(e.target.value)} /></label>
        <button type="submit" className="bt b3" disabled={!date || !text.trim()}>{t.events.add}</button>
      </div>
      {file.events.length === 0 ? <p className="mu">{t.events.none}</p> : (
        <ul className="rowz">
          {file.events.map((e, i) => (
            <li key={i}><span className="mu">{showDate(e.date, t)}</span><span className="grow">{e.text}</span>
              <button type="button" className="ib-b" aria-label={t.events.remove(e.text)} onClick={(e) => { e.currentTarget.closest("dialog")?.querySelector("input")?.focus(); set(file.events.filter((_, j) => j !== i)); }}><Icon name="bin" size={18} /></button></li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function RetestDialog() {
  const { t, lang, ask, view, mode } = useApp();
  const [months, setMonths] = useState(12);
  const [now] = useState(() => new Date());
  const plus = (n: number) => isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
  const [day, setDay] = useState(plus(7));
  const [names, setNames] = useState(false);
  if (!view) return null;
  const items = overdue(view, mode, months, now);
  const date = parseDateText(day);
  const save = () => {
    if (!date) return;
    const ics = calendarFile(date, t.retest.event, names ? items.map((i) => showName(i.marker, lang)).join(", ") : "");
    downloadFile(new File([ics], "lab-tests.ics", { type: "text/calendar" }));
  };
  return (
    <Modal title={t.retest.title} help={t.retest.help} onClose={() => ask(null)}>
      <label className="fd fd-l">{t.retest.after}<select className="in" value={months} onChange={(e) => setMonths(Number(e.target.value))}>{[3, 6, 12, 24].map((n) => <option key={n} value={n}>{t.retest.months(n)}</option>)}</select></label>
      {items.length === 0 ? <p className="mu">{t.retest.none}</p> : (
        <>
          <ul className="rowz scroll" tabIndex={0} aria-label={t.retest.title}>
            {items.map((i, k) => <li key={k}><span className="grow">{showName(i.marker, lang)}{needsLook(i.verdict) && <VerdictLine v={i.verdict} source={i.source} size={11} />}</span><span className="mu">{t.retest.since(showDate(i.last, t))}</span></li>)}
          </ul>
          <div className="flds">
            <label className="fd">{t.retest.remind}<input className="in" type="date" min={plus(1)} max="2100-12-31" value={day} onChange={(e) => setDay(e.target.value)} /></label>
            <button type="button" className="bt b3" disabled={!date || day < plus(1)} onClick={save}>{t.retest.download}</button>
          </div>
          <Check label={t.retest.names} hint={t.retest.namesHint} checked={names} onChange={setNames} />
        </>
      )}
    </Modal>
  );
}

function CompareDialog({ a, b }: { a: string; b: string }) {
  const { t, lang, ask, view, rows, mode } = useApp();
  if (!view) return null;
  const list = comparePair(view, rows, mode, a, b);
  const rank = { left: 0, off: 1, returned: 2, other: 3, ok: 4 };
  list.sort((x, y) => rank[x.kind] - rank[y.kind]);
  const day = (s: string) => showDate(parseDateText(s)!, t);
  return (
    <Modal title={`${day(a)} ${t.ui.arch.and} ${day(b)}`} help={t.ui.arch.common(list.length)} wide onClose={() => ask(null)}>
      {list.length === 0 ? <p>{t.compare.none}</p> : (
        <table className="cmp">
          <thead><tr><th scope="col">{t.compare.marker}</th><th scope="col">{day(a)}</th><th scope="col">{day(b)}</th></tr></thead>
          <tbody>
            {list.map((p, i) => (
              <tr key={i}>
                <th scope="row">{showName(p.marker, lang)}<small>{showUnit(unitOf(p.marker, p.range), lang)}</small></th>
                {[p.a, p.b].map((x, j) => <td key={j}><b>{showValue(x.m.raw, lang)}</b><VerdictLine v={x.verdict} source={p.source} size={11} words={p.range.kind === "qualitative"} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
