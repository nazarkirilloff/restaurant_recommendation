/** Local calendar day as "2025-01-31" (also the value of <input type="date">). */
export const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** "results.numbers" → "results.xlsx" */
export function exportName(fileName: string): string {
  return `${fileName.replace(/\.[^.]*$/, "") || "lab_results"}.xlsx`;
}
