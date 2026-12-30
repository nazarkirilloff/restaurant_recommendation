#!/usr/bin/env node
// Verifies that the built site keeps its privacy guarantees and stays light.
// Run by `npm run build`; or: node scripts/check-dist.mjs [path/to/dist]
//
//  1. The page has a strict Content-Security-Policy, before any script, and the
//     hosting headers repeat it.
//  2. Its inline script and style are exactly the ones the policy allows.
//  3. Only one module can send anything: src/cabinet/api.ts, to /api/ only. The
//     file readers (untrusted input) are in workers that have no network code.
//  4. Nothing is loaded from another address.
//  5. The offline worker never touches /api/ and has the right file list.
//  6. The first visit stays within its size budget.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const dist = process.argv[2] ?? fileURLToPath(new URL("../dist", import.meta.url));
const failures = [];
const fail = (msg) => failures.push(msg);
const read = (name) => {
  if (existsSync(join(dist, name))) return readFileSync(join(dist, name), "utf8");
  fail(`${name} is missing`);
  return "";
};
const html = read("index.html");
const assets = existsSync(join(dist, "assets")) ? readdirSync(join(dist, "assets")) : [];
const sha = (text) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

// --- 1. policy ---------------------------------------------------------------------
const metas = [...html.matchAll(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/gi)];
if (metas.length !== 1) fail(`expected exactly one CSP meta tag, found ${metas.length}`);
const text = metas[0]?.[1] ?? "";
const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)];
const inline = scripts.filter(([, attrs]) => !/\bsrc\s*=/.test(attrs));
const want = {
  "default-src": "'none'",
  "script-src": ["'self'", ...inline.map((m) => sha(m[2]))].join(" "),
  "style-src": ["'self'", ...styles.map((m) => sha(m[1]))].join(" "),
  "img-src": "'self' data:",
  "font-src": "'self'",
  "connect-src": "'self'",
  "worker-src": "'self'",
  "manifest-src": "'self'",
  "frame-src": "'none'",
  "object-src": "'none'",
  "media-src": "'none'",
  "base-uri": "'none'",
  "form-action": "'none'",
  "require-trusted-types-for": "'script'",
  "trusted-types": "default",
};
const got = Object.fromEntries(text.split(";").map((d) => d.trim()).filter(Boolean).map((d) => [d.split(/\s+/)[0], d.split(/\s+/).slice(1).join(" ")]));
for (const k of new Set([...Object.keys(want), ...Object.keys(got)])) {
  if (want[k] !== got[k]) fail(`CSP ${k} must be "${want[k] ?? "(absent)"}", got "${got[k] ?? "(missing)"}"`);
}
if (metas[0] && html.search(/<(script|style|link)\b/i) < metas[0].index) fail("the CSP meta tag comes after something it must govern");
const headers = read("_headers");
if (/^\s*Content-Security-Policy:\s*(.+)$/m.exec(headers)?.[1]?.trim() !== `${text}; frame-ancestors 'none'`) {
  fail("_headers CSP must equal the page's CSP plus frame-ancestors 'none'");
}
// The browser hashes inline code after HTML parsing, which rewrites these characters.
if (/[\0\r]/.test(html)) fail("NUL or CR character in the page: browsers would compute other hashes and block it");
if (/\s(style|on\w+)\s*=/i.test(html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ""))) fail("style or event attributes in the page: the CSP blocks them");

// --- 2. and 4. addresses -------------------------------------------------------------
const markup = html.replace(/<(script|style)\b([^>]*)>[\s\S]*?<\/\1>/gi, "<$1$2>").replace(/<!--[\s\S]*?-->/g, "");
const here = (url) => /^\/[\w./-]*$/.test(url) && !url.startsWith("//") && (url === "/" || existsSync(join(dist, url)));
for (const m of markup.matchAll(/\b(src|href|action|poster|data)\s*=\s*"([^"]*)"/gi)) if (!here(m[2])) fail(`the page points to something else than its own files: ${m[0].slice(0, 80)}`);
for (const m of styles.flatMap((s) => [...s[1].matchAll(/url\(\s*["']?([^"')]+)|@import/g)])) if (!m[1] || !(here(m[1]) || m[1].startsWith("data:image/svg+xml,"))) fail(`stylesheet loads ${m[0].slice(0, 80)}`);
for (const { src } of JSON.parse(read("manifest.webmanifest") || '{"icons":[]}').icons) if (!here(src)) fail(`manifest icon ${src} is not a file of the site`);

// --- 3. who can talk to a network -----------------------------------------------------
const NETWORK = {
  fetch: /\bfetch\b/,
  XMLHttpRequest: /XMLHttpRequest/,
  sendBeacon: /sendBeacon/,
  WebSocket: /\bWebSocket/,
  WebTransport: /\bWebTransport\b/,
  EventSource: /\bEventSource\b/,
  importScripts: /importScripts/,
  RTCPeerConnection: /RTCPeerConnection/,
};
const js = Object.fromEntries(assets.filter((f) => f.endsWith(".js")).map((f) => [f, read(`assets/${f}`)]));
const senders = [];
for (const [name, code] of Object.entries(js)) {
  // The one allowed call, exactly as src/cabinet/api.ts makes it.
  const calls = code.match(/\bfetch\(`\/api\/\$\{\w+\}`,/g) ?? [];
  if (calls.length) senders.push(`${name}×${calls.length}`);
  const rest = code.replace(/\bfetch\(`\/api\/\$\{\w+\}`,/g, "");
  for (const [api, re] of Object.entries(NETWORK)) {
    const m = re.exec(rest);
    if (m) fail(`${api} in assets/${name}: …${rest.slice(Math.max(0, m.index - 40), m.index + 40)}…`);
  }
}
if (senders.length !== 1 || !senders[0].endsWith("×1")) fail(`exactly one place may call the server, found: ${senders.join(", ") || "none"}`);
const parsers = Object.entries(js).filter(([, c]) => /openxmlformats/.test(c)).map(([n]) => n);
if (parsers.length !== 1 || !/^parse\.worker-/.test(parsers[0])) fail(`the spreadsheet reader must be in its worker only, found in: ${parsers.join(", ") || "nothing"}`);
const pdf = Object.entries(js).filter(([, c]) => /FlateDecode/.test(c)).map(([n]) => n);
if (pdf.length !== 1 || !/^pdf\.worker-/.test(pdf[0])) fail(`the PDF reader must be in its worker only, found in: ${pdf.join(", ") || "nothing"}`);
for (const [name, code] of Object.entries(js)) if (/\.worker-/.test(name) && senders.some((s) => s.startsWith(name)) && code) fail(`${name} may not talk to the server`);
if (assets.some((f) => f.endsWith(".map"))) fail("source maps in the build");

// --- 5. offline worker --------------------------------------------------------------------
const sw = read("sw.js").replace(/^\s*\/\/.*$/gm, "");
const files = JSON.parse(/const FILES = (\[.*?\]);/.exec(sw)?.[1] ?? "[]");
if (!files.includes("/") || files.length < 10) fail("sw.js has no file list");
for (const f of files) if (!here(f)) fail(`sw.js keeps ${f}, which is not a file of the site`);
if (!/const CACHE = "site-[0-9a-f]{12}"/.test(sw)) fail("sw.js has no version");
if (/\/api/.test(sw)) fail("sw.js must not mention /api/ (it passes such requests by)");
if (files.some((f) => /(parse|pdf)\.worker/.test(f))) fail("sw.js would download the big file readers on the first visit");

// --- 6. size -------------------------------------------------------------------------------
const zipped = (name) => gzipSync(readFileSync(join(dist, name)), { level: 9 }).length;
const entry = /<script type="module"[^>]*src="\/([^"]+)"/.exec(html)?.[1];
const preloaded = [...html.matchAll(/<link rel="modulepreload"[^>]*href="\/([^"]+)"/g)].map((m) => m[1]);
const fonts = assets.filter((f) => f.endsWith(".woff2"));
const kb = (n) => Math.round(n / 1000);
const code = entry ? [ "index.html", entry, ...preloaded ].reduce((n, f) => n + zipped(f), 0) : 0;
const font = fonts.reduce((n, f) => n + readFileSync(join(dist, "assets", f)).length, 0);
if (!entry) fail("the page has no module script");
if (code > 80_000) fail(`the first screen's page and code are ${kb(code)} KB compressed; the budget is 80 KB`);
if (font > 90_000) fail(`fonts are ${kb(font)} KB; the budget is 90 KB`);

if (failures.length) {
  console.error(`✗ ${dist}\n${failures.map((f) => `  - ${f}`).join("\n")}`);
  process.exit(1);
}
console.log(`✓ ${dist}: strict CSP, one module talks to /api/ (${senders[0]}), file readers only in workers without network code, no outside addresses; first screen ${kb(code)} KB + fonts ${kb(font)} KB`);
