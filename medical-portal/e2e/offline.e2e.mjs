#!/usr/bin/env node
// The site as an app: manifest, offline copy, updates, repeat visits.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openPage, root, startSite, suite } from "./lib.mjs";

const brand = JSON.parse(readFileSync(join(root, "src/brand.json"), "utf8"));

await suite("offline", async ({ check, browser }) => {
  // A copy of the build that can be "redeployed".
  const dist = mkdtempSync(join(tmpdir(), "analiznyk-dist-"));
  cpSync(join(root, "dist"), dist, { recursive: true });
  const page0 = readFileSync(join(dist, "index.html"), "utf8");
  const sw0 = readFileSync(join(dist, "sw.js"), "utf8");
  let site = await startSite({ dist });
  const port = Number(new URL(site.url).port);
  const stop = () => new Promise((ok) => { site.server.close(ok); site.server.closeAllConnections(); });
  try {
    const context = await browser.newContext({ locale: "en-GB", viewport: { width: 1280, height: 900 } });
    const a = await openPage(context, site.url, { expect: /ERR_CONNECTION_REFUSED|Failed to load resource|ERR_FAILED/ });
    const { page } = a;
    const ready = () => page.evaluate(() => navigator.serviceWorker.ready.then((r) => r.active.state === "activated" || new Promise((ok) => (r.active.onstatechange = () => ok(true)))));
    await ready();
    const cdp = await context.newCDPSession(page);
    const m = await cdp.send("Page.getAppManifest");
    const { installabilityErrors: ie } = await cdp.send("Page.getInstallabilityErrors");
    check("the browser accepts the manifest", JSON.parse(m.data || "{}").name === brand.en && m.errors.length === 0, JSON.stringify(m.errors));
    check("the page can be installed", ie.filter((x) => x.errorId !== "in-incognito").length === 0, JSON.stringify(ie));

    const cached = () => page.evaluate(async () => { const out = []; for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) out.push(new URL(r.url).pathname); return out; });
    check("the first visit keeps the site but not the big file readers", (await cached()).includes("/") && !(await cached()).some((x) => /(parse|pdf)\.worker/.test(x)), (await cached()).join());
    await a.open("sample_lab_results.xlsx");
    await a.loaded();
    await page.waitForFunction(async () => { for (const n of await caches.keys()) if ((await (await caches.open(n)).keys()).some((r) => /parse\.worker/.test(r.url))) return true; });

    // Repeat visit: nothing but the page itself and the session question is asked for.
    const asked = [];
    site.server.on("request", (req) => asked.push(req.url));
    await page.reload();
    await page.waitForLoadState("networkidle");
    check("a repeat visit downloads no code, styles or fonts again", !asked.some((x) => x.startsWith("/assets/")), asked.join());

    await stop();
    await page.reload();
    await a.open("sample_lab_results.xlsx");
    await a.loaded();
    for (const s of ["Markers", "Trends", "Report", "Cabinet"]) await a.go(s);
    await page.getByRole("button", { name: "Create a cabinet" }).waitFor();
    check("offline, the site opens, reads a file and shows every screen", true);
    await a.open("lab_report_uk.pdf");
    await page.getByText("The PDF reader couldn't be loaded").waitFor();
    check("a reader that isn't kept yet is said to be missing, not the file broken", true);
    await page.keyboard.press("Escape");
    check("only the site's own files are kept", (await cached()).every((x) => x === "/" || x === "/icon.svg" || x.startsWith("/assets/")), (await cached()).join());

    // A broken or hijacked answer doesn't replace the copy.
    writeFileSync(join(dist, "index.html"), page0);
    site = await startSite({ dist, port });
    const real = site.server.listeners("request")[0];
    let status = 500;
    site.server.removeAllListeners("request");
    site.server.on("request", (req, res) => (req.url === "/" && status ? res.writeHead(status, { "Content-Type": "text/html" }).end("<title>Broken</title>") : real(req, res)));
    await page.reload();
    await stop();
    await page.goto(site.url);
    check("a server error doesn't replace the copy", (await page.title()) === brand.en, await page.title());

    // A new version arrives at once, and the old one is cleared later.
    writeFileSync(join(dist, "index.html"), page0.replace(/<title>[^<]*<\/title>/, "<title>New</title>").replace("<div id=\"root\">", "<div id=\"root\" data-new>"));
    writeFileSync(join(dist, "sw.js"), sw0.replace(/site-[0-9a-f]{12}/, "site-aaaaaaaaaaaa"));
    site = await startSite({ dist, port });
    await page.goto(site.url);
    check("online, a new version is shown at once", (await page.locator("#root").getAttribute("data-new")) !== null);
    check("the new version is kept too", await page.waitForFunction(async () => (await caches.keys()).includes("site-aaaaaaaaaaaa"), null, { timeout: 8_000 }).then(() => true, () => false));
    check("no violations or errors", a.bad.length === 0, a.bad.join(" | "));
  } finally {
    if (site.server.listening) await stop();
    rmSync(dist, { recursive: true, force: true });
  }
});
