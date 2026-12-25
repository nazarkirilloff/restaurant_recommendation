import { ownUnit } from "../lib/comparable";
import { isoDay } from "../lib/dates";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useApp } from "../app/store";
import { focusHeading, headingReady } from "../app/router";
import { useI18n } from "../i18n/I18n";
import type { Group, Row, Verdict } from "../lib/rows";
import { count, highOf, isNumeric, isOff, lowOf, needsLook, place } from "../lib/rows";
import { showCategory, showDate, showName, showNumber, showSheet, showUnit, showValue, showVerdict, unitOf } from "../lib/show";
import { decimalsOf } from "../lib/format";
import type { Strings } from "../i18n/strings";
import { NormBar } from "./NormBar";
import { Icon, Plate, Sign, signOf, type SignKind } from "./marks";

export const groupTitle = (g: Pick<Group, "system" | "sheet" | "category">, t: Strings, lang: "en" | "uk") => {
  if (g.system !== "other") return t.ui.systems[g.system];
  const sheet = showSheet(g.sheet, t);
  const category = showCategory(g.category, lang);
  return !g.category || category.toLowerCase() === sheet.toLowerCase() || g.category === g.sheet ? sheet : `${sheet}: ${category.toLowerCase()}`;
};
export const unitText = (r: Row, lang: "en" | "uk") => showUnit(unitOf(r.marker, r.range), lang);
/** Results in words are longer than numbers and are set smaller. */
export const isWord = (r: Row) => !isNumeric(r.latest.value);

export function VerdictLine({ v, words = false, size = 14, source, className = "" }: { v: Verdict; words?: boolean; size?: number; source?: Row["source"]; className?: string }) {
  const { t, lang, target } = useApp();
  const kind = signOf(v);
  return (
    <span className={`st t-${kind} ${className}`}>
      <Sign kind={kind} size={size} />
      <span>{showVerdict(v, t, lang, { target: target && source !== "standard", words })}</span>
    </span>
  );
}
export const RowVerdict = ({ r, size }: { r: Row; size?: number }) => <VerdictLine v={r.verdict} source={r.source} size={size} words={r.range.kind === "qualitative"} />;
export const RowBar = ({ r, first }: { r: Row; first?: boolean }) => (
  <NormBar value={r.latest} range={r.range} verdict={r.verdict} target={r.source === "biohacker"} first={first ? r.marker.measurements[0] : undefined} />
);
export function RowValue({ r }: { r: Row }) {
  const { lang } = useApp();
  const text = showValue(r.latest.raw, lang);
  return <span className={isWord(r) ? "vl vl-w" : text.length > 6 ? "vl vl-l" : "vl"}><b>{text}</b> <small>{isWord(r) || ownUnit(r.latest.raw) ? "" : unitText(r, lang)}</small></span>;
}

/** The date of a result older than the newest analysis. */
export function OldDate({ r }: { r: Row }) {
  const { t, latest } = useApp();
  return latest && +r.latest.date !== +latest ? <small>{t.ui.over.old(showDate(r.latest.date, t))}</small> : null;
}
/** One result: name, value, what it means, where it stands. */
export function Reading({ r, className = "" }: { r: Row; className?: string }) {
  const { lang, go } = useApp();
  return (
    <button type="button" className={`rd ${className}`} onClick={() => go({ at: "marker", id: r.id })}>
      <span className="nm">{showName(r.marker, lang)}<OldDate r={r} /></span>
      <RowValue r={r} />
      <RowVerdict r={r} />
      <RowBar r={r} />
    </button>
  );
}

/** How many of a group are high, low… in words with signs. */
export function GroupState({ rows }: { rows: Row[] }) {
  const { t } = useApp();
  const s = t.ui.state;
  const parts = ([["high", s.high], ["low", s.low], ["odd", s.odd], ["found", s.found]] as const).flatMap(([k, f]) => {
    const n = count(rows, k);
    return n ? [[k, f(n)] as [SignKind, string]] : [];
  });
  const none = count(rows, "none");
  if (!parts.length) parts.push(count(rows, "ok") ? ["ok", s.ok] : ["none", s.none(none)]);
  return <span className="ss">{parts.map(([k, x]) => <span key={k} className={`st t-${k}`}><Sign kind={k} size={k === "ok" ? 11 : 13} />{x}</span>)}</span>;
}

/** Every marker of a group as a dot over the same green corridor. */
export function Strip({ rows }: { rows: Row[] }) {
  const W = 156;
  const H = 20;
  const dots = rows.flatMap((r) => {
    const v = isNumeric(r.latest.value) && (isOff(r.verdict) || r.verdict.tone === "ok") ? place(r.latest.value.numeric, r.range) : null;
    return v === null ? [] : [{ x: 4 + v * (W - 8), kind: signOf(r.verdict), off: isOff(r.verdict) }];
  });
  if (!dots.length) return null;
  const put: [number, number][] = [];
  const placed = dots.sort((a, b) => Number(a.off) - Number(b.off)).map((d) => {
    const crowd = (y: number) => put.filter(([a, b]) => Math.abs(a - d.x) < 8 && Math.abs(b - y) < 4).length;
    const y = [H / 2, 5, H - 5].sort((a, b) => crowd(a) - crowd(b) || Math.abs(a - H / 2) - Math.abs(b - H / 2))[0];
    put.push([d.x, y]);
    return { ...d, y };
  });
  return (
    <svg className="strip" aria-hidden="true" viewBox={`0 0 ${W} ${H}`} width={W} height={H}>
      <rect x={4 + 0.32 * (W - 8)} width={0.36 * (W - 8)} height={H} className="strip-b" />
      {placed.map((d, i) => <circle key={i} cx={d.x} cy={d.y} r={d.off ? 5 : 3.5} className={`f-${d.kind}`} />)}
    </svg>
  );
}

export function GroupTile({ g, current = false, strip = false, onClick }: { g: Group; current?: boolean; strip?: boolean; onClick: () => void }) {
  const { t, lang } = useApp();
  const hot = g.rows.some((r) => needsLook(r.verdict));
  return (
    <button type="button" className={`ty${hot ? " ty-hot" : ""}${current ? " ty-cur" : ""}`} aria-current={current || undefined} onClick={onClick}>
      <Plate system={g.system} />
      <span className="ty-x"><b>{groupTitle(g, t, lang)}</b><GroupState rows={g.rows} />{strip && <Strip rows={g.rows} />}</span>
    </button>
  );
}

export function Segmented<T extends string>({ label, value, options, onChange, className = "" }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={`sw ${className}`} role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} type="button" className={v === value ? "on" : ""} aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  );
}
export function ModeSwitch() {
  const { t, mode, setMode } = useApp();
  return <Segmented label={t.ui.set.compare} value={mode} options={[["standard", t.ui.set.medical], ["biohacker", t.ui.set.bio]]} onChange={setMode} className="only-wide" />;
}

/** Title block of a screen; the heading takes focus when the screen opens. */
export function Head({ title, children, actions }: { title: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => headingReady(h.current), []);
  return (
    <header className="hd">
      <div><h1 ref={h} tabIndex={-1}>{title}</h1>{children}</div>
      {actions && <div className="hd-a">{actions}</div>}
    </header>
  );
}

// --- dialogs and forms -------------------------------------------------------------
export function Modal({ title, help, onClose, children, foot, wide = false, tall = false, onSubmit }: {
  title: string; help?: ReactNode; onClose: () => void; children: ReactNode; foot?: ReactNode; wide?: boolean; tall?: boolean; onSubmit?: (e: FormEvent) => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.showModal();
    return () => {
      before?.focus?.();
      // The button that opened the dialog may be gone, together with what was deleted.
      requestAnimationFrame(() => (!document.activeElement || document.activeElement === document.body) && focusHeading());
    };
  }, []);
  const inner = (
    <>
      <header className="dg-h">
        <div><h2 id={id}>{title}</h2>{help && <p className="mu">{help}</p>}</div>
        <button type="button" className="ib-b" onClick={onClose} aria-label={t.ui.close}><Icon name="close" size={18} /></button>
      </header>
      <div className="dg-b">{children}</div>
      {foot && <footer className="dg-f">{foot}</footer>}
    </>
  );
  return (
    <dialog ref={ref} aria-labelledby={id} className={`dg${wide ? " dg-w" : ""}${tall ? " dg-t" : ""}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}>
      {onSubmit ? <form onSubmit={onSubmit} noValidate={false}>{inner}</form> : <div className="dg-i">{inner}</div>}
    </dialog>
  );
}

interface FieldProps {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: ReactNode;
  error?: string | null;
  complete?: string;
  password?: boolean;
  maxLength?: number;
  area?: boolean;
  autoFocus?: boolean;
}
export function Field({ label, value, onChange, hint, error, complete, password = false, maxLength = 200, area = false, autoFocus }: FieldProps) {
  const { t } = useI18n();
  const id = useId();
  const [shown, setShown] = useState(false);
  const common = {
    id, value, maxLength, required: true, autoComplete: complete, autoCapitalize: "none", spellCheck: false, autoFocus,
    "aria-describedby": hint || error ? `${id}h` : undefined, "aria-invalid": error ? true : undefined,
  } as const;
  return (
    <div className="fd">
      <label htmlFor={id}>{label}</label>
      {area ? (
        <textarea {...common} className="in" rows={2} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <span className="fd-r">
          <input {...common} className={password ? "in in-p" : "in"} type={password && !shown ? "password" : "text"} onChange={(e) => onChange(e.target.value)} />
          {password && <button type="button" className="fd-s" aria-pressed={shown} aria-label={shown ? t.ui.acc.hidePw : t.ui.acc.showPw} onClick={() => setShown(!shown)}>{shown ? t.ui.acc.hide : t.ui.acc.show}</button>}
        </span>
      )}
      {(hint || error) && <p id={`${id}h`} className={error ? "er" : "mu"} role={error ? "alert" : undefined}>{error ?? hint}</p>}
    </div>
  );
}
export function Check({ label, hint, checked, required, onChange }: { label: string; hint?: string; checked: boolean; required?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="ck"><input type="checkbox" checked={checked} required={required} onChange={(e) => onChange(e.target.checked)} /><span>{label}{hint && <small>{hint}</small>}</span></label>
  );
}

/** Change since the previous result in the units shown; null when there is nothing to compare. */
/** The last result of an earlier day. */
export const earlier = (r: Row) => r.marker.measurements.filter((m) => isoDay(m.date) < isoDay(r.latest.date)).at(-1);
export function changeOf(r: Row, lang: "en" | "uk"): { text: string; more: boolean; since: Date; percent: number | null } | "same" | null {
  const b = r.latest;
  const a = earlier(r);
  if (!a || a.value.kind !== "number" || b.value.kind !== "number") return null;
  const digits = Math.min(4, Math.max(decimalsOf(a.raw), decimalsOf(b.raw)));
  const at = (m: typeof a) => (m.value.kind === "number" ? Number(m.value.numeric.toFixed(digits)) : 0);
  const d = Number((at(b) - at(a)).toFixed(digits));
  if (d === 0) return "same";
  return { text: showNumber(Math.abs(d), lang), more: d > 0, since: a.date, percent: a.value.numeric ? (b.value.numeric / a.value.numeric - 1) * 100 : null };
}
export const hasLimits = (r: Row) => lowOf(r.range) !== undefined || highOf(r.range) !== undefined;
