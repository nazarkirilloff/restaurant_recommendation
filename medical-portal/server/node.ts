// The same server in Node with an SQLite file or memory: for development and tests.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { Db } from "./api.ts";

export function openDb(path = ":memory:"): Db & { raw: DatabaseSync } {
  const raw = new DatabaseSync(path);
  raw.exec("PRAGMA foreign_keys = ON");
  if (!raw.prepare("SELECT 1 FROM sqlite_master WHERE name = 'accounts'").get()) {
    const dir = new URL("./migrations/", import.meta.url);
    for (const f of readdirSync(dir).sort()) raw.exec(readFileSync(new URL(f, dir), "utf8"));
  }
  const cache = new Map<string, StatementSync>();
  const run = (sql: string, args: (string | number)[]) => {
    let s = cache.get(sql);
    if (!s) cache.set(sql, (s = raw.prepare(sql)));
    const rows = s.all(...args);
    return { rows: rows as never[], changes: Number((raw.prepare("SELECT changes() AS n").get() as { n: number }).n) };
  };
  return {
    raw,
    run: async (sql, ...args) => run(sql, args),
    async batch(statements) {
      raw.exec("BEGIN");
      try {
        const out = statements.map(([sql, ...args]) => run(sql, args));
        raw.exec("COMMIT");
        return out;
      } catch (e) {
        raw.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
