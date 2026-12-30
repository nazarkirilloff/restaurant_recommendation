#!/usr/bin/env node
// Reading lab PDFs.
import * as XLSX from "xlsx";
import { openPage, suite } from "./lib.mjs";

await suite("PDF", async ({ check, site, browser }) => {
  const context = await browser.newContext({ locale: "en-GB", viewport: { width: 1280, height: 900 } });
  const a = await openPage(context, site.url);
  const { page, dlg } = a;
  const submit = dlg.getByRole("button", { name: /^Add \d+ result/ });
  const target = async (n) => dlg.getByLabel(`Marker for ${n}`, { exact: true }).evaluate((s) => s.selectedOptions[0].textContent);
  const targets = async (n) => (await dlg.getByLabel(`Marker for ${n}`, { exact: true }).evaluateAll((s) => s.map((x) => x.selectedOptions[0].textContent))).join();
  const value = (n) => dlg.getByLabel(`Value of ${n}`, { exact: true }).inputValue();
  const closeDlg = () => dlg.locator("footer").getByRole("button", { name: "Close" }).click();

  // Ukrainian report into an existing file.
  await a.open("sample_lab_results.xlsx");
  await a.loaded();
  await a.open("lab_report_uk.pdf");
  await submit.waitFor();
  check("finds all 9 results and no page furniture", await dlg.getByText("9 results found").isVisible(), await dlg.innerText());
  check("takes the sampling date, not birth or print date", (await dlg.getByLabel("Test date").inputValue()) === "2026-05-19");
  check("matches ALT and TSH by Ukrainian names", (await target("Аланінамінотрансфераза (АЛТ)")) === "ALT" && (await target("ТТГ")) === "TSH");
  check("blood glucose and urine glucose are kept apart", /^Glucose.*,Urine Glucose$/i.test(await targets("Глюкоза")), await targets("Глюкоза"));
  check("an unknown test becomes a new marker", /Білірубін прямий/.test(await target("Білірубін прямий")), await target("Білірубін прямий"));
  await submit.click();
  await a.loaded();
  const tc = await (await a.find("Total Cholesterol")).innerText();
  check("results reach the list", /5\.7[\s\S]*mmol/.test(tc) && /above the range/.test(tc), tc);
  const tpo = await (await a.find("Anti-TPO")).innerText();
  check("a detection limit is judged as one", /In range/.test(tpo) && /<\s*9/.test(tpo), tpo);

  // English report, other column order and units.
  await a.open("lab_report_en.pdf");
  await submit.waitFor();
  check("g/dL becomes the file's g/L, and says so", (await value("Hemoglobin")) === "156" && (await dlg.getByText("Converted from 15.6 g/dL").count()) === 1);
  check("mg/dL becomes mmol/L", (await value("LDL-cholesterol")) === "2.302", await value("LDL-cholesterol"));
  check("shares and counts go to their own markers", /%.*#|%.*abs/i.test(await targets("Neutrophils")), await targets("Neutrophils"));
  await dlg.getByLabel("Marker for Ferritin").selectOption({ label: "Hemoglobin" });
  await dlg.getByLabel("Add Ferritin").check();
  check("two lines for one marker can't be saved", await submit.isDisabled());
  await dlg.getByLabel("Marker for Ferritin").selectOption({ label: "Ferritin" });
  await submit.click();
  await a.go("Cabinet");
  const ws = XLSX.read((await a.download(page.getByRole("button", { name: "Download the table" }))).bytes).Sheets.Blood;
  check("both reports are in the table", ws.O1?.v === "2026-05-19" && ws.P1?.v === "2026-06-02", `${ws.O1?.v} ${ws.P1?.v}`);

  // Things that can't be read say so.
  await a.open("lab_report_scan.pdf");
  check("a scan is explained", /is a scan/.test(await dlg.getByRole("alert").innerText()));
  await closeDlg();
  await a.open({ name: "broken.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf") });
  check("a broken PDF is explained", /couldn't be read/.test(await dlg.getByRole("alert").innerText()));
  await closeDlg();

  // Hostile text stays text; a PDF can also start from nothing.
  await page.reload();
  await a.open("hostile_report.pdf");
  await submit.waitFor();
  await dlg.getByLabel("Test date").fill("2026-01-01");
  await submit.click();
  await a.go("Markers");
  await page.locator(".op li button", { hasText: "onerror" }).first().click();
  await page.locator(".dt").waitFor();
  check("markup in a PDF is shown as text, not run", (await page.evaluate(() => window.__xss ?? null)) === null && (await page.locator("body").innerText()).includes("<img src=x"));
  await page.setViewportSize({ width: 375, height: 740 });
  await a.open("lab_report_uk.pdf");
  await submit.waitFor();
  check("the review fits a phone", await dlg.evaluate((x) => [...x.querySelectorAll("*")].every((n) => n.getBoundingClientRect().right <= innerWidth + 1)));
  check("no errors, violations or outside requests", a.bad.length === 0, a.bad.join(" | "));
});
