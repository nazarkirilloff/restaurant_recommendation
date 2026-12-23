import * as XLSX from "xlsx";
import { isoDay } from "./dates";
import type { Measurement, ParsedWorkbook } from "../types";

// Text goes in as string cells, never formulas, so a value such as "=1+1"
// stays inert when the file is opened in Excel.
const str = (v: string) => (v ? { t: "s", v } : null);

function cell(m: Measurement | undefined) {
  if (!m) return null;
  // Plain numbers stay numbers in Excel; "5,62", "<9.0", "94 µmol/L" keep their exact text.
  return m.value.kind === "number" && String(m.value.numeric) === m.raw ? { t: "n", v: m.value.numeric } : str(m.raw);
}

/**
 * Writes the workbook in the portal's own layout (the one parseWorkbook reads):
 * info sheets first, then one sheet per test type with a column per date.
 * Reading the result back gives the same data; colours, formulas and comment
 * columns of the original file are not carried over.
 */
export function exportWorkbook(wb: ParsedWorkbook): ArrayBuffer {
  const book = XLSX.utils.book_new();
  for (const s of wb.info) {
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(s.lines.map((l) => [str(l)])), s.name);
  }
  for (const s of wb.data) {
    const head = ["Marker EN", "Marker UA", "Category", "Reference", "Biohacker Range", ...s.dates.map(isoDay)];
    const rows = s.markers.map((m) => {
      const byDay = new Map(m.measurements.map((x) => [x.date.getTime(), x]));
      return [
        str(m.nameEn),
        str(m.nameUa),
        str(m.category),
        str(m.source?.standard ?? m.standard.raw),
        str(m.source?.biohacker ?? m.biohacker.raw),
        ...s.dates.map((d) => cell(byDay.get(d.getTime()))),
      ];
    });
    const ws = XLSX.utils.aoa_to_sheet([head.map(str), ...rows]);
    ws["!cols"] = [28, 34, 20, 24, 28, ...s.dates.map(() => 11)].map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(book, ws, s.name);
  }
  const { sex, birthYear } = wb.person;
  if (sex || birthYear) {
    const rows = [...(sex ? [[str("Sex"), str(sex)]] : []), ...(birthYear ? [[str("Birth year"), { t: "n", v: birthYear }]] : [])];
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "Profile");
  }
  if (wb.events.length) {
    const rows = wb.events.map((e) => [str(isoDay(e.date)), str(e.text)]);
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[str("Date"), str("Event")], ...rows]), "Events");
  }
  return XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}
