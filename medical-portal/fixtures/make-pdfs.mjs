// Generates the synthetic lab-report PDFs in this folder with Chromium
// (npm run fixture:pdf). Two layouts that don't copy any real laboratory:
// different column orders, languages, units, wrapped names and page furniture.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const out = (f) => fileURLToPath(new URL(f, import.meta.url));
const css = "<style>body{font:11px sans-serif}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:3px 8px;vertical-align:top}h2{font-size:14px;margin:14px 0 4px}td:first-child{width:38%}</style>";
const table = (head, rows) => `<table><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>`;

const ukrainian = `<title>Synthetic lab report (uk)</title>${css}
<p>ЗРАЗОК — синтетичні дані · Тестова лабораторія · тел. 0 800 000 000</p>
<table><tr><td>Пацієнт: Тестовий Т. Т.</td><td>Дата народження: 12.04.1978</td></tr>
<tr><td>Замовлення № 1234567</td><td>Дата взяття матеріалу: 19.05.2026 08:15</td></tr>
<tr><td>Вік: 48 р.</td><td>Дата друку: 20.05.2026</td></tr></table>
<h2>Біохімічний аналіз крові</h2>
${table(["Показник", "Результат", "Од. виміру", "Референтні значення"], [
  ["Глюкоза", "5,4", "ммоль/л", "3,9 - 5,6"],
  ["Холестерин загальний", "5,7 ↑", "ммоль/л", "&lt; 5,0"],
  ["Аланінамінотрансфераза (АЛТ)", "29", "Од/л", "до 41"],
  ["Креатинін", "91", "мкмоль/л", "62 - 115"],
  ["Білірубін прямий", "3,1", "мкмоль/л", "&lt; 5,0"],
])}
<h2>Гормони</h2>
${table(["Показник", "Результат", "Од. виміру", "Референтні значення"], [
  ["ТТГ", "1,82", "мМО/л", "0,4 - 4,0"],
  ["АТ-ТПО", "&lt; 9,0", "МО/мл", "&lt; 34"],
])}
<h2>Загальний аналіз сечі</h2>
${table(["Показник", "Результат", "Од. виміру", "Референтні значення"], [
  ["Глюкоза", "не виявлено", "", "не виявлено"],
  ["Білок", "сліди", "", "негативний"],
])}
<p>Результати не є діагнозом. Стор. 1 з 1</p>`;

const english = `<title>Synthetic lab report (en)</title>${css}
<p>SAMPLE — synthetic data · Example Diagnostics</p>
<p>Patient: Test T. &nbsp;&nbsp; DOB: 1978-04-12 &nbsp;&nbsp; Collected: 2026-06-02 &nbsp;&nbsp; Reported: 2026-06-04</p>
<h2>Blood count</h2>
${table(["Test", "Reference", "Units", "Result"], [
  ["Hemoglobin", "13.5 - 17.5", "g/dL", "15.6"],
  ["White blood cells", "4.0 - 10.0", "10^9/L", "5.44"],
  ["Neutrophils", "40 - 70", "%", "51.2"],
  ["Neutrophils", "2.0 - 7.0", "10^9/L", "2.79"],
  ["Mean corpuscular hemoglobin", "27 - 32", "pg", "30.2"],
])}
<h2>Biochemistry</h2>
${table(["Test", "Reference", "Units", "Result"], [
  ["LDL-cholesterol", "&lt; 116", "mg/dL", "89"],
  ["Ferritin", "30 - 400", "ng/mL", "148"],
  ["Vitamin D, 25-OH", "&gt; 30", "ng/mL", "46"],
])}
<p>Page 1 of 1</p>`;

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, html] of [["lab_report_uk.pdf", ukrainian], ["lab_report_en.pdf", english], ["hostile_report.pdf", `<title>Synthetic hostile report</title>${css}<h2>Кров</h2>${table(["a", "b", "c", "d"], [["&lt;img src=x onerror=window.__xss=1&gt;ALT", "48", "U/L", "0 - 41"], ["=HYPERLINK(1)", "4", "U/L", "0 - 41"]])}`]]) {
  await page.setContent(html);
  await page.pdf({ path: out(name), format: "A4" });
  console.log("wrote", name);
}
// A "scan": a page that is only a picture.
await page.setContent(`<title>Synthetic scan</title><canvas id=c width=600 height=300></canvas><script>const x=c.getContext("2d");x.font="20px sans-serif";x.fillText("Glucose 5.4 mmol/L",20,60)</script>`);
await page.pdf({ path: out("lab_report_scan.pdf"), format: "A4" });
await browser.close();
