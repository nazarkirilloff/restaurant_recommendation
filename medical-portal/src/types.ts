export type RangeMode = "standard" | "biohacker";

/** The limits if "1,100" in them means 1100 rather than 1.1; see lib/comparable.ts. */
export interface Grouped {
  low?: number;
  high?: number;
}

export type ReferenceRange =
  | {
      kind: "between";
      low: number;
      high: number;
      grouped?: Grouped;
      unit?: string;
      note?: string;
      raw: string;
    }
  | {
      kind: "lt" | "lte";
      high: number;
      grouped?: Grouped;
      unit?: string;
      note?: string;
      raw: string;
    }
  | {
      kind: "gt" | "gte";
      low: number;
      grouped?: Grouped;
      unit?: string;
      note?: string;
      raw: string;
    }
  | {
      kind: "qualitative";
      expected: string;
      note?: string;
      raw: string;
    }
  | {
      kind: "constant";
      note?: string;
      raw: string;
    }
  | {
      kind: "none";
      /** The file's range is for someone else, e.g. "men"; see lib/person.ts. */
      otherGroup?: string;
      /** The text can be read in two ways ("<1,000"), so nothing is judged by it. */
      unclear?: true;
      /** Known even though no range applies. */
      unit?: string;
      /** e.g. "past infection — immunity" from "N/A (past infection — immunity)". */
      note?: string;
      raw: string;
    };

export type CellValue =
  | { kind: "number"; numeric: number; text: string }
  | { kind: "operator"; op: "<" | ">" | "≤" | "≥"; numeric: number; text: string }
  | { kind: "qualitative"; text: string }
  | { kind: "empty" };

export type Status =
  | "low"
  | "normal"
  | "high"
  | "match"
  | "mismatch"
  | "borderline"
  | "info"
  | "unknown";

/** What the comma in "1,100" means; null: nobody can tell. */
export type Reading = "decimal" | "grouping" | null;

export interface Measurement {
  date: Date;
  raw: string;
  value: CellValue;
  /** Which stored result this is; stays the same when it's corrected. */
  id?: string;
  /** How the file it came from writes numbers, for texts like "1,100"; undefined: as the workbook it is in. */
  comma?: Reading;
}

/**
 * A reference range the portal knows for a marker whose file has none (lib/norms.ts).
 * used: it is now the marker's `standard`. Otherwise results aren't judged by it, because
 * shown: methods differ too much; unit: the result's unit is missing or another one;
 * person: the sex or birth year isn't known; age: it isn't for that age;
 * fasting: it is for a fasting test only, and the name doesn't say it was one.
 */
export interface NormUse {
  key: string;
  state: "used" | "shown" | "unit" | "person" | "age" | "fasting";
  /** Used, but some results get no verdict: the name doesn't say whether the test was fasting, or publications disagree. */
  open?: "fasting" | "grey";
}

export interface Marker {
  nameEn: string;
  nameUa: string;
  category: string;
  standard: ReferenceRange;
  biohacker: ReferenceRange;
  measurements: Measurement[];
  /** Results without a unit, shown apart from the marker of the same name because they may be in another unit. */
  apart?: true;
  /** The same for "1,100" in the ranges. */
  comma?: { standard?: Reading; biohacker?: Reading };
  /** Full cell text where a cell lists ranges for several groups. */
  source?: { standard?: string; biohacker?: string };
  /** Several of those ranges could apply, because the sex or age isn't known. */
  options?: Partial<Record<RangeMode, ReferenceRange[]>>;
  norm?: NormUse;
  /** The range is for an age: first and last year in which the person was that old. Other results aren't judged by it. */
  years?: Partial<Record<RangeMode, [number, number]>>;
}

export interface DataSheet {
  name: string;
  markers: Marker[];
  categories: string[];
  dates: Date[];
}

export interface InfoSheet {
  name: string;
  lines: string[];
}

/** Who the results belong to, as far as reference ranges need it. */
export interface Person {
  sex?: "male" | "female";
  birthYear?: number;
}

/** Something that may explain a change: a medicine started, an illness, a diet. */
export interface HealthEvent {
  date: Date;
  text: string;
}

export interface ParsedWorkbook {
  fileName: string;
  data: DataSheet[];
  info: InfoSheet[];
  /** From the "Events" sheet, oldest first. */
  events: HealthEvent[];
  /** From the "Profile" sheet. */
  person: Person;
}

export type ParseErrorCode =
  | "unsupportedType"
  | "tooLarge"
  | "unreadable"
  | "numbersUnreadable"
  | "noResultSheets"
  | "tooComplex"
  | "notLoaded"
  | "timeout";

export type ParseResult =
  /** `unread`: places with something that looks like a result but couldn't be read. */
  | { ok: true; workbook: ParsedWorkbook; unread?: string[] }
  | {
      ok: false;
      /** Stable identifier; the UI shows a translated message for it. */
      code: ParseErrorCode;
      /** English message (logs, tests). */
      message: string;
      detail?: string;
      /** File extension, for unsupportedType. */
      ext?: string;
    };
