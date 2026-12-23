import type { ParseResult } from "../types";
import { parseSafely } from "./parseSafely";
import { createSpreadsheetWorker } from "./spreadsheetWorker";

/** How the app reads an uploaded file: in a Web Worker, with a timeout. */
export function parseInBrowser(file: File): Promise<ParseResult> {
  return parseSafely(file, { createWorker: createSpreadsheetWorker });
}
