#!/usr/bin/env node
// Runs every *.e2e.mjs suite at the same time (each has its own browser) and
// fails if any of them does.
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL(".", import.meta.url));
const suites = readdirSync(dir).filter((f) => f.endsWith(".e2e.mjs"));
const codes = await Promise.all(
  suites.map(
    (f) =>
      new Promise((resolve) => {
        const p = spawn(process.execPath, [dir + f]);
        let out = "";
        p.stdout.on("data", (d) => (out += d));
        p.stderr.on("data", (d) => (out += d));
        p.on("close", (code) => {
          console.log(`== ${f}\n${out}`);
          resolve(code ?? 1);
        });
      }),
  ),
);
process.exit(codes.some((c) => c !== 0) ? 1 : 0);
