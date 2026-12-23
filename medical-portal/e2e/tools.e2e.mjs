#!/usr/bin/env node
// Browser tests for events, date comparison and retest reminders.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = fileURLToPath(new URL("..", import.meta.url));
const shots = process.env.SHOTS;
const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok: !!ok, detail });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: "en-GB", viewport: { width: 1280, height: 900 } });
  const bad = [];
  page.on("console", (m) => (m.type() === "error" || /Content.Security|Trusted Type/i.test(m.text())) && bad.push(m.text().slice(0, 160)));
  page.on("pageerror", (e) => bad.push(String(e).slice(0, 160)));
  page.on("request", (r) => !/^(file|data|blob):/.test(r.url()) && bad.push(`request ${r.url()}`));
  page.on("dialog", (d) => void d.accept());
  await page.goto(`file://${join(root, "dist/index.html")}`);
  await page.setInputFiles("#file-input", join(root, "fixtures/sample_lab_results.xlsx"));
  const dlg = page.getByRole("dialog");
  const close = () => dlg.getByRole("button", { name: "Close" }).click();
  const chart = page.getByRole("img", { name: /Trend chart/ }).first();
  const row = page.locator("main button[aria-expanded]", { hasText: "Total Cholesterol" }).first();
  const dl = async (button) => {
    const [d] = await Promise.all([page.waitForEvent("download"), button.click()]);
    return { name: d.suggestedFilename(), bytes: readFileSync(await d.path()) };
  };

  await page.getByRole("button", { name: "Events", exact: true }).click();
  await dlg.locator("input[type=date]").fill("2024-05-01");
  await dlg.getByLabel("What happened").fill("Started a statin");
  await dlg.getByRole("button", { name: "Add event" }).click();
  await dlg.getByText("Started a statin").waitFor();
  await close();
  await row.click();
  check("the event is drawn and explained on the chart", (await page.getByText("1 May 2024: Started a statin").count()) === 1 && (await chart.locator("text", { hasText: /^1$/ }).count()) === 1);
  if (shots) await page.locator("main section", { hasText: "Total Cholesterol" }).first().screenshot({ path: join(shots, "events.png"), clip: undefined });
  const file = await dl(page.getByRole("button", { name: /Download everything/ }));
  await page.reload();
  await page.setInputFiles("#file-input", { name: "again.xlsx", mimeType: "", buffer: file.bytes });
  await row.click();
  check("events survive download and reopening", (await page.getByText("1 May 2024: Started a statin").count()) === 1);

  await page.getByRole("button", { name: "Compare dates" }).click();
  await dlg.getByLabel("Earlier").selectOption({ label: "19 Jan 2023" });
  const cells = await dlg.locator("tr", { hasText: "Total Cholesterol" }).first().innerText();
  check("comparison shows both values and the change", /6\.12[\s\S]*High[\s\S]*4\.74[\s\S]*In range[\s\S]*↘ 1\.38/.test(cells), cells);
  if (shots) await page.screenshot({ path: join(shots, "compare.png") });
  await close();

  await page.getByRole("button", { name: "What to retest" }).click();
  if (shots) await page.screenshot({ path: join(shots, "retest.png") });
  const save = dlg.getByRole("button", { name: "Save calendar file" });
  let ics = (await dl(save)).bytes.toString();
  check("the reminder doesn't name markers by default", /SUMMARY:Lab tests/.test(ics) && !/Lp\(a\)/.test(ics));
  await dlg.getByLabel(/Include marker names/).check();
  ics = (await dl(save)).bytes.toString().replace(/\r\n /g, "");
  check("marker names are added when asked", /DESCRIPTION:.*Lp\(a\)/.test(ics));
  await close();
  check("no errors, violations or requests", bad.length === 0, bad.join(" | "));
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.name}${!r.ok && r.detail ? ` — ${r.detail}` : ""}`);
console.log(`\n${results.length - failed.length}/${results.length} tool checks passed`);
process.exit(failed.length ? 1 : 0);
