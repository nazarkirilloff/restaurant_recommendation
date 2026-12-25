import * as XLSX from "xlsx";
import { plainNumbers } from "./comparable";
import { byDay, isoDay } from "./dates";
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
export function exportWorkbook(given: ParsedWorkbook): ArrayBuffer {
  const wb = plainNumbers(given);
  const book = XLSX.utils.book_new();
  // Excel allows a sheet name once, whatever its case, and 31 characters.
  const { sex, birthYear } = wb.person;
  const used = new Set([...(sex || birthYear ? ["profile"] : []), ...(wb.events.length ? ["events"] : [])]);
  const free = (name: string) => {
    let out = name.slice(0, 31);
    for (let n = 2; used.has(out.toLowerCase()); n++) out = `${name.slice(0, 26)} (${n})`;
    used.add(out.toLowerCase());
    return out;
  };
  // Sheets with results choose first: their names mean something when the file is read back.
  const dataNames = wb.data.map((s) => free(s.name));
  for (const s of wb.info) {
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(s.lines.map((l) => [str(l)])), free(s.name));
  }
  for (const [i, s] of wb.data.entries()) {
    // One column per day, and another for a second result of that day.
    const results = s.markers.map((m) => byDay(m.measurements));
    const days = [...new Set([...s.dates.map(isoDay), ...results.flatMap((r) => [...r.keys()])])].sort();
    const head = ["Marker EN", "Marker UA", "Category", "Reference", "Biohacker Range", ...days.map((d) => d.slice(0, 10))];
    const rows = s.markers.map((m, j) => {
      return [
        str(m.nameEn),
        str(m.nameUa),
        str(m.category),
        str(m.source?.standard ?? m.standard.raw),
        str(m.source?.biohacker ?? m.biohacker.raw),
        ...days.map((d) => cell(results[j].get(d))),
      ];
    });
    const ws = XLSX.utils.aoa_to_sheet([head.map(str), ...rows]);
    ws["!cols"] = [28, 34, 20, 24, 28, ...days.map(() => 11)].map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(book, ws, dataNames[i]);
  }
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
