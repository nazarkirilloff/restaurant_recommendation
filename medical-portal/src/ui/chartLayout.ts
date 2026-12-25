// Geometry of the history chart. Pure, so it is tested without a browser.
import type { ReferenceRange } from "../types";
import { highOf, isNumeric, lowOf } from "../lib/rows";
import type { Point } from "../lib/history";

export interface Dot {
  x: number;
  y: number;
  i: number;
  point: Point;
  anchor: "start" | "middle" | "end";
  /** Baseline of the value's text; null when it would collide with others. */
  text: number | null;
  /** Whether the date fits under the axis. */
  dated: boolean;
}
export interface Layout {
  dots: Dot[];
  /** Pixel y of the limits, if there are any. */
  high: number | null;
  low: number | null;
  /** The range as drawn, clipped to the plot. */
  band: [number, number] | null;
  top: number;
  bottom: number;
  events: { x: number; i: number }[];
}
interface Box {
  width: number;
  height: number;
  /** Width a date or a value needs. */
  room?: number;
}
const TOP = 26;
const BOTTOM = 44;
const LEFT = 24;
const RIGHT = 32;

export function layout(points: Point[], range: ReferenceRange, events: Date[], { width, height, room = 76 }: Box): Layout {
  const seen = points.filter((p) => isNumeric(p.m.value));
  const num = (p: Point) => (isNumeric(p.m.value) ? p.m.value.numeric : 0);
  const lo = lowOf(range);
  const hi = highOf(range);
  const all = [...seen.map(num), ...(lo === undefined ? [] : [lo]), ...(hi === undefined ? [] : [hi])];
  let min = Math.min(...all);
  let max = Math.max(...all);
  const span = max - min || Math.abs(max) || 1;
  min -= span * (lo === undefined ? 0.25 : 0.13);
  max += span * (hi === undefined ? 0.25 : 0.13);
  const bottom = height - BOTTOM;
  const y = (v: number) => TOP + ((bottom - TOP) * (max - v)) / (max - min);
  const t0 = seen.length ? +seen[0].m.date : 0;
  const t1 = seen.length ? +seen.at(-1)!.m.date : 0;
  const x = (t: number) => (t1 > t0 ? LEFT + ((width - LEFT - RIGHT) * (t - t0)) / (t1 - t0) : width / 2);
  const high = hi === undefined ? null : y(hi);
  const low = lo === undefined ? null : y(lo);

  // Always the last and the first; the others where there is room.
  const labelled = new Set<number>();
  const taken: number[] = [];
  const order = [seen.length - 1, 0, ...seen.map((_, i) => i).reverse()];
  for (const i of order) {
    if (!seen[i] || labelled.has(i)) continue;
    const at = x(+seen[i].m.date);
    if (taken.every((v) => Math.abs(v - at) >= room)) {
      labelled.add(i);
      taken.push(at);
    }
  }
  const dots = seen.map((point, i): Dot => {
    const px = x(+point.m.date);
    const py = y(num(point));
    const last = i === seen.length - 1;
    const size = last ? 22 : 13;
    const above = py - (last ? 17 : 14);
    const below = py + (last ? 17 : 14) + size * 0.75;
    const hits = (base: number) => base - size * 0.75 < 2 || base > bottom - 3 || [high, low].some((l) => l !== null && base - size * 0.75 - 3 < l && l < base + 3);
    const anchor = seen.length === 1 ? "middle" : last ? "end" : i === 0 ? "start" : "middle";
    return { x: px, y: py, i, point, anchor, text: labelled.has(i) ? (hits(above) && !hits(below) ? below : above) : null, dated: labelled.has(i) };
  });
  const clamp = (v: number) => Math.min(bottom, Math.max(TOP - 20, v));
  return {
    dots,
    high,
    low,
    band: high === null && low === null ? null : [clamp(high ?? 0), clamp(low ?? height)],
    top: TOP - 20,
    bottom,
    events: events.flatMap((d, i) => (t1 > t0 && +d >= t0 && +d <= t1 ? [{ x: x(+d), i }] : [])),
  };
}
