#!/usr/bin/env node
// Runs the *.e2e.mjs suites, a few at a time (each has its own browser and
// server), and fails if any of them does.
//   node e2e/run.mjs [name…]
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL(".", import.meta.url));
const pick = process.argv.slice(2);
const suites = readdirSync(dir).filter((f) => f.endsWith(".e2e.mjs") && (!pick.length || pick.some((p) => f.startsWith(p))));
const codes = [];
const next = async () => {
  for (let f; (f = suites.shift()); ) {
    codes.push(
      await new Promise((resolve) => {
        const start = Date.now();
        const p = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", dir + f]);
        let out = "";
        p.stdout.on("data", (d) => (out += d));
        p.stderr.on("data", (d) => (out += d));
        p.on("close", (code) => {
          console.log(`== ${f} (${((Date.now() - start) / 1000).toFixed(1)} s)\n${out}`);
          resolve(code ?? 1);
        });
      }),
    );
  }
};
await Promise.all(Array.from({ length: Math.max(2, Math.min(6, availableParallelism())) }, next));
process.exit(codes.some((c) => c !== 0) ? 1 : 0);
