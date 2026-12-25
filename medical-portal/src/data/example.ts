// The invented person shown by "Try it with an example" (scripts/make-example.mjs).
import type { Lang } from "../i18n/strings";
import { toMarker } from "../lib/edit";
import { parseDateText } from "../lib/format";
import { parseValue } from "../lib/parseValue";
import type { DataSheet, ParsedWorkbook } from "../types";
import data from "./example.json";

const day = (s: string) => parseDateText(s)!;

export function exampleWorkbook(lang: Lang): ParsedWorkbook {
  const dates = data.dates.map(day);
  const sheets = Object.entries(data.sheets as unknown as Record<string, [string, string, string, string, string, string[]][]>);
  return {
    fileName: "example.xlsx",
    data: sheets.map(([name, list]): DataSheet => {
      const markers = list.map(([nameEn, nameUa, category, standard, biohacker, values]) => ({
        ...toMarker({ nameEn, nameUa, category, standard, biohacker }, name),
        measurements: values.map((raw, i) => ({ date: dates[dates.length - values.length + i], raw, value: parseValue(raw) })),
      }));
      const used = new Set(markers.flatMap((m) => m.measurements.map((x) => +x.date)));
      return { name, markers, categories: [...new Set(markers.map((m) => m.category))], dates: dates.filter((d) => used.has(+d)) };
    }),
    info: [],
    events: data.events.map(([d, en, uk]) => ({ date: day(d), text: lang === "uk" ? uk : en })),
    person: { sex: "male", birthYear: 1985 },
  };
}
