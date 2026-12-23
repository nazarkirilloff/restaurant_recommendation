import type { DataSheet, Marker, Measurement, RangeMode, Status } from "../types";
import { sameDay } from "./edit";
import { flagStatus } from "./flagStatus";
import { activeRange } from "./ranges";
import { trend, type Trend } from "./trend";

export interface ComparedMarker {
  marker: Marker;
  from: Measurement;
  to: Measurement;
  fromStatus: Status;
  toStatus: Status;
  change: Trend | null;
}

/** Markers tested on both days, and how many were tested on only one of them. */
export function compareDates(sheet: DataSheet, a: Date, b: Date, mode: RangeMode): { rows: ComparedMarker[]; skipped: number } {
  const rows: ComparedMarker[] = [];
  let skipped = 0;
  for (const marker of sheet.markers) {
    const from = marker.measurements.find((m) => sameDay(m.date, a));
    const to = marker.measurements.find((m) => sameDay(m.date, b));
    if (from && to) {
      const { range } = activeRange(marker, mode);
      rows.push({ marker, from, to, fromStatus: flagStatus(from.value, range), toStatus: flagStatus(to.value, range), change: trend(from, to, range) });
    } else if (from || to) skipped++;
  }
  return { rows, skipped };
}
