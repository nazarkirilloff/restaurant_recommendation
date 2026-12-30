import { useEffect, useRef, useState } from "react";
import { headingReady } from "../app/router";
import { useApp } from "../app/store";
import type { Explanation } from "../data/markerExplanations";
import { isoDay } from "../lib/dates";
import { history, okSince, room } from "../lib/history";
import { fullName, showDate, showName, showPercent, showRange, showUnit, showValue } from "../lib/show";
import { rangeUnit } from "../lib/parseReferenceRange";
import { isOff, needsLook } from "../lib/rows";
import { NormBar } from "../ui/NormBar";
import { HistoryChart } from "../ui/HistoryChart";
import { Icon, Plate } from "../ui/marks";
import { changeOf, earlier, groupTitle, hasLimits, isWord, RowValue, RowVerdict, unitText, VerdictLine } from "../ui/parts";

export function Detail({ id }: { id: string }) {
  const { t, lang, rows, view, file, norms, back, go, ask, demo } = useApp();
  const d = t.ui.detail;
  const r = rows.find((x) => x.id === id);
  const [about, setAbout] = useState<Explanation | null | undefined>(undefined);
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => headingReady(h.current), []);
  const nameEn = r?.marker.nameEn ?? "";
  useEffect(() => {
    let on = true;
    void import("../data/markerExplanations").then((m) => on && setAbout(m.getExplanation(nameEn, lang)), () => on && setAbout(null));
    return () => void (on = false);
  }, [nameEn, lang]);
  // Deleted meanwhile, here or on another device.
  if (!r) return <><header className="hd"><div><h1 tabIndex={-1}>{t.ui.list.title}</h1></div></header><button type="button" className="ln" onClick={() => go({ at: "list" })}>{d.back}</button></>;
  const m = r.marker;
  const points = history(m, r.source);
  const words = r.range.kind === "qualitative";
  const c = changeOf(r, lang);
  const since = okSince(points);
  const near = r.verdict.tone === "ok" && r.latest.value.kind === "number" ? room(r.latest.value.numeric, r.range) : null;
  const unit = unitText(r, lang);
  const target = r.source === "biohacker";
  const both = m.biohacker.kind !== "none" && m.standard.kind !== "none";
  const tell = r.verdict.soft ? null : r.verdict.tone === "high" ? about?.high : r.verdict.tone === "low" ? about?.low : null;
  const story = [
    c === "same" ? d.sameAs(showDate(earlier(r)!.date, t)) : c ? d.change(c.text, c.more, showDate(c.since, t)) : m.measurements.length < 2 && d.one,
    since && points.length > 1 && +since !== +r.latest.date && !words && (target ? d.sinceTarget : d.since)(showDate(since, t)),
  ].filter(Boolean).join(". ");
  const options = r.verdict.unsure && !(m.norm && !target) ? (m.options?.[r.source] ?? []) : [];
  const norm = m.norm && norms?.aboutNorm(m.norm, file?.person ?? {});
  const byNorm = m.norm?.state === "used";
  const medical = options.length || byNorm ? [] : [m.standard];
  const censored = r.latest.value.kind === "operator" ? (/[<≤]/.test(r.latest.value.op) ? d.limitBelow : d.limitAbove) : null;
  return (
    <div className="dt">
      <header className={`pt sys-${r.system} dt-h`}>
        <Plate system={r.system} className="bare" />
        <button type="button" className="dt-k" onClick={back}><Icon name="back" size={20} />{groupTitle({ system: r.system, sheet: r.sheet, category: m.category }, t, lang)}</button>
        <h1 ref={h} tabIndex={-1}>{showName(m, lang)}</h1>
        <p>{fullName(m, lang) || (lang === "uk" ? "" : m.nameUa)}</p>
      </header>
      <section className="dt-v">
        <RowValue r={r} />
        <RowVerdict r={r} size={18} />
        {r.verdict.soft && <p className="mu">{t.ui.verdict.soft}</p>}
        {censored && <p className="mu">{censored}</p>}
        <p className="mu">{showDate(r.latest.date, t)}</p>
        {hasLimits(r) && (
          <div className="dt-b">
            <span>{target ? d.personal : byNorm ? d.norm : d.medical}: {showRange(r.range, t, lang)} {unit}</span>
            <NormBar value={r.latest} range={r.range} verdict={r.verdict} target={target} />
          </div>
        )}
        {r.verdict.unsure === "person" && m.norm?.state !== "used" && !demo && <button type="button" className="ln" onClick={() => ask({ k: "person" })}>{t.ui.set.neededButton}</button>}
        {both && !target && !isWord(r) && <p className="mu">{d.personal}: {showRange(m.biohacker, t, lang)} {showUnit("unit" in m.biohacker ? m.biohacker.unit : "", lang)}</p>}
        {near !== null && near >= 0 && <p className="mu">{d.room(showPercent(near, t, lang))}</p>}
      </section>
      <section className="dt-c">
        <h2>{d.trend}</h2>
        <p>{story}</p>
        <HistoryChart name={showName(m, lang)} points={points} range={r.range} unit={unit} target={target} events={view?.events} height={290} />
      </section>
      <section className="dt-t">
        <h2>{d.means}</h2>
        {about === undefined ? null : about ? <><p>{about.summary}</p>{tell && <p>{tell}</p>}</> : <p className="mu">{d.noText}</p>}
        <h2>{d.source}</h2>
        <dl>
          {[...options, ...medical].map((x, i) => x.kind !== "none" && <div key={i}><dt>{options.length && target ? d.personal : d.medical}</dt><dd>{showRange(x, t, lang)} {showUnit(rangeUnit(x), lang)}{x.note && <small>{x.note}</small>}</dd></div>)}
          {norm?.lines.map((x, i) => <div key={`n${i}`}><dt>{d.norm}</dt><dd>{showRange(x.range, t, lang)} {showUnit(rangeUnit(x.range), lang)}{x.who && <small>{typeof x.who === "string" ? d[x.who] : d.years(...x.who)}</small>}</dd></div>)}
          {!(options.length && target) && m.biohacker.kind !== "none" && <div><dt>{d.personal}</dt><dd>{showRange(m.biohacker, t, lang)} {showUnit(rangeUnit(m.biohacker), lang)}{m.biohacker.note && <small>{m.biohacker.note}</small>}</dd></div>}
        </dl>
        <p className="mu">{m.norm ? (m.norm.state === "used" ? d.normUsed : d.normNot[m.norm.state]) : m.standard.kind === "none" && "otherGroup" in m.standard && m.standard.otherGroup ? d.otherGroup(m.standard.otherGroup) : m.standard.kind === "none" && m.standard.unclear ? d.unclear(m.standard.raw) : m.standard.kind === "none" ? d.noRange : `${d.yourFile[0].toUpperCase()}${d.yourFile.slice(1)}.`} {t.ui.over.disclaimer}</p>
        {norm && <p>{norm.note[lang === "uk" ? 1 : 0]}</p>}
        {norm && (
          <details className="src"><summary>{d.sources} ({norm.sources.length})</summary>
            <ul>{norm.sources.map(([url, title, year]) => <li key={url + title}><a href={url} target="_blank" rel="noopener noreferrer" lang="en">{title}</a>, {year}</li>)}</ul>
          </details>
        )}
      </section>
      <section className="dt-l">
        <h2>{d.results}</h2>
        <ul>
          {points.map((p, i) => ({ p, nth: points.slice(0, i).filter((x) => isoDay(x.m.date) === isoDay(p.m.date)).length })).reverse().map(({ p, nth }, i) => (
            <li key={i}>
              <span>{showDate(p.m.date, t)}</span>
              <b>{showValue(p.m.raw, lang)}</b>
              <VerdictLine v={p.verdict} source={r.source} words={words} size={isOff(p.verdict) || needsLook(p.verdict) ? 13 : 11} />
              {!demo && <button type="button" className="ln" aria-label={d.editDay(showDate(p.m.date, t))} onClick={() => ask({ k: "editor", date: p.m.date, nth, query: m.nameEn, sheet: r.sheet })}>{d.edit}</button>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
