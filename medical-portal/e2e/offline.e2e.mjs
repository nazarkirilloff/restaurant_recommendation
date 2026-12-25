#!/usr/bin/env node
// Browser tests for the hosted page as an app: manifest, offline copy, updates.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = fileURLToPath(new URL("..", import.meta.url));
const dist = (f) => readFileSync(join(root, "dist", f));
const brand = JSON.parse(readFileSync(join(root, "src/brand.json"), "utf8"));
const shots = process.env.SHOTS;
const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok: !!ok, detail });
const headers = Object.fromEntries([...dist("_headers").toString().matchAll(/^\s+([\w-]+):\s*(.+)$/gm)].map((m) => [m[1], m[2]]));

let mode = "ok";
const handler = (req, res) => {
  const path = req.url.split("?")[0];
  const send = (type, body, status = 200) => res.writeHead(status, { "Content-Type": type, ...headers }).end(body);
  if (path === "/sw.js") send("text/javascript", dist("sw.js"));
  else if (path === "/manifest.webmanifest") send("application/manifest+json", dist("manifest.webmanifest"));
  else if (path === "/" && mode === "broken") send("text/html", "<title>Server error</title>", 500);
  else if (path === "/" && mode === "new") send("text/html", "<title>New version</title>");
  else if (path === "/") send("text/html; charset=utf-8", dist("index.html"));
  else send("text/plain", "not found", 404);
};
let server = createServer(handler);
const listen = (port) => new Promise((r) => server.listen(port, "127.0.0.1", r));
const stop = () => new Promise((r) => (server.close(r), server.closeAllConnections()));
await listen(0);
const port = server.address().port;
const app = `http://127.0.0.1:${port}/`;

const tmp = mkdtempSync(join(tmpdir(), "portal-offline-"));
const context = await chromium.launchPersistentContext(tmp, { locale: "en-GB", viewport: { width: 1280, height: 900 } });
try {
  const page = await context.newPage();
  const bad = [];
  page.on("console", (m) => /Content.Security|Trusted Type|Manifest/i.test(m.text()) && bad.push(m.text().slice(0, 160)));
  page.on("pageerror", (e) => bad.push(String(e).slice(0, 160)));
  await page.goto(app);
  await page.evaluate(() => navigator.serviceWorker.ready.then((r) => r.active.state === "activated" || new Promise((ok) => (r.active.onstatechange = ok))));
  const cdp = await context.newCDPSession(page);
  const m = await cdp.send("Page.getAppManifest");
  const { installabilityErrors: ie } = await cdp.send("Page.getInstallabilityErrors");
  check("the browser accepts the manifest", JSON.parse(m.data || "{}").name === brand.en && m.errors.length === 0, JSON.stringify(m.errors));
  check("the page can be installed", ie.length === 0, JSON.stringify(ie));

  const cached = () => page.evaluate(async () => (await (await caches.open("portal-page")).keys()).map((r) => r.url));
  await page.goto(app); // second visit: a copy is kept
  await page.waitForFunction(async () => (await (await caches.open("portal-page")).keys()).length === 1);
  await stop();
  await page.goto(app);
  await page.setInputFiles("#file-input", join(root, "fixtures/sample_lab_results.xlsx"));
  await page.getByRole("button", { name: "New file" }).waitFor({ timeout: 15_000 });
  check("offline, the page opens and reads a file", true);
  check("only the page is kept, never results", (await cached()).join() === app, (await cached()).join());

  server = createServer(handler);
  await listen(port);
  mode = "broken";
  await page.goto(app);
  await page.waitForTimeout(300);
  await stop();
  await page.goto(app);
  check("a server error doesn't replace the copy", (await page.title()) === brand.en, await page.title());

  server = createServer(handler);
  await listen(port);
  mode = "ok";
  await page.goto(app);
  await page.getByRole("button", { name: "Privacy and limits" }).click();
  if (shots) await page.screenshot({ path: join(shots, "privacy.png") });
  check("privacy information opens", await page.getByRole("dialog").getByText("What the website sees").isVisible());
  mode = "new";
  await page.goto(app);
  check("online, a new version is shown at once", (await page.title()) === "New version", await page.title());
  check("no violations, manifest warnings or errors", bad.length === 0, bad.join(" | "));
} finally {
  await context.close();
  if (server.listening) await stop();
  rmSync(tmp, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.name}${!r.ok && r.detail ? ` — ${r.detail}` : ""}`);
console.log(`\n${results.length - failed.length}/${results.length} offline checks passed`);
process.exit(failed.length ? 1 : 0);
