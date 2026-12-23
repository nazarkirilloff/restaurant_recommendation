#!/usr/bin/env node
// Browser tests for reading lab PDFs, against the built page.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as XLSX from "xlsx";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = fileURLToPath(new URL("..", import.meta.url));
const FIX = (f) => join(root, "fixtures", f);
const shots = process.env.SHOTS;
const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok: !!ok, detail });

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: "en-GB", viewport: { width: 1280, height: 900 } });
  const bad = [];
  page.on("console", (m) => (m.type() === "error" || /Content.Security|Trusted Type/i.test(m.text())) && bad.push(m.text().slice(0, 200)));
  page.on("pageerror", (e) => bad.push(String(e).slice(0, 200)));
  page.on("request", (r) => !/^(file|data|blob):/.test(r.url()) && bad.push(`request ${r.url()}`));
  page.on("dialog", (d) => void d.accept());
  await page.goto(`file://${join(root, "dist/index.html")}`);
  const dlg = page.getByRole("dialog");
  const submit = dlg.getByRole("button", { name: /^Add \d+ result/ });
  const row = (n) => page.locator("main button[aria-expanded]", { hasText: n }).first();
  const target = async (n) => dlg.getByLabel(`Marker for ${n}`, { exact: true }).evaluate((s) => s.selectedOptions[0].textContent);
  const value = (n) => dlg.getByLabel(`Value of ${n}`, { exact: true }).inputValue();
  const importPdf = async (f) => {
    await page.getByRole("button", { name: "Add results" }).click();
    await dlg.locator("input[type=file]").setInputFiles(FIX(f));
  };

  // Ukrainian report into an existing file.
  await page.setInputFiles("#file-input", FIX("sample_lab_results.xlsx"));
  await importPdf("lab_report_uk.pdf");
  await submit.waitFor({ timeout: 15_000 });
  if (shots) await page.screenshot({ path: join(shots, "pdf.png") });
  check("finds all 9 results and no page furniture", await dlg.getByText("9 results found").isVisible(), await dlg.innerText());
  check("takes the sampling date, not birth or print date", (await dlg.getByLabel("Test date").inputValue()) === "2026-05-19");
  check("matches ALT and TSH by Ukrainian names", (await target("Аланінамінотрансфераза (АЛТ)")) === "ALT" && (await target("ТТГ")) === "TSH");
  check("blood glucose and urine glucose are kept apart", (await dlg.getByLabel("Marker for Глюкоза", { exact: true }).evaluateAll((s) => s.map((x) => x.selectedOptions[0].textContent))).join() === "Glucose (Fasting),Urine Glucose");
  check("an unknown test becomes a new marker", /New marker: Білірубін прямий/.test(await target("Білірубін прямий")));
  await submit.click();
  check("results reach the dashboard", /High.*5,7/s.test(await row("Total Cholesterol").innerText()), await row("Total Cholesterol").innerText());
  check("a detection limit is judged as one", /In range.*< 9,0/s.test(await row("Anti-TPO").innerText()), await row("Anti-TPO").innerText());

  // English report, other column order and units.
  await importPdf("lab_report_en.pdf");
  await submit.waitFor({ timeout: 15_000 });
  check("g/dL becomes the file's g/L, and says so", (await value("Hemoglobin")) === "156" && (await dlg.getByText("Converted from 15.6 g/dL").count()) === 1);
  check("mg/dL becomes mmol/L", (await value("LDL-cholesterol")) === "2.302", await value("LDL-cholesterol"));
  check("shares and counts go to their own markers", (await dlg.getByLabel("Marker for Neutrophils", { exact: true }).evaluateAll((s) => s.map((x) => x.selectedOptions[0].textContent))).join() === "Neutrophils %,Neutrophils #");
  // Send two lines to one marker: must be refused.
  await dlg.getByLabel("Marker for Ferritin").selectOption({ label: "Hemoglobin" });
  await dlg.getByLabel("Add Ferritin").check();
  check("two lines for one marker can't be saved", await submit.isDisabled());
  await dlg.getByLabel("Marker for Ferritin").selectOption({ label: "Ferritin" });
  await submit.click();
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Download everything/ }).click()]);
  const ws = XLSX.read(readFileSync(await d.path())).Sheets.Blood;
  check("both imports are in the exported file", ws.O1?.v === "2026-05-19" && ws.P1?.v === "2026-06-02", `${ws.O1?.v} ${ws.P1?.v}`);

  // Things that can't be read say so.
  await importPdf("lab_report_scan.pdf");
  check("a scan is explained", /is a scan/.test(await dlg.getByRole("alert").innerText({ timeout: 15_000 })));
  await dlg.locator("footer").getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Add results" }).click();
  await dlg.locator("input[type=file]").setInputFiles({ name: "broken.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf") });
  check("a broken PDF is explained", /couldn't be read/.test(await dlg.getByRole("alert").innerText({ timeout: 15_000 })));
  await dlg.locator("footer").getByRole("button", { name: "Close" }).click();

  // Hostile text stays text; a PDF can also start a new workbook.
  await page.getByRole("button", { name: "New file" }).click();
  await page.setInputFiles("#file-input", FIX("hostile_report.pdf"));
  await submit.waitFor({ timeout: 15_000 });
  await dlg.getByLabel("Test date").fill("2026-01-01");
  await submit.click();
  await row("onerror").click();
  check("markup in a PDF is shown as text, not run", (await page.evaluate(() => window.__xss ?? null)) === null && (await page.locator("body").innerText()).includes("<img src=x"));
  await page.setViewportSize({ width: 375, height: 740 });
  await importPdf("lab_report_uk.pdf");
  await submit.waitFor({ timeout: 15_000 });
  if (shots) await page.screenshot({ path: join(shots, "pdf-phone.png") });
  check("review fits a phone", (await dlg.evaluate((x) => [...x.querySelectorAll("*")].every((n) => n.getBoundingClientRect().right <= innerWidth + 1))));
  check("no errors, violations or requests", bad.length === 0, bad.join(" | "));
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.name}${!r.ok && r.detail ? ` — ${r.detail}` : ""}`);
console.log(`\n${results.length - failed.length}/${results.length} PDF checks passed`);
process.exit(failed.length ? 1 : 0);
