// Shared by the browser tests: the built site with its real server, and pages
// that record everything that shouldn't happen.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startSite } from "../server/dev.ts";

export const { chromium, devices } = createRequire(import.meta.url)("playwright");
export const root = fileURLToPath(new URL("..", import.meta.url));
export const FIX = (f) => join(root, "fixtures", f);
export { startSite };

/** Runs one suite, prints its checks and sets the exit code. */
export async function suite(name, run) {
  const results = [];
  const check = (what, ok, detail = "") => results.push({ what, ok: !!ok, detail: String(detail) });
  // SITE=http://127.0.0.1:8787 tests a server that is already running (wrangler dev).
  const site = process.env.SITE ? { url: process.env.SITE, server: { listening: false } } : await startSite();
  const browser = await chromium.launch();
  try {
    await run({ check, site, browser });
  } catch (e) {
    check("the suite ran to the end", false, String(e?.stack ?? e).slice(0, 900));
  } finally {
    await browser.close();
    if (site.server.listening) site.server.close();
  }
  for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.what}${!r.ok && r.detail ? ` — ${r.detail}` : ""}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} ${name} checks passed`);
  process.exit(failed ? 1 : 0);
}

/**
 * A page of one person on one device. `bad` collects errors, policy violations
 * and requests to other addresses; `api` every call to the server with its body.
 */
export async function openPage(context, url, { expect = /$^/ } = {}) {
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const bad = [];
  const api = [];
  const asked = [];
  const answer = { accept: true };
  page.on("console", (m) => {
    const text = m.text();
    if ((m.type() === "error" || /Content.Security|Trusted Type|Refused to|Permissions-Policy/i.test(text)) && !expect.test(text)) bad.push(text.slice(0, 200));
  });
  page.on("pageerror", (e) => bad.push(String(e).slice(0, 200)));
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (!/^(data|blob):$/.test(u.protocol) && u.origin !== new URL(url).origin) bad.push(`request ${r.url()}`);
    if (u.pathname.startsWith("/api/")) api.push({ path: u.pathname, body: r.postData() ?? "" });
  });
  page.on("dialog", (d) => {
    asked.push(d.type());
    void (answer.accept ? d.accept() : d.dismiss());
  });
  await page.goto(url);
  const nav = page.getByRole("navigation", { name: "Main menu" });
  const h = {
    page, bad, api, asked, answer,
    dlg: page.getByRole("dialog"),
    h1: page.locator("#main h1"),
    /** Overview, Markers, Trends, Report or Cabinet. */
    go: (name) => nav.getByRole("button", { name, exact: name !== "Report" }).click(),
    open: (file) => page.setInputFiles("input[type=file]", typeof file === "string" ? FIX(file) : file),
    loaded: () => page.locator(".tiles").waitFor(),
    /** The row of a marker in the list, found with the search field. */
    async find(name) {
      if (!(await page.getByLabel("Find a marker").count())) await h.go("Markers");
      await page.getByLabel("Find a marker").fill(name);
      return page.locator(".op li button").filter({ has: page.locator("b", { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }) }).first();
    },
    async download(button) {
      const [d] = await Promise.all([page.waitForEvent("download"), button.click()]);
      return { name: d.suggestedFilename(), bytes: readFileSync(await d.path()) };
    },
    /** Creates a cabinet from the Cabinet screen; returns its recovery key. */
    async create(login, password, stay = false) {
      await h.go("Cabinet");
      await page.getByRole("button", { name: "Create a cabinet" }).first().click();
      await page.getByLabel("Choose a login").fill(login);
      await page.getByLabel("Choose a password").fill(password);
      if (stay) await page.getByLabel(/^Stay signed in/).check();
      await page.getByLabel(/^I agree that/).check();
      await page.getByLabel(/^I am at least 18/).check();
      await page.getByRole("button", { name: "Create the cabinet" }).click();
      await page.getByRole("heading", { name: "Save your recovery key" }).waitFor();
      const key = (await page.locator(".key span").allInnerTexts()).join("-");
      await page.getByLabel(/^The key is saved/).check();
      await page.getByRole("button", { name: "Go to the cabinet" }).click();
      return key;
    },
    async signIn(login, password, stay = false) {
      await page.getByLabel("Login", { exact: true }).fill(login);
      await page.getByLabel("Password", { exact: true }).fill(password);
      if (stay) await page.getByLabel(/^Stay signed in/).check();
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
    },
    saved: () => page.getByText("Everything is saved.").waitFor(),
  };
  return h;
}
