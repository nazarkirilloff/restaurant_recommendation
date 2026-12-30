// The whole site on this computer: the built page with its hosting headers and
// the cabinet's API over an SQLite database.
//   npm run build && npm run server            (memory only)
//   DB=cabinet.sqlite npm run server           (kept in a file)
// Also used by the browser tests.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { handleApi } from "./api.ts";
import { openDb } from "./node.ts";

const DIST = fileURLToPath(new URL("../dist", import.meta.url));
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".json": "application/json",
};

/** The rules of dist/_headers that apply to a path, as the host would send them. */
export function hostHeaders(path: string, dist = DIST): Record<string, string> {
  const out: Record<string, string> = {};
  let on = false;
  for (const line of readFileSync(join(dist, "_headers"), "utf8").split("\n")) {
    if (/^\//.test(line)) on = path.startsWith(line.trim().replace(/\*$/, ""));
    const m = on && /^\s+([\w-]+):\s*(.+)$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export function startSite({ port = 0, db = openDb(), ip = "127.0.0.1", secret = randomBytes(32).toString("hex"), dist = DIST } = {}): Promise<{ server: Server; url: string; db: typeof db }> {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    if (url.pathname.startsWith("/api/")) {
      const body = req.method === "GET" || req.method === "HEAD" ? undefined : (ReadableFrom(req) as BodyInit);
      const request = new Request(url, { method: req.method, headers: req.headers as Record<string, string>, body, duplex: "half" } as RequestInit);
      const answer = await handleApi(request, { db, secret, ip });
      res.writeHead(answer.status, Object.fromEntries(answer.headers)).end(Buffer.from(await answer.arrayBuffer()));
      return;
    }
    const file = join(dist, normalize(url.pathname === "/" ? "/index.html" : url.pathname));
    if (!file.startsWith(dist) || /_headers$/.test(file) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, hostHeaders("/", dist)).end();
      return;
    }
    const zip = /\bgzip\b/.test(String(req.headers["accept-encoding"])) && /\.(html|js|css|svg|json|webmanifest)$/.test(file);
    const data = readFileSync(file);
    res
      .writeHead(200, { "Cache-Control": "public, max-age=0, must-revalidate", "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", ...(zip && { "Content-Encoding": "gzip" }), ...hostHeaders(url.pathname, dist) })
      .end(zip ? gzipSync(data) : data);
  });
  return new Promise((ok) => server.listen(port, "127.0.0.1", () => ok({ server, db, url: `http://127.0.0.1:${(server.address() as { port: number }).port}` })));
}
const ReadableFrom = (req: AsyncIterable<Uint8Array>) =>
  new ReadableStream({
    async start(c) {
      for await (const part of req) c.enqueue(new Uint8Array(part));
      c.close();
    },
  });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { url } = await startSite({ port: 8787, db: openDb(process.env.DB ?? ":memory:"), secret: process.env.CABINET_SECRET ?? (process.env.DB ? "only-for-this-computer-not-a-real-secret" : undefined) });
  console.log(url);
}
