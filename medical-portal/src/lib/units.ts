import type { Marker, Measurement, ParsedWorkbook, ReferenceRange } from "../types";
import { flagStatus } from "./flagStatus";
import { markerKey } from "./markerKey";

export type UnitSystem = "si" | "us";

interface Conversion {
  /** Normalized SI unit the file must use for this marker. */
  from: string;
  /** Conventional (US) unit shown after conversion. */
  to: string;
  factor: number;
  /** Decimals shown for converted values. */
  decimals: number;
}

const MMOL_TO_MGDL_CHOL: Omit<Conversion, "decimals"> = { from: "mmol/l", to: "mg/dL", factor: 38.67 };

/** SI → conventional factors (standard clinical conversion factors). */
const CONVERSIONS: Record<string, Conversion> = {
  "total cholesterol": { ...MMOL_TO_MGDL_CHOL, decimals: 0 },
  "ldl cholesterol": { ...MMOL_TO_MGDL_CHOL, decimals: 0 },
  "hdl cholesterol": { ...MMOL_TO_MGDL_CHOL, decimals: 0 },
  "non hdl cholesterol": { ...MMOL_TO_MGDL_CHOL, decimals: 0 },
  triglycerides: { from: "mmol/l", to: "mg/dL", factor: 88.57, decimals: 0 },
  "glucose fasting": { from: "mmol/l", to: "mg/dL", factor: 18.016, decimals: 0 },
  apob: { from: "g/l", to: "mg/dL", factor: 100, decimals: 0 },
  creatinine: { from: "µmol/l", to: "mg/dL", factor: 1 / 88.42, decimals: 2 },
  "uric acid": { from: "µmol/l", to: "mg/dL", factor: 1 / 59.48, decimals: 1 },
  urea: { from: "mmol/l", to: "mg/dL BUN", factor: 2.801, decimals: 1 },
  "total bilirubin": { from: "µmol/l", to: "mg/dL", factor: 1 / 17.104, decimals: 2 },
  "vitamin d 25 oh": { from: "nmol/l", to: "ng/mL", factor: 1 / 2.496, decimals: 0 },
  "testosterone total": { from: "nmol/l", to: "ng/dL", factor: 28.842, decimals: 0 },
  "free testosterone": { from: "pmol/l", to: "pg/mL", factor: 1 / 3.467, decimals: 0 },
  estradiol: { from: "pmol/l", to: "pg/mL", factor: 1 / 3.671, decimals: 0 },
  "cortisol morning": { from: "nmol/l", to: "µg/dL", factor: 1 / 27.59, decimals: 1 },
  "iron serum": { from: "µmol/l", to: "µg/dL", factor: 5.585, decimals: 0 },
  "magnesium serum": { from: "mmol/l", to: "mg/dL", factor: 2.431, decimals: 2 },
  hemoglobin: { from: "g/l", to: "g/dL", factor: 0.1, decimals: 1 },
  mchc: { from: "g/l", to: "g/dL", factor: 0.1, decimals: 1 },
  "total protein": { from: "g/l", to: "g/dL", factor: 0.1, decimals: 1 },
  albumin: { from: "g/l", to: "g/dL", factor: 0.1, decimals: 1 },
};

/** "ммоль/л", "mmol/L", "μmol/L", "umol/l" → "mmol/l" / "µmol/l". */
export function normalizeUnit(unit: string): string {
  return unit
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/μ|^u(?=mol)|мк/g, "µ")
    .replace(/ммоль/g, "mmol")
    .replace(/нмоль/g, "nmol")
    .replace(/пмоль/g, "pmol")
    .replace(/µмоль/g, "µmol")
    .replace(/моль/g, "mol")
    .replace(/г\/л/g, "g/l")
    .replace(/\/л$/, "/l");
}

function rangeUnitOf(r: ReferenceRange): string | undefined {
  return "unit" in r ? r.unit : undefined;
}

const known = (nameEn: string): Conversion | undefined => (Object.hasOwn(CONVERSIONS, markerKey(nameEn)) ? CONVERSIONS[markerKey(nameEn)] : undefined);

/** The conversion that applies to this marker, if its unit is the expected SI one. */
export function conversionFor(marker: Marker): Conversion | null {
  const c = known(marker.nameEn);
  const unit = rangeUnitOf(marker.standard);
  if (!c || !unit || normalizeUnit(unit) !== c.from) return null;
  return c;
}

/** Rounded to `d` decimals, as text and as the number that text says. */
const round = (n: number, d: number) => ({ raw: n.toFixed(d), numeric: Number(n.toFixed(d)) });

function convertValue(m: Measurement, c: Conversion, d: number): Measurement {
  const v = m.value;
  if (v.kind !== "number" && v.kind !== "operator") return m;
  const { raw, numeric } = round(v.numeric * c.factor, d);
  if (v.kind === "number") return { ...m, raw, value: { kind: "number", numeric, text: raw } };
  return { ...m, raw: v.op + raw, value: { kind: "operator", op: v.op, numeric, text: v.op + raw } };
}

/** A range in some other unit is left alone. */
function convertRange(r: ReferenceRange, c: Conversion, d: number): ReferenceRange {
  const unit = rangeUnitOf(r);
  if (!unit || normalizeUnit(unit) !== c.from) return r;
  const note = r.note ? ` (${r.note})` : "";
  const at = (n: number) => round(n * c.factor, d);
  switch (r.kind) {
    case "between":
      return { ...r, low: at(r.low).numeric, high: at(r.high).numeric, unit: c.to, raw: `${at(r.low).raw}–${at(r.high).raw} ${c.to}${note}` };
    case "lt":
    case "lte":
      return { ...r, high: at(r.high).numeric, unit: c.to, raw: `${r.kind === "lt" ? "<" : "≤"}${at(r.high).raw} ${c.to}${note}` };
    case "gt":
    case "gte":
      return { ...r, low: at(r.low).numeric, unit: c.to, raw: `${r.kind === "gt" ? ">" : "≥"}${at(r.low).raw} ${c.to}${note}` };
    case "none":
      return { ...r, unit: c.to };
    default:
      return r;
  }
}

export function convertMarker(marker: Marker, system: UnitSystem): Marker {
  if (system === "si") return marker;
  const c = conversionFor(marker);
  if (!c) return marker;
  const ranges = (m: Marker) => [m.standard, m.biohacker, ...(m.options?.standard ?? []), ...(m.options?.biohacker ?? [])];
  const statuses = (m: Marker) => m.measurements.map((x) => ranges(m).map((r) => flagStatus(x.value, r)).join()).join(";");
  const before = statuses(marker);
  // "30, from 30, below the range" would be nonsense: more decimals until what is shown agrees with the verdict.
  for (let d = c.decimals; ; d++) {
    const each = (r: ReferenceRange) => convertRange(r, c, d);
    const out: Marker = {
      ...marker,
      standard: each(marker.standard),
      biohacker: each(marker.biohacker),
      measurements: marker.measurements.map((m) => convertValue(m, c, d)),
      ...(marker.options && { options: { standard: marker.options.standard?.map(each), biohacker: marker.options.biohacker?.map(each) } }),
    };
    if (d >= c.decimals + 6 || statuses(out) === before) return out;
  }
}

/** The whole workbook in the chosen unit system (SI = as in the file). */
export function convertWorkbook(wb: ParsedWorkbook, system: UnitSystem): ParsedWorkbook {
  if (system === "si") return wb;
  return {
    ...wb,
    data: wb.data.map((s) => ({ ...s, markers: s.markers.map((m) => convertMarker(m, system)) })),
  };
}

/** The SI ↔ conventional pair known for a marker name, e.g. mmol/L ↔ mg/dL for LDL. */
export function molarFactor(nameEn: string): { from: string; to: string; factor: number } | null {
  const c = known(nameEn);
  // "mg/dL BUN" counts only the nitrogen of urea; labs' "mg/dL" may mean either.
  return c && !/BUN/.test(c.to) ? c : null;
}
