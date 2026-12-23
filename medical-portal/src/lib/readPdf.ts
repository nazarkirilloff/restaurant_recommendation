import type { PdfText } from "../workers/pdf.worker";
import PdfWorker from "../workers/pdf.worker?worker&inline";
import { LIMITS } from "./limits";
import { readLabReport, type LabReport } from "./labReport";

export type PdfError = "password" | "unreadable" | "scan" | "noRows" | "tooLarge";
export type PdfResult = { ok: true; report: LabReport } | { ok: false; error: PdfError };

const TIMEOUT_MS = 30_000;

/** Reads a lab report PDF on this device: nothing is uploaded. */
export async function readPdf(file: File): Promise<PdfResult> {
  if (file.size > LIMITS.maxBytes) return { ok: false, error: "tooLarge" };
  const bytes = await file.arrayBuffer();
  const text = await new Promise<PdfText>((resolve) => {
    const w = new PdfWorker();
    const done = (r: PdfText) => {
      clearTimeout(timer);
      w.terminate();
      resolve(r);
    };
    const timer = setTimeout(() => done({ ok: false, reason: "unreadable" }), TIMEOUT_MS);
    w.onmessage = (e: MessageEvent<PdfText>) => done(e.data);
    w.onerror = (e) => {
      e.preventDefault();
      done({ ok: false, reason: "unreadable" });
    };
    w.postMessage(bytes, [bytes]);
  });
  if (!text.ok) return { ok: false, error: text.reason };
  // A scanned page is a picture: no text to read.
  if (text.pages.every((p) => p.length < 5)) return { ok: false, error: "scan" };
  const report = readLabReport(text.pages);
  return report.rows.length ? { ok: true, report } : { ok: false, error: "noRows" };
}
