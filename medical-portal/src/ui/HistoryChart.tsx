import { useEffect, useRef, useState } from "react";
import type { HealthEvent, ReferenceRange } from "../types";
import type { Point } from "../lib/history";
import { showDate, showRange, showUnit, showValue } from "../lib/show";
import { useI18n } from "../i18n/I18n";
import { layout } from "./chartLayout";
import { SignAt, signOf } from "./marks";

interface Props {
  name: string;
  points: Point[];
  range: ReferenceRange;
  unit?: string;
  target: boolean;
  events?: HealthEvent[];
  height?: number;
  /** Drawn for paper: a fixed width instead of the container's. */
  width?: number;
}

/** Results against real time. Every value is also in the text next to it, so the chart needs no hovering. */
export function HistoryChart({ name, points, range, unit, target, events = [], height = 300, width: fixed }: Props) {
  const { t, lang } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const [measured, setWidth] = useState(fixed ?? 0);
  useEffect(() => {
    const el = box.current;
    if (!el || fixed) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fixed]);
  const width = fixed ?? measured;
  const l = layout(points, range, events.map((e) => e.date), { width: width || 320, height });
  if (l.dots.length === 0) return <p className="mu pad">{points.length ? t.ui.detail.words : t.ui.dyn.noPeriod}</p>;
  const short = new Intl.DateTimeFormat(t.locale, { day: "numeric", month: "short" });
  const label = `${name}, ${target ? t.ui.verdict.target : t.ui.verdict.range} ${showRange(range, t, lang)}. ${l.dots.map((d) => `${showDate(d.point.m.date, t)}: ${showValue(d.point.m.raw, lang)}`).join("; ")}`;
  const firstY = l.dots[0].y;
  const edge = firstY > (l.top + l.bottom) / 2 ? l.top + 16 : l.bottom - 8;
  const tag = l.band ? (firstY > (l.band[0] + l.band[1]) / 2 ? Math.min(l.band[0] + 18, l.bottom - 6) : Math.max(l.band[1] - 8, l.top + 14)) : edge;
  return (
    <div className="ch">
      <div ref={box} style={{ height }}>
        {width > 0 && (
          <svg role="img" aria-label={label} viewBox={`0 0 ${width} ${height}`} width={width} height={height}>
            <rect x="0" y={l.top} width={width} height={l.bottom - l.top} className="ch-g" />
            {l.band && l.band[1] > l.band[0] && <rect x="0" y={l.band[0]} width={width} height={l.band[1] - l.band[0]} className="ch-b" />}
            {[l.high, l.low].map((y, i) => y !== null && <path key={i} d={`M0 ${y.toFixed(1)}H${width}`} className="ch-l" />)}
            {l.events.map((e, n) => (
              <g key={e.i} className="ch-e">
                <path d={`M${e.x} ${l.top}V${l.bottom}`} />
                <circle cx={e.x} cy={l.top + 10} r="9" />
                <text x={e.x} y={l.top + 14} textAnchor="middle">{n + 1}</text>
              </g>
            ))}
            {l.band && <text x="10" y={tag} className="ch-t ch-n">{target ? t.ui.verdict.target : t.ui.verdict.range} {showRange(range, t, lang)} {showUnit(unit, lang)}</text>}
            <path className="ch-p" d={l.dots.map((d, i) => `${i ? "L" : "M"}${d.x.toFixed(1)} ${d.y.toFixed(1)}`).join("")} />
            {l.dots.map((d, i) => {
              const last = i === l.dots.length - 1;
              const size = last ? 19 : 14;
              const tx = d.x + (d.anchor === "end" ? 12 : d.anchor === "start" ? -10 : 0);
              const day = short.format(d.point.m.date).replace(/ р\.$/, "");
              return (
                <g key={i}>
                  <circle cx={d.x} cy={d.y} r={size / 2 + 3} className="ch-h" />
                  <SignAt kind={signOf(d.point.verdict)} x={d.x} y={d.y} size={size} />
                  {d.text !== null && <text x={tx} y={d.text} textAnchor={d.anchor} className={`ch-v ch-n${last ? " ch-v1" : ""}${l.band && d.text > l.band[0] && d.text - 6 < l.band[1] ? "" : " ch-n0"}`}>{showValue(d.point.m.raw, lang)}</text>}
                  {d.dated && (
                    <>
                      <text x={tx} y={height - 24} textAnchor={d.anchor} className="ch-t">{day}</text>
                      <text x={tx} y={height - 7} textAnchor={d.anchor} className="ch-t">{d.point.m.date.getFullYear()}</text>
                    </>
                  )}
                </g>
              );
            })}
          </svg>
        )}
      </div>
      {l.events.length > 0 && (
        <ol className="ch-k">
          {l.events.map((e, n) => <li key={e.i}><b>{n + 1}</b> {showDate(events[e.i].date, t)}: {events[e.i].text}</li>)}
        </ol>
      )}
    </div>
  );
}
