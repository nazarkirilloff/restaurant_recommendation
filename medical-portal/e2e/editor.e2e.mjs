#!/usr/bin/env node
// Browser tests for entering, correcting and exporting results, against the
// built page. Run after `npm run build`: node e2e/editor.e2e.mjs
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as XLSX from "xlsx";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = fileURLToPath(new URL("..", import.meta.url));
const shots = process.env.SHOTS;
const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok: !!ok, detail });

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: "en-GB", viewport: { width: 1280, height: 900 } });
  const bad = [];
  const dialogs = [];
  let accept = true;
  page.on("console", (m) => (m.type() === "error" || /Content.Security|Trusted Type/i.test(m.text())) && bad.push(m.text().slice(0, 160)));
  page.on("pageerror", (e) => bad.push(String(e).slice(0, 160)));
  page.on("request", (r) => !/^(file|data|blob):/.test(r.url()) && bad.push(`request ${r.url()}`));
  page.on("dialog", (d) => {
    dialogs.push(d.type());
    void (accept ? d.accept() : d.dismiss());
  });
  await page.goto(`file://${join(root, "dist/index.html")}`);
  const download = async () => {
    const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Download everything/ }).click()]);
    return { name: d.suggestedFilename(), path: await d.path() };
  };
  const row = (n) => page.locator("main button[aria-expanded]", { hasText: n }).first();

  // Add a day to an existing file.
  await page.setInputFiles("#file-input", join(root, "fixtures/sample_lab_results.xlsx"));
  await page.getByRole("button", { name: "Add results" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Test date").fill("2026-06-01");
  await dlg.getByLabel(/^Total Cholesterol/).fill("6,1");
  check("typed value is judged at once", await dlg.getByText("High", { exact: true }).isVisible());
  if (shots) await page.screenshot({ path: join(shots, "editor.png") });
  await dlg.getByRole("button", { name: "Save", exact: true }).click();
  check("dashboard shows the new result", /High.*6,1/s.test(await row("Total Cholesterol").innerText()));

  // Losing unsaved edits needs confirmation.
  accept = false;
  await page.getByRole("button", { name: "New file" }).click();
  check("leaving with unsaved edits asks first", dialogs.at(-1) === "confirm" && (await row("Total Cholesterol").count()) === 1);
  accept = true;

  // Export, and read the file back independently.
  let f = await download();
  let ws = XLSX.read(readFileSync(f.path)).Sheets.Blood;
  check("export has the original name and the new column", f.name === "sample_lab_results.xlsx" && ws.O1?.v === "2026-06-01" && ws.O2?.v === "6,1", `${f.name} ${ws.O1?.v} ${ws.O2?.v}`);

  // Correct, then remove, from the marker's history.
  await row("Total Cholesterol").click();
  await page.getByRole("button", { name: "Edit results of 1 Jun 2026" }).click();
  check("editing opens that day with its value", (await dlg.getByLabel("Test date").inputValue()) === "2026-06-01" && (await dlg.getByLabel(/^Total Cholesterol/).inputValue()) === "6,1");
  await dlg.getByLabel(/^Total Cholesterol/).fill("");
  await dlg.getByRole("button", { name: "Save", exact: true }).click();
  check("clearing a value removes the result", /4\.74/.test(await row("Total Cholesterol").innerText()));
  await download();

  // Start without a spreadsheet; US units on screen must not affect what is saved.
  await page.getByRole("button", { name: "New file" }).click();
  await page.getByRole("button", { name: /Start with an empty one/ }).click();
  await dlg.getByLabel("Name", { exact: true }).fill("Total Cholesterol");
  await dlg.getByLabel("Reference range").fill("<5.0 mmol/L");
  await dlg.getByRole("button", { name: "Add marker" }).click();
  await dlg.getByLabel(/^Total Cholesterol/).fill("5.4");
  await dlg.getByLabel("Test date").fill("2099-01-01");
  check("a future date can't be saved", await dlg.getByRole("button", { name: "Save", exact: true }).isDisabled());
  await dlg.getByLabel("Test date").fill("2026-06-01");
  await dlg.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("radio", { name: "US" }).first().click();
  check("US units still convert the entered value", /209/.test(await row("Total Cholesterol").innerText()), await row("Total Cholesterol").innerText());
  f = await download();
  ws = XLSX.read(readFileSync(f.path)).Sheets.Blood;
  check("a workbook from scratch exports in the entered units", ws.F2?.v === 5.4 && ws.D2?.v === "<5.0 mmol/L");
  await page.getByRole("button", { name: "New file" }).click();

  // Phone width: the dialog must fit.
  await page.setViewportSize({ width: 375, height: 740 });
  await page.reload();
  await page.setInputFiles("#file-input", join(root, "fixtures/sample_lab_results.xlsx"));
  await page.getByRole("button", { name: "Add results" }).click();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check("no sideways scrolling on a phone", overflow <= 0, `${overflow}px`);
  if (shots) await page.screenshot({ path: join(shots, "editor-phone.png") });
  check("no errors, violations or requests", bad.length === 0, bad.join(" | "));
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.name}${!r.ok && r.detail ? ` — ${r.detail}` : ""}`);
console.log(`\n${results.length - failed.length}/${results.length} editor checks passed`);
process.exit(failed.length ? 1 : 0);
