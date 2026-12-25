#!/usr/bin/env node
// Reading, entering, correcting, comparing and exporting results.
import * as XLSX from "xlsx";
import { openPage, suite } from "./lib.mjs";

await suite("result", async ({ check, site, browser }) => {
  const context = await browser.newContext({ locale: "en-GB", viewport: { width: 1280, height: 900 } });
  const a = await openPage(context, site.url);
  const { page, dlg } = a;
  const row = async (n) => (await a.find(n)).innerText();
  const table = () => page.getByRole("button", { name: "Download the table" });

  // The example is an example: nothing in it can be edited or saved.
  await page.getByRole("button", { name: "Try it with an example" }).click();
  await a.loaded();
  check("the example says that it is one", await page.getByText("the values are invented").isVisible());
  check("the example counts what is out of range", /^Six markers out of range$/.test(await a.h1.innerText()), await a.h1.innerText());

  // Add a day to an existing file.
  await a.open("sample_lab_results.xlsx");
  await a.loaded();
  check("a file replaces the example", (await page.getByText("the values are invented").count()) === 0);
  await page.getByRole("button", { name: "Add results" }).click();
  await dlg.getByRole("button", { name: "Enter by hand" }).click();
  await dlg.getByLabel("Test date").fill("2026-06-01");
  await dlg.getByLabel(/^Total cholesterol/i).fill("6,1");
  check("a typed value is judged at once", /22% above the range/.test(await dlg.locator(".edt li").first().innerText()), await dlg.locator(".edt li").first().innerText());
  await dlg.getByRole("button", { name: "Save", exact: true }).click();
  check("the new result is shown", /6\.1[\s\S]*mmol\/L/.test(await row("Total Cholesterol")) && /22% above/.test(await row("Total Cholesterol")), await row("Total Cholesterol"));

  // Losing unsaved edits needs confirmation.
  a.answer.accept = false;
  await page.reload().catch(() => {});
  check("closing with typed results asks first", a.asked.at(-1) === "beforeunload" && /6\.1/.test(await row("Total Cholesterol")), a.asked.join());
  a.answer.accept = true;

  // Export, and read the file back independently.
  await a.go("Cabinet");
  let f = await a.download(table());
  let ws = XLSX.read(f.bytes).Sheets.Blood;
  check("the table has the original name and the new day", f.name === "sample_lab_results.xlsx" && ws.O1?.v === "2026-06-01" && ws.O2?.v === "6,1", `${f.name} ${ws.O1?.v} ${ws.O2?.v}`);

  // Correct, then remove, from the marker's page.
  await (await a.find("Total Cholesterol")).click();
  await page.getByRole("button", { name: "Edit results of 1 Jun 2026" }).click();
  check("editing opens that day with its value", (await dlg.getByLabel("Test date").inputValue()) === "2026-06-01" && (await dlg.getByLabel(/^Total cholesterol/i).inputValue()) === "6,1");
  await dlg.getByLabel(/^Total cholesterol/i).fill("");
  await dlg.getByRole("button", { name: "Save", exact: true }).click();
  check("clearing a value removes the result", /4\.74/.test(await page.locator(".dt-v").innerText()), await page.locator(".dt-v").innerText());

  // Events on the chart; the table keeps them.
  await a.go("Trends");
  await page.getByRole("button", { name: "Events", exact: true }).click();
  await dlg.locator("input[type=date]").fill("2024-05-01");
  await dlg.getByLabel("What happened").fill("Started a statin");
  await dlg.getByRole("button", { name: "Add event" }).click();
  await dlg.getByRole("button", { name: "Remove Started a statin" }).waitFor();
  await dlg.getByRole("button", { name: "Done" }).click();
  const shown = () => page.locator("#main").getByText(/1\s+May\s+2024: Started a statin/).first().waitFor({ timeout: 4_000 }).then(() => true, () => false);
  check("an event is explained under the chart", await shown());
  await a.go("Cabinet");
  f = await a.download(table());
  await page.reload();
  check("a guest's results are gone after a reload", (await a.h1.innerText()) === "See what in your lab results is out of range");
  await a.open({ name: "again.xlsx", mimeType: "", buffer: f.bytes });
  await a.loaded();
  await a.go("Trends");
  check("events survive download and reopening", await shown());

  // Two dates.
  await a.go("Cabinet");
  await page.locator(".arc").waitFor();
  const ticks = page.locator(".arc tbody input[type=checkbox]");
  for (const i of await ticks.all()) if (await i.isChecked()) await i.uncheck();
  await page.getByLabel(/^Compare 19\s+Jan\s+2023/).check();
  await page.getByLabel(/^Compare 22\s+Apr\s+2026/).check();
  await page.getByRole("button", { name: "Compare in detail" }).click();
  const cells = await dlg.locator("tr", { hasText: /Total Cholesterol/i }).first().innerText();
  check("comparison shows both values with their verdicts", /6\.12[\s\S]*above the range[\s\S]*4\.74[\s\S]*In range/.test(cells), cells);
  await dlg.getByRole("button", { name: "Close" }).click();

  // What to retest.
  await page.getByRole("button", { name: "What to retest" }).click();
  const save = dlg.getByRole("button", { name: "Save calendar file" });
  let ics = (await a.download(save)).bytes.toString();
  check("the reminder doesn't name markers by default", /SUMMARY:Lab tests/.test(ics) && !/Lp\(a\)/.test(ics));
  await dlg.getByLabel(/Include marker names/).check();
  ics = (await a.download(save)).bytes.toString().replace(/\r\n /g, "");
  check("marker names are added when asked", /DESCRIPTION:.*Lp\(a\)/.test(ics));
  await dlg.getByRole("button", { name: "Close" }).click();

  // Ranges by sex.
  await a.go("Overview");
  await page.getByRole("button", { name: "Set sex and age" }).click();
  await dlg.getByLabel(/^Sex/).selectOption("female");
  await dlg.getByLabel("Birth year").fill("1980");
  await dlg.getByRole("button", { name: "Save", exact: true }).click();
  check("a range for men gives a woman no verdict", /No verdict/.test(await row("Hemoglobin")), await row("Hemoglobin"));
  await a.go("Overview");
  check("the question is gone once answered", (await page.getByRole("button", { name: "Set sex and age" }).count()) === 0);

  // Other targets and units change the view, never the data.
  await page.getByRole("button", { name: "Biohacker target" }).click();
  check("personal targets are named as such", /off target/.test(await a.h1.innerText()), await a.h1.innerText());
  await page.getByRole("button", { name: "Medical range", exact: true }).click();

  // Deleting one analysis.
  await a.go("Cabinet");
  const before = await page.locator(".arc tbody tr").count();
  await page.getByRole("button", { name: /^Delete the analysis of 19\s+Jan\s+2023/ }).click();
  await dlg.getByRole("button", { name: "Keep" }).click();
  check("a deletion can be called off", (await page.locator(".arc tbody tr").count()) === before);
  await page.getByRole("button", { name: /^Delete the analysis of 19\s+Jan\s+2023/ }).click();
  await dlg.getByRole("button", { name: "Delete" }).click();
  check("an analysis can be deleted", (await page.locator(".arc tbody tr").count()) === before - 1);

  // The doctor's report prints as a page of its own.
  await a.go("Report");
  await page.getByRole("button", { name: "Print or save as PDF" }).waitFor();
  await page.emulateMedia({ media: "print" });
  check("the report prints without menus and buttons", !(await page.locator(".side").isVisible()) && (await page.getByRole("button", { name: "Print or save as PDF" }).isHidden()) && (await page.getByText("Questions for the doctor").first().isVisible()));
  await page.emulateMedia({ media: null });

  // Start without a file; US units on the screen must not affect what is saved.
  await page.reload();
  await page.getByRole("button", { name: "Enter by hand" }).click();
  await dlg.getByLabel("Name", { exact: true }).fill("Total Cholesterol");
  await dlg.getByLabel("Reference range").fill("<5.0 mmol/L");
  await dlg.getByRole("button", { name: "Add marker" }).click();
  await dlg.getByLabel(/^Total cholesterol/i).fill("5.4");
  await dlg.getByLabel("Test date").fill("2099-01-01");
  check("a future date can't be saved", await dlg.getByRole("button", { name: "Save", exact: true }).isDisabled());
  await dlg.getByLabel("Test date").fill("2026-06-01");
  await dlg.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  await dlg.getByRole("button", { name: /^mg\/dL/ }).click();
  await dlg.getByRole("button", { name: "Close" }).click();
  check("US units convert the entered value", /209/.test(await row("Total Cholesterol")), await row("Total Cholesterol"));
  await a.go("Cabinet");
  ws = XLSX.read((await a.download(table())).bytes).Sheets.Blood;
  check("a table from scratch keeps the entered units", ws.F2?.v === 5.4 && ws.D2?.v === "<5.0 mmol/L", `${ws.F2?.v} ${ws.D2?.v}`);

  // Cells that can't be read are named, not left out in silence.
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Marker EN", "Reference", "2025-01-05", "Mar 2025"], ["ALT", "<41 U/L", 20, 30], ["Glucose", "3.9–5.6 mmol/L", { t: "n", v: 45813, z: "d-mmm" }, 5]]), "Blood");
  await a.open({ name: "x.xlsx", mimeType: "", buffer: XLSX.write(wb, { type: "buffer" }) });
  const unread = page.locator(".unr");
  await unread.waitFor();
  check("cells that can't be read are named", /Glucose, 2025-01-05/.test(await unread.innerText()) && /Mar 2025/.test(await unread.innerText()), await unread.innerText());
  await unread.getByRole("button", { name: "Got it" }).click();
  check("…until the person has seen it", (await unread.count()) === 0);

  check("nothing was sent to the server but the question whether a cabinet is open", a.api.every((x) => x.body === "" || x.body === "{}"), JSON.stringify(a.api));
  check("no errors, violations or outside requests", a.bad.length === 0, a.bad.join(" | "));

  // Without a range in the file, a reference range steps in, and says what it is.
  const b = await openPage(await browser.newContext({ locale: "en-GB", viewport: { width: 1280, height: 900 } }), site.url);
  const says = async (n) => (await b.find(n)).innerText();
  await b.open({ name: "norms.csv", mimeType: "text/csv", buffer: Buffer.from("Marker EN,Reference,2025-01-05\nHemoglobin,,120 g/L\nLDL Cholesterol,,3.6 mmol/L\nALT,<60 U/L,50 U/L\nFree T4 (FT4),,30 pmol/L\n") });
  await b.loaded();
  check("without sex and age there is no verdict by it", /Depends on sex or age/.test(await says("Hemoglobin")), await says("Hemoglobin"));
  await b.go("Overview");
  await b.page.getByRole("button", { name: "Set sex and age" }).click();
  await b.dlg.getByLabel(/^Sex/).selectOption("male");
  await b.dlg.getByLabel("Birth year").fill("1980");
  await b.dlg.getByRole("button", { name: "Save", exact: true }).click();
  check("a marker without a range is compared with the reference one", /below/.test(await says("Hemoglobin")) && /above/.test(await says("LDL Cholesterol")), await says("Hemoglobin"));
  check("the laboratory's own range stays in force", /In range/.test(await says("ALT")), await says("ALT"));
  check("one that depends on the method is only shown", /No verdict/.test(await says("Free T4 (FT4)")), await says("Free T4 (FT4)"));
  await (await b.find("Hemoglobin")).click();
  await b.page.locator(".src summary").click();
  const link = b.page.locator(".src a").first();
  check("the marker's page names the range and links its sources", /Reference range: 130\D+170 g/.test(await b.page.locator(".dt-v").innerText()) && /ncbi\.nlm\.nih\.gov/.test(await link.getAttribute("href")) && /noreferrer/.test(await link.getAttribute("rel")), await b.page.locator(".dt-v").innerText());
  await b.page.locator(".dt").screenshot({ path: process.env.SHOT ?? "/dev/null", type: "png" });
  await b.go("Report");
  check("the report marks such ranges", /130\D+170 \*/.test(await b.page.locator(".a4").innerText()) && /\* The file has no range/.test(await b.page.locator(".a4").innerText()), await b.page.locator(".a4").innerText());
  await b.go("Cabinet");
  const sheet = XLSX.read((await b.download(b.page.getByRole("button", { name: "Download the table" }))).bytes).Sheets;
  check("they never get into the exported table", !/130|3\.0 mmol/.test(JSON.stringify(sheet)) && /60 U/.test(JSON.stringify(sheet)), JSON.stringify(sheet).slice(0, 400));

  check("…without errors or outside requests", b.bad.length === 0 && b.api.every((x) => x.body === "" || x.body === "{}"), b.bad.join(" | "));
});
