/** Local calendar day as "2025-01-31" (also the value of <input type="date">). */
export const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** "results.numbers" → "results.xlsx" */
export function exportName(fileName: string): string {
  return `${fileName.replace(/\.[^.]*$/, "") || "lab_results"}.xlsx`;
}

/** Results by day; a second one on the same day (morning and evening) gets "#1". */
export function byDay<T extends { date: Date }>(results: T[]): Map<string, T> {
  const out = new Map<string, T>();
  for (const x of results) {
    const day = isoDay(x.date);
    let n = 0;
    while (out.has(n ? `${day}#${n}` : day)) n++;
    out.set(n ? `${day}#${n}` : day, x);
  }
  return out;
}
