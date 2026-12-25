import { useMemo, useState } from "react";
import { useApp } from "../app/store";
import { analyses, courses, history, okSince, room, type Course, type Moved } from "../lib/history";
import { isNumeric } from "../lib/rows";
import { showDate, showName, showPercent, showValue, showVerdict } from "../lib/show";
import { HistoryChart } from "../ui/HistoryChart";
import { NormBar } from "../ui/NormBar";
import { Plate, Sign, signOf } from "../ui/marks";
import { changeOf, groupTitle, Head, RowBar, RowValue, Segmented, unitText, VerdictLine } from "../ui/parts";

type Period = "all" | "y2" | "y1";

export function Dynamics({ id }: { id?: string }) {
  const { t, lang, rows, groups, view, mode, target, latest, go, ask, demo } = useApp();
  const d = t.ui.dyn;
  const [period, setPeriod] = useState<Period>("all");
  const from = useMemo(() => {
    if (period === "all" || !latest) return undefined;
    return new Date(latest.getFullYear() - (period === "y2" ? 2 : 1), latest.getMonth(), latest.getDate());
  }, [period, latest]);
  const all = useMemo(() => courses(rows, from), [rows, from]);
  const days = useMemo(() => (view ? analyses(view, mode).filter((a) => !from || a.date >= from) : []), [view, mode, from]);

  const chartable = useMemo(
    () => groups.map((g) => ({ g, rows: g.rows.filter((r) => r.marker.measurements.some((m) => isNumeric(m.value))) })).filter((x) => x.rows.length),
    [groups],
  );
  const start = all.left[0] ?? all.returned.at(0) ?? all.out[0];
  const row = rows.find((r) => r.id === id) ?? start?.row ?? chartable[0]?.rows[0];
  const here = chartable.find((x) => x.rows.some((r) => r === row));
  const pick = (next: string) => go({ at: "dyn", id: next }, true);
  const title = all.returned.length ? d.returned(all.returned.length) : all.left.length ? d.left(all.left.length) : days.length > 1 ? d.still : d.title;
  const first = days.at(-1);

  if (!row || !here) return <Head title={d.title}><p>{d.needTwoText}</p></Head>;
  const points = history(row.marker, row.source, from);
  const numeric = points.filter((p) => isNumeric(p.m.value));
  const since = okSince(numeric);
  const near = row.verdict.tone === "ok" && row.latest.value.kind === "number" ? room(row.latest.value.numeric, row.range) : null;
  const c = changeOf(row, lang);
  const order: Course[] = ["returned", "left", "near", "calm", "out"];
  const any = order.some((k) => all[k].length);

  return (
    <>
      <Head title={title} actions={<Segmented label={d.period} value={period} options={[["all", d.all], ["y2", d.y2], ["y1", d.y1]]} onChange={setPeriod} />}>
        {first && latest && days.length > 1 && (
          <p>{d.lead(days.length, showDate(first.date, t), showDate(latest, t))} {all.returned.length > 0 && all.left.length > 0 && d.newOut(all.left.length)} {all.out.length > 0 && d.out(all.out.length)}</p>
        )}
      </Head>
      <section className="dy">
        <div className="dy-m">
          <div className={`pt sys-${here.g.system} dy-h`}>
            <Plate system={here.g.system} className="bare" />
            <select aria-label={d.system} value={here.g.id} onChange={(e) => pick(chartable.find((x) => x.g.id === e.target.value)!.rows[0].id)}>
              {chartable.map((x) => <option key={x.g.id} value={x.g.id}>{groupTitle(x.g, t, lang)}</option>)}
            </select>
          </div>
          <nav className="dy-l" aria-label={d.marker}>
            {here.rows.map((r) => <button key={r.id} type="button" className={r === row ? "on" : ""} aria-current={r === row || undefined} onClick={() => pick(r.id)}><span>{showName(r.marker, lang)}<span className="vh">, {showVerdict(r.verdict, t, lang, { target: r.source === "biohacker" })}</span></span><Sign kind={signOf(r.verdict)} size={12} /></button>)}
          </nav>
          <select className="dy-s" aria-label={d.marker} value={row.id} onChange={(e) => pick(e.target.value)}>
            {here.rows.map((r) => <option key={r.id} value={r.id}>{showName(r.marker, lang)}</option>)}
          </select>
        </div>
        <div className="dy-c">
          <header>
            <div>
              <h2>{showName(row.marker, lang)}</h2>
              <RowValue r={row} />
              <VerdictLine v={row.verdict} source={row.source} size={15} />
            </div>
            <aside>
              <p>
                {numeric.length < 2 ? (points.length < row.marker.measurements.length ? d.noPeriod : d.needTwoText)
                  : since && +since !== +row.latest.date ? (row.source === "biohacker" ? t.ui.detail.sinceTarget : t.ui.detail.since)(showDate(since, t))
                  : c && c !== "same" ? t.ui.detail.change(c.text, c.more, showDate(c.since, t)) : ""}
              </p>
              {near !== null && near >= 0 && <p className="mu">{t.ui.detail.room(showPercent(near, t, lang))}</p>}
              <RowBar r={row} />
            </aside>
          </header>
          <HistoryChart name={showName(row.marker, lang)} points={points} range={row.range} unit={unitText(row, lang)} target={row.source === "biohacker"} events={view?.events} height={330} />
          <footer>
            {numeric.length === 2 && <p className="mu">{d.twoOnly}</p>}
            {!demo && <button type="button" className="ln" onClick={() => ask({ k: "events" })}>{d.events}</button>}
            <button type="button" className="ln" onClick={() => go({ at: "marker", id: row.id })}>{t.ui.detail.means}</button>
          </footer>
        </div>
      </section>
      {any ? (
        <section className="zone dy-z">
          <div className="dy-t"><h2>{d.rest}</h2>
            <span className="kn"><span><i className="nb-o" />{d.first}</span><span><i className="nb-n" />{d.last}</span></span>
          </div>
          <div className="gps">{order.map((k) => all[k].length > 0 && <CourseCard key={k + period + mode} title={d.groups[k]} list={all[k]} />)}</div>
        </section>
      ) : <section className="bx dy-0"><h2>{d.needTwo}</h2><p>{d.needTwoText}</p>{!demo && <button type="button" className="bt b3" onClick={() => ask({ k: "add" })}>{t.ui.nav.add}</button>}</section>}
      <p className="ft">{target ? d.footTarget : d.foot}</p>
    </>
  );
}

function CourseCard({ title, list }: { title: string; list: Moved[] }) {
  const { t, lang, go } = useApp();
  const [open, setOpen] = useState(false);
  const kinds = [...new Set(list.map((m) => signOf(m.row.verdict)))];
  return (
    <section className="gp">
      <h3><i>{kinds.map((k) => <Sign key={k} kind={k} size={15} />)}</i><span>{title}</span><em>{list.length}</em></h3>
      <ul>
        {(open ? list : list.slice(0, 3)).map(({ row, points }) => (
          <li key={row.id}>
            <button type="button" onClick={() => { go({ at: "dyn", id: row.id }, true); scrollTo({ top: 0 }); }}>
              <b>{showName(row.marker, lang)}</b>
              <span>{showValue(points[0].m.raw, lang)} → {showValue(points.at(-1)!.m.raw, lang)} <small>{unitText(row, lang)}</small></span>
              <NormBar value={points.at(-1)!.m} first={points[0].m} range={row.range} verdict={points.at(-1)!.verdict} target={row.source === "biohacker"} />
            </button>
          </li>
        ))}
      </ul>
      {list.length > 3 && <button type="button" className="ln" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t.ui.dyn.less : t.ui.dyn.more(list.length - 3)}</button>}
    </section>
  );
}
