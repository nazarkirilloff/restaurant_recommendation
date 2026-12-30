// Small drawings used everywhere. The twelve emblems live in one sprite file
// that the browser caches; their colours come from the .sys-* classes.
import type { JSX, CSSProperties } from "react";
import sprite from "../assets/emblems.svg?url";
import type { SystemKey } from "../lib/systems";
import type { Tone, Verdict } from "../lib/rows";

export type SignKind = Tone | "soft";
const SIGNS: Record<SignKind, JSX.Element> = {
  high: <path d="M8 1L15.5 15H.5Z" fill="currentColor" />,
  low: <path d="M8 15L.5 1H15.5Z" fill="currentColor" />,
  ok: <circle cx="8" cy="8" r="6" fill="currentColor" />,
  soft: <circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" strokeWidth="2.6" />,
  odd: <path d="M8 1L15 8L8 15L1 8Z" fill="currentColor" />,
  found: <path d="M8 1L15 8L8 15L1 8Z" fill="none" stroke="currentColor" strokeWidth="2.2" />,
  none: <path d="M2 8H14" stroke="currentColor" strokeWidth="2.6" />,
};
export const signOf = (v: Verdict): SignKind => (v.soft ? "soft" : v.tone);
export function Sign({ kind, size = 14 }: { kind: SignKind; size?: number }) {
  return <svg className={`sg c-${kind}`} aria-hidden="true" viewBox="0 0 16 16" width={size} height={size}>{SIGNS[kind]}</svg>;
}
/** The same shapes inside a chart. */
export function SignAt({ kind, x, y, size }: { kind: SignKind; x: number; y: number; size: number }) {
  return <svg className={`c-${kind}`} x={x - size / 2} y={y - size / 2} width={size} height={size} viewBox="0 0 16 16">{SIGNS[kind]}</svg>;
}

export function Emblem({ system, className = "", style }: { system: SystemKey; className?: string; style?: CSSProperties }) {
  return <svg className={`em ${className}`} aria-hidden="true" viewBox="0 0 200 200" style={style}><use href={`${sprite}#${system}`} /></svg>;
}
/** A coloured field with its emblem. */
export function Plate({ system, className = "", children }: { system: SystemKey; className?: string; children?: React.ReactNode }) {
  return <span className={`pt sys-${system} ${className}`}><Emblem system={system} />{children}</span>;
}

const ICONS = {
  over: <path d="M1 1H15V11H1ZM17 1H23V11H17ZM1 13H8V23H1ZM10 13H23V15A8 8 0 0 1 15 23H10Z" fill="currentColor" />,
  list: <><path d="M1 5H23M1 12H23M1 19H23" stroke="currentColor" strokeWidth="2" /><circle cx="8" cy="5" r="3.4" fill="currentColor" /><circle cx="17" cy="12" r="3.4" fill="currentColor" /><circle cx="11" cy="19" r="3.4" fill="currentColor" /></>,
  dyn: <><path d="M2 19L9 10L15 14L22 4" fill="none" stroke="currentColor" strokeWidth="2.6" /><circle cx="9" cy="10" r="3" fill="currentColor" /><circle cx="15" cy="14" r="3" fill="currentColor" /><circle cx="21" cy="5" r="3" fill="currentColor" /></>,
  rep: <><path d="M4 1H20V23H4Z" fill="currentColor" /><path className="ib" d="M8 7H16M8 12H16M8 17H13" strokeWidth="2" /></>,
  cab: <path d="M3 23V11A9 9 0 0 1 21 11V23H15V17A3 3 0 0 0 9 17V23Z" fill="currentColor" />,
  add: <path d="M12 3V21M3 12H21" stroke="currentColor" strokeWidth="4" />,
  bin: <><path d="M5 8H19L18 23H6Z" fill="currentColor" /><path d="M2 5.5H22M9 5V2H15V5" fill="none" stroke="currentColor" strokeWidth="2.4" /></>,
  down: <path d="M4 8L12 16L20 8" fill="none" stroke="currentColor" strokeWidth="3" />,
  back: <path d="M22 12H4M10 5L3 12L10 19" fill="none" stroke="currentColor" strokeWidth="2.6" />,
  close: <path d="M4 4L20 20M20 4L4 20" stroke="currentColor" strokeWidth="3" />,
  set: <><path d="M1 7H23M1 17H23" stroke="currentColor" strokeWidth="2.4" /><circle cx="16" cy="7" r="4" fill="currentColor" /><circle cx="8" cy="17" r="4" fill="currentColor" /></>,
};
export type IconName = keyof typeof ICONS;
export function Icon({ name, size = 24 }: { name: IconName; size?: number }) {
  return <svg className="ic" aria-hidden="true" viewBox="0 0 24 24" width={size} height={size}>{ICONS[name]}</svg>;
}
export function Door({ size = 30 }: { size?: number }) {
  return <svg aria-hidden="true" viewBox="0 0 40 40" width={size} height={size}><path d="M7 40V18A13 13 0 0 1 33 18V40" fill="none" stroke="currentColor" strokeWidth="10" /><circle cx="20" cy="30" r="5" fill="#F6C93A" /></svg>;
}
