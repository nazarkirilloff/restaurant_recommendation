// Reads the text of a PDF off the main thread. pdf.js normally starts a worker
// of its own from a URL; importing its worker module here makes it run inside
// this one instead, so the page still loads nothing. Its network code is
// removed at build time (see withoutNetworkCode in vite.config.ts).
import "pdfjs-dist/build/pdf.worker.min.mjs";
import { getDocument } from "pdfjs-dist/build/pdf.min.mjs";
import type { TextItem } from "../lib/labReport";

const MAX_PAGES = 30;

interface Scope {
  onmessage: ((e: MessageEvent<ArrayBuffer>) => void) | null;
  postMessage(message: unknown): void;
}
const scope = self as unknown as Scope;

export type PdfText = { ok: true; pages: TextItem[][] } | { ok: false; reason: "password" | "unreadable" };

async function read(bytes: ArrayBuffer): Promise<PdfText> {
  try {
    const doc = await getDocument({
      data: new Uint8Array(bytes),
      disableFontFace: true,
      useSystemFonts: false,
      useWasm: false,
      stopAtErrors: false,
      verbosity: 0,
    }).promise;
    const pages: TextItem[][] = [];
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      const p = await doc.getPage(n);
      const top = p.getViewport({ scale: 1 }).viewBox[3];
      const { items } = await p.getTextContent();
      pages.push(
        items.flatMap((i) =>
          "str" in i && i.str.trim()
            ? [{ text: i.str, x: i.transform[4], y: top - i.transform[5], w: i.width, h: i.height || Math.abs(i.transform[3]) || 10 }]
            : [],
        ),
      );
    }
    return { ok: true, pages };
  } catch (e) {
    return { ok: false, reason: (e as Error)?.name === "PasswordException" ? "password" : "unreadable" };
  }
}

scope.onmessage = (e) => void read(e.data).then((r) => scope.postMessage(r));
