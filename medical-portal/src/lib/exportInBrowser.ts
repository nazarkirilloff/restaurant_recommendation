import type { ParsedWorkbook } from "../types";
import { exportName } from "./dates";
import { createSpreadsheetWorker } from "./spreadsheetWorker";

/** Builds the .xlsx in the worker (SheetJS never runs on the main thread). */
export function exportInBrowser(wb: ParsedWorkbook): Promise<File> {
  return new Promise((resolve, reject) => {
    const w = createSpreadsheetWorker();
    w.onmessage = (e: MessageEvent<ArrayBuffer>) => {
      w.terminate();
      resolve(new File([e.data], exportName(wb.fileName)));
    };
    w.onerror = (e) => {
      e.preventDefault();
      w.terminate();
      reject(new Error("export failed"));
    };
    w.postMessage({ exportWorkbook: wb });
  });
}

/** Hands a file to the browser's own download (a blob: URL, no network). */
export function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
