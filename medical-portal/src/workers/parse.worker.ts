// Runs SheetJS off the main thread: reading files (lib/parseSafely.ts) and
// writing the .xlsx export (lib/exportInBrowser.ts).
import type { ParsedWorkbook } from "../types";
import { exportWorkbook } from "../lib/exportWorkbook";
import { parseBytes } from "../lib/parseFile";

type Request = { name: string; bytes: ArrayBuffer } | { exportWorkbook: ParsedWorkbook };

interface WorkerScope {
  onmessage: ((e: MessageEvent<Request>) => void) | null;
  postMessage(message: unknown): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (e) => {
  const req = e.data;
  scope.postMessage("exportWorkbook" in req ? exportWorkbook(req.exportWorkbook) : parseBytes(req.name, req.bytes));
};
