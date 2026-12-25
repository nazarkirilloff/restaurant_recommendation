// Cloudflare entry point: files come straight from the asset store, only
// /api/* runs this code (wrangler.jsonc → run_worker_first).
import { handleApi, tidy, type Db } from "./api.ts";

interface D1Result {
  results?: unknown[];
  meta: { changes?: number };
}
interface D1Statement {
  bind(...args: unknown[]): D1Statement;
  all(): Promise<D1Result>;
}
interface WorkerEnv {
  DB: { prepare(sql: string): D1Statement; batch(statements: D1Statement[]): Promise<D1Result[]> };
  ASSETS: { fetch(req: Request): Promise<Response> };
  CABINET_SECRET: string;
}

const open = ({ DB }: WorkerEnv): Db => ({
  async run(sql, ...args) {
    const r = await DB.prepare(sql).bind(...args).all();
    return { rows: (r.results ?? []) as never[], changes: r.meta.changes ?? 0 };
  },
  async batch(statements) {
    const all = await DB.batch(statements.map(([sql, ...args]) => DB.prepare(sql).bind(...args)));
    return all.map((r) => ({ changes: r.meta.changes ?? 0 }));
  },
});

export default {
  async scheduled(_: unknown, env: WorkerEnv): Promise<void> {
    await tidy(open(env));
  },
  async fetch(req: Request, env: WorkerEnv): Promise<Response> {
    if (!new URL(req.url).pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    return handleApi(req, { db: open(env), secret: env.CABINET_SECRET, ip: network(req.headers.get("cf-connecting-ip") ?? "unknown") });
  },
};

/** One IPv6 customer has at least a /64 and could otherwise use a new address for every guess. */
export function network(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.split("::");
  const a = head ? head.split(":") : [];
  const b = tail ? tail.split(":") : [];
  const full = tail === undefined ? a : [...a, ...Array<string>(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return full.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(":");
}
