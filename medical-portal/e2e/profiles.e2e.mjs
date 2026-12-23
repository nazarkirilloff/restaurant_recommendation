#!/usr/bin/env node
// Browser tests for several encrypted copies, and ranges by sex.
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = fileURLToPath(new URL("..", import.meta.url));
const FIX = (f) => join(root, "fixtures", f);
const shots = process.env.SHOTS;
const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok: !!ok, detail });
const tmp = mkdtempSync(join(tmpdir(), "portal-profiles-"));
const context = await chromium.launchPersistentContext(tmp, { locale: "en-GB", viewport: { width: 1280, height: 900 } });
try {
  const page = await context.newPage();
  const bad = [];
  const asked = [];
  let accept = true;
  page.on("console", (m) => (m.type() === "error" || /Content.Security|Trusted Type/i.test(m.text())) && bad.push(m.text().slice(0, 160)));
  page.on("pageerror", (e) => bad.push(String(e).slice(0, 160)));
  page.on("dialog", (d) => {
    asked.push(d.message());
    void (accept ? d.accept() : d.dismiss());
  });
  await page.goto(`file://${join(root, "dist/index.html")}`);
  const pass = page.getByLabel("Passphrase", { exact: true });
  const dlg = page.getByRole("dialog");
  const title = () => page.locator("header [title]").first().getAttribute("title");
  const setUp = async (label, secret, file) => {
    await page.getByLabel(/^Whose results/).fill(label);
    await pass.fill(secret);
    await page.getByLabel("Repeat passphrase").fill(secret);
    await page.getByRole("button", { name: "Turn on" }).click();
    await page.getByText(/saved encrypted/).waitFor({ timeout: 15_000 });
    await page.setInputFiles("#file-input", FIX(file));
    await page.getByRole("button", { name: "New file" }).waitFor({ timeout: 15_000 });
    await page.getByRole("button", { name: "New file" }).click();
    await page.getByText(new RegExp(`for “${label}”`)).waitFor({ timeout: 15_000 });
  };
  const unlock = async (label, secret) => {
    await page.reload();
    if (label) await page.getByLabel("Whose file").selectOption({ label });
    await pass.fill(secret);
    await page.getByRole("button", { name: "Open saved file" }).click();
  };

  await page.getByRole("checkbox", { name: /Remember my last file/ }).check();
  await setUp("Mum", "correct horse battery", "sample_lab_results.xlsx");

  // Opening somebody else's file must not overwrite Mum's copy unasked.
  accept = false;
  await page.setInputFiles("#file-input", FIX("realistic_lab_results.xlsx"));
  await page.getByRole("button", { name: "New file" }).waitFor();
  check("a different file asks before replacing a saved copy", asked.some((m) => /Replace the saved copy “Mum”/.test(m)), asked.join(" | "));
  accept = true;
  await page.getByRole("button", { name: "New file" }).click();

  await page.getByRole("button", { name: "Add another person" }).click();
  await setUp("Dad", "another secret phrase", "realistic_lab_results.xlsx");
  if (shots) await page.screenshot({ path: join(shots, "profiles.png"), fullPage: true });

  await unlock("Mum", "another secret phrase");
  check("one person's passphrase doesn't open another's copy", /Wrong passphrase/.test(await page.getByRole("alert").innerText({ timeout: 15_000 })));
  await unlock("Mum", "correct horse battery");
  await page.getByRole("button", { name: "New file" }).waitFor({ timeout: 15_000 });
  check("Mum's copy is intact", (await title()) === "sample_lab_results.xlsx", await title());

  // Ranges by sex, saved with the copy.
  check("the page asks whose ranges apply", await page.getByText(/Some ranges in this file are for one sex/).isVisible());
  await page.getByRole("button", { name: "Sex and age" }).first().click();
  await dlg.getByLabel(/^Sex/).selectOption("female");
  await dlg.getByLabel("Birth year").fill("1980");
  await dlg.getByRole("button", { name: "Save", exact: true }).click();
  const hb = page.locator("main button[aria-expanded]", { hasText: "Hemoglobin" }).filter({ hasText: "Гемоглобін" }).first();
  check("a range for men gives a woman no verdict, but keeps the unit", /No verdict[\s\S]*155[\s\S]*g\/L[\s\S]*≠ men/.test(await hb.innerText()), await hb.innerText());
  check("the question is gone once answered", (await page.getByText(/Some ranges in this file are for one sex/).count()) === 0);
  await page.waitForTimeout(1_000);
  await unlock("Mum", "correct horse battery");
  await hb.waitFor({ timeout: 15_000 });
  check("edits were saved into the encrypted copy", /No verdict/.test(await hb.innerText()));

  await page.getByRole("button", { name: "New file" }).click();
  await page.reload();
  await page.getByLabel("Whose file").selectOption({ label: "Dad" });
  await page.getByRole("button", { name: "Forget it" }).click();
  await page.getByText(/encrypted\): Mum/).waitFor();
  check("forgetting one copy keeps the other", (await page.getByLabel("Whose file").count()) === 0);
  await page.getByRole("checkbox", { name: /Remember my last file/ }).uncheck();
  await page.waitForTimeout(500);
  const left = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open("medical-portal", 1); r.onsuccess = () => { const g = r.result.transaction("files").objectStore("files").getAllKeys(); g.onsuccess = () => res(g.result); }; }));
  check("turning it off leaves nothing stored", left.length === 0, JSON.stringify(left));
  check("no errors or violations", bad.length === 0, bad.join(" | "));
} finally {
  await context.close();
  rmSync(tmp, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.name}${!r.ok && r.detail ? ` — ${r.detail}` : ""}`);
console.log(`\n${results.length - failed.length}/${results.length} profile checks passed`);
process.exit(failed.length ? 1 : 0);
