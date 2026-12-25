// One A4 page for the doctor. Prints without the rest of the site (styles.css, @media print).
import { useMemo, useState } from "react";
import { useApp } from "../app/store";
import { courses } from "../lib/history";
import { bySeverity, count, groupRows, isOff, needsLook, type Row } from "../lib/rows";
import { showDate, showName, showRange, showSheet, showValue, showVerdict } from "../lib/show";
import { Check, groupTitle, Head, hasLimits, RowBar, unitText } from "../ui/parts";
import { Sign, signOf } from "../ui/marks";

export function Report() {
  const { t, lang, rows, groups, latest, mode, target, view, file, setMode } = useApp();
  const r = t.ui.rep;
  const [show, setShow] = useState({ off: true, returned: true, ok: true, questions: true, full: false });
  const moved = useMemo(() => courses(rows, mode), [rows, mode]);
  if (!latest || !view) return <Head title={r.title}><p>{t.ui.arch.emptyText}</p></Head>;
  const off = rows.filter((x) => isOff(x.verdict)).sort(bySeverity);
  const odd = rows.filter((x) => needsLook(x.verdict) && !isOff(x.verdict));
  const judged = rows.filter((x) => isOff(x.verdict) || x.verdict.tone === "ok").length;
  const back = moved.returned;
  const first = back.length ? back.flatMap((m) => m.points.slice(0, 1)).reduce((d, p) => (p.m.date < d ? p.m.date : d), latest) : null;
  const sex = file?.person?.sex;
  const dev = (x: Row) => (x.verdict.tone === "high" || x.verdict.tone === "low" ? showVerdict(x.verdict, t, lang, { target: target && x.source === "biohacker" }) : "");
  const opts = [["off", r.oOff], ["returned", r.oReturned], ["ok", r.oOk], ["questions", r.oQuestions], ["full", r.oFull]] as const;
  return (
    <>
      <Head title={r.title} actions={<button type="button" className="bt b3" onClick={() => window.print()}>{r.print}</button>}><p>{r.lead}</p></Head>
      <div className="rp">
        <article className="a4" aria-label={r.heading(showDate(latest, t))}>
          <h2>{r.heading(showDate(latest, t))}</h2>
          <p className="a4-p"><span>{r.name}: <i /></span><span>{r.born}: <i /></span><span>{r.sex}: {sex ? r[sex] : <i />}</span></p>
          {show.off && (
            <section>
              <h3>{r.off(off.length)}</h3>
              {off.length ? (
                <table>
                  <thead><tr><th scope="col">{r.marker}</th><th scope="col">{t.ui.list.result}</th><th scope="col">{r.range}</th><th scope="col">{r.dev}</th><th scope="col" className="a4-b">{t.ui.list.versus}</th></tr></thead>
                  <tbody>
                    {off.map((x) => (
                      <tr key={x.id}>
                        <th scope="row">{showName(x.marker, lang)}{+x.latest.date !== +latest && <small>{showDate(x.latest.date, t)}</small>}</th>
                        <td><b>{showValue(x.latest.raw, lang)}</b> {unitText(x, lang)}</td><td>{showRange(x.range, t, lang)}</td>
                        <td><span className="st"><Sign kind={signOf(x.verdict)} size={11} />{dev(x)}</span></td>
                        <td className="a4-b">{hasLimits(x) && <RowBar r={x} />}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p>{r.noOff}</p>}
              {odd.length > 0 && <p><b>{r.odd}:</b> {odd.map((x) => `${showName(x.marker, lang)}: ${showValue(x.latest.raw, lang)}`).join("; ")}</p>}
            </section>
          )}
          {show.returned && back.length > 0 && first && (
            <section><h3>{r.returned(showDate(first, t), back.length)}</h3><p>{back.map(({ row, points }) => `${showName(row.marker, lang)} ${showValue(points[0].m.raw, lang)} → ${showValue(points.at(-1)!.m.raw, lang)}`).join("; ")}</p></section>
          )}
          {show.ok && (
            <section><h3>{r.ok(count(rows, "ok"), judged)}</h3>
              <ul className="a4-g">{groups.filter((g) => count(g.rows, "ok")).map((g) => <li key={g.id}><b>{groupTitle(g, t, lang)}</b>: {g.rows.filter((x) => x.verdict.tone === "ok").map((x) => `${showName(x.marker, lang)} ${showValue(x.latest.raw, lang)}`).join(", ")}</li>)}</ul>
            </section>
          )}
          {view.events.length > 0 && <section><h3>{r.events}</h3><p>{view.events.map((e) => `${showDate(e.date, t)}: ${e.text}`).join("; ")}</p></section>}
          {show.questions && <section className="a4-q"><h3>{r.questions}</h3><i /><i /><i /></section>}
          {show.full && (
            <section className="a4-f"><h3>{r.full}</h3>
              <table>
                <thead><tr><th scope="col">{r.marker}</th><th scope="col">{t.ui.list.result}</th><th scope="col">{r.range}</th><th scope="col">{t.row.date}</th></tr></thead>
                {[...new Set(rows.map((x) => x.sheet))].flatMap((s) => groupRows(rows.filter((x) => x.sheet === s))).map((g) => (
                  <tbody key={g.id}>
                    <tr><th colSpan={4} scope="rowgroup" className="a4-h">{g.system === "other" ? groupTitle(g, t, lang) : `${showSheet(g.sheet, t)}: ${groupTitle(g, t, lang)}`}</th></tr>
                    {g.rows.map((x) => <tr key={x.id}><th scope="row">{showName(x.marker, lang)}</th><td><Sign kind={signOf(x.verdict)} size={9} /> <b>{showValue(x.latest.raw, lang)}</b> {unitText(x, lang)}</td><td>{showRange(x.range, t, lang)}</td><td>{showDate(x.latest.date, t)}</td></tr>)}
                  </tbody>
                ))}
              </table>
            </section>
          )}
          <p className="a4-n">{r.foot(target ? r.target : r.medical)}</p>
        </article>
        <aside className="card">
          <h2>{r.what}</h2>
          {opts.map(([k, label]) => <Check key={k} label={label} checked={show[k]} onChange={(v) => setShow({ ...show, [k]: v })} />)}
          <Check label={t.ui.set.bio} hint={t.ui.set.bioNote} checked={target} onChange={(v) => setMode(v ? "biohacker" : "standard")} />
          <p className="mu">{r.privacy}</p>
        </aside>
      </div>
    </>
  );
}
