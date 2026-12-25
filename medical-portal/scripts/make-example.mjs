#!/usr/bin/env node
// Writes src/data/example.json, the invented person behind "Try it with an
// example". Values that laboratories calculate from others (non-HDL, HOMA-IR,
// cell counts, red-cell indices) are calculated here too, so the example never
// contradicts itself. Synthetic data only.
import { readFileSync, writeFileSync } from "node:fs";

const DATES = ["2023-01-19", "2023-08-14", "2024-03-11", "2024-10-15", "2025-05-19", "2025-12-14", "2026-11-22"];
const src = readFileSync(new URL("../fixtures/make-sample.mjs", import.meta.url), "utf8");
if (!/synthetic/i.test(src)) throw new Error("the sample must be synthetic");

const s = {
  hdl: [0.94, 0.98, 1.06, 1.12, 1.18, 1.2, 1.23],
  tg: [2.05, 1.88, 1.52, 1.4, 1.31, 1.24, 1.19],
  ldl: [3.62, 3.44, 3.31, 3.52, 3.68, 3.9, 4.26],
  hcy: [14.6, 13.9, 13.1, 12.8, 12.2, 12.0, 11.8],
  glu: [5.92, 5.71, 5.34, 5.1, 4.9, 4.75, 4.62],
  a1c: [5.9, 5.7, 5.5, 5.4, 5.3, 5.2, 5.2],
  ins: [14.2, 12.6, 10.4, 9.1, 8.3, 7.6, 7.1],
  wbc: [6.9, 6.4, 7.1, 6.6, 6.2, 6.5, 6.35],
  neu: [57.4, 55.8, 58.2, 56.1, 54.0, 55.3, 54.6], lym: [30.2, 32.0, 29.4, 31.6, 33.1, 32.4, 33.0], mon: [8.1, 7.9, 8.3, 7.8, 8.0, 7.6, 7.7], eos: [3.7, 3.7, 3.5, 3.9, 4.2, 4.1, 4.1],
  rbc: [4.92, 4.95, 4.9, 4.97, 5.01, 4.98, 5.02], hb: [146, 148, 147, 150, 151, 150, 153], hct: [43.4, 43.9, 43.5, 44.2, 44.6, 44.3, 44.9],
};
const each = (f) => DATES.map((_, i) => f(i));
const d = (n, x) => x.toFixed(n);
const vals = (n, a) => a.map((x) => d(n, x));
const count = (a) => each((i) => d(2, (s.wbc[i] * a[i]) / 100));
const bas = each((i) => 100 - s.neu[i] - s.lym[i] - s.mon[i] - s.eos[i]);
const total = each((i) => s.hdl[i] + s.ldl[i] + s.tg[i] / 2.2);

// name, Ukrainian name, category, medical range, personal target, values (oldest first; fewer = only the latest dates)
const B = [
  ["Total Cholesterol", "Загальний холестерин", "Lipids & CV", "≤5.2 mmol/L", "", vals(2, total)],
  ["LDL Cholesterol", "ЛПНЩ (Холестерин ЛПНЩ)", "Lipids & CV", "≤3 mmol/L", "≤1.8 mmol/L", vals(2, s.ldl)],
  ["HDL Cholesterol", "ЛПВЩ (Холестерин ЛПВЩ)", "Lipids & CV", "≥1 mmol/L (men); ≥1.2 mmol/L (women)", "≥1.3 mmol/L", vals(2, s.hdl)],
  ["Triglycerides", "Тригліцериди", "Lipids & CV", "≤1.7 mmol/L", "≤0.9 mmol/L", vals(2, s.tg)],
  ["Homocysteine", "Гомоцистеїн", "Lipids & CV", "≤10 µmol/L", "≤8 µmol/L", vals(1, s.hcy)],
  ["Glucose (Fasting)", "Глюкоза (натщесерце)", "Glucose-Insulin", "3.9–5.6 mmol/L", "4.4–4.9 mmol/L", vals(2, s.glu)],
  ["HbA1c", "Глікований гемоглобін (HbA1c)", "Glucose-Insulin", "≤5.7 %", "≤5.4 %", vals(1, s.a1c)],
  ["Insulin (Fasting)", "Інсулін (натщесерце)", "Glucose-Insulin", "2.6–24.9 µU/mL", "2.6–6 µU/mL", vals(1, s.ins)],
  ["HOMA-IR", "Індекс інсулінорезистентності HOMA", "Glucose-Insulin", "≤2", "0.5–1", each((i) => d(2, (s.glu[i] * s.ins[i]) / 22.5))],
  ["Uric Acid", "Сечова кислота", "Glucose-Insulin", "210–420 µmol/L (men); 150–350 µmol/L (women)", "", ["436", "418", "402", "381", "370", "362", "352"]],
  ["TSH", "Тиреотропний гормон (ТТГ)", "Thyroid", "0.4–4 mIU/L", "0.5–2 mIU/L", ["1.42", "1.36", "1.51", "1.28", "1.19", "1.15", "1.08"]],
  ["Anti-TPO", "Антитіла до ТПО (АТ-ТПО)", "Thyroid", "≤34 IU/mL", "", ["<9.0", "<9.0", "<9.0", "<9.0"]],
  ["Free T4 (FT4)", "Вільний тироксин (FT4)", "Thyroid", "12–22 pmol/L", "", ["14.6", "14.1", "14.4", "14.9"]],
  ["Free T3 (FT3)", "Вільний трийодтиронін (FT3)", "Thyroid", "3.1–6.8 pmol/L", "", ["2.94", "3.02", "3.18", "3.41", "3.60", "3.67", "3.83"]],
  ["Testosterone Total", "Тестостерон загальний", "Hormones", "8.6–29 nmol/L (men); 0.3–1.7 nmol/L (women)", "", ["8.1", "9.4", "11.8", "13.9", "15.2", "16.4", "17.3"]],
  ["SHBG", "ГЗСГ (SHBG)", "Hormones", "18.3–54.1 nmol/L (men); 26–110 nmol/L (women)", "", ["31.8", "33.0", "34.6", "35.7"]],
  ["Cortisol (Morning)", "Кортизол (ранковий)", "Hormones", "166–507 nmol/L", "", ["472", "431", "366", "328"]],
  ["ALT", "АЛТ (Аланінамінотрансфераза)", "Liver & Pancreas", "≤41 U/L (men); ≤33 U/L (women)", "≤25 U/L", ["62", "58", "49", "46", "52", "57", "55"]],
  ["AST", "АСТ (Аспартатамінотрансфераза)", "Liver & Pancreas", "≤40 U/L (men); ≤32 U/L (women)", "≤25 U/L", ["44", "39", "35", "34", "33", "34", "33"]],
  ["GGT", "Гамма-глутамілтранспептидаза (ГГТП)", "Liver & Pancreas", "≤60 U/L (men); ≤40 U/L (women)", "", ["71", "58", "44", "39", "36", "35", "34"]],
  ["Total Bilirubin", "Білірубін загальний", "Liver & Pancreas", "≤21 µmol/L", "", ["12.8", "13.1", "14.2", "13.6", "13.0", "13.9", "13.5"]],
  ["Albumin", "Альбумін", "Liver & Pancreas", "35–52 g/L", "", ["45", "46", "46", "47", "47", "48", "48"]],
  ["Creatinine", "Креатинін", "Kidney", "62–106 µmol/L (men); 44–80 µmol/L (women)", "", ["84", "86", "85", "88", "87", "86", "87"]],
  ["Urea", "Сечовина", "Kidney", "3–9.2 mmol/L", "", ["5.4", "5.8", "5.1", "5.6", "5.9", "5.3", "5.6"]],
  ["GFR (CKD-EPI)", "ШКФ за CKD-EPI", "Kidney", "≥90 mL/min/1.73 m²", "", ["104", "101", "102", "98", "99", "100", "98"]],
  ["Ferritin", "Феритин", "Iron", "30–400 ng/mL (men); 15–150 ng/mL (women)", "100–200 ng/mL", ["88", "61", "34", "16"]],
  ["Iron (Serum)", "Залізо (сироватка)", "Iron", "10.6–28.3 µmol/L", "", ["17.9", "16.2", "13.8", "11.4"]],
  ["Transferrin", "Трансферин", "Iron", "2–3.6 g/L", "", ["2.51", "2.68", "2.94", "3.32"]],
  ["Vitamin D 25-OH", "25-гідроксивітамін Д", "Vitamins", "≥75 nmol/L", "100–150 nmol/L", ["41", "66", "58", "46"]],
  ["Vitamin B12", "Вітамін В12", "Vitamins", "200–900 pg/mL", "", ["412", "508", "466", "491"]],
  ["Folate (Folic Acid)", "Фолієва кислота", "Vitamins", "3–17 ng/mL", "", ["6.8", "8.1", "8.8", "9.5"]],
  ["Magnesium (Serum)", "Магній (сироватка)", "Vitamins", "0.66–1.07 mmol/L", "", ["0.81", "0.84", "0.88", "0.87"]],
  ["Zinc (Serum)", "Цинк (сироватка)", "Vitamins", "10.7–17.5 µmol/L", "", ["11.9", "13.0", "13.7", "14.1"]],
  ["WBC", "Лейкоцити", "CBC", "4–10 ×10⁹/L", "", vals(2, s.wbc)],
  ["RBC", "Еритроцити", "CBC", "4.3–5.7 ×10¹²/L (men); 3.8–5.1 ×10¹²/L (women)", "", vals(2, s.rbc)],
  ["Hemoglobin", "Гемоглобін", "CBC", "135–175 g/L (men); 120–155 g/L (women)", "", vals(0, s.hb)],
  ["Hematocrit", "Гематокрит", "CBC", "39–50 % (men); 35–45 % (women)", "", vals(1, s.hct)],
  ["Platelets", "Тромбоцити", "CBC", "150–400 ×10⁹/L", "", ["238", "244", "251", "246", "259", "263", "258"]],
  ["MCV", "Середній об’єм еритроцитів", "CBC", "80–100 fL", "", each((i) => d(1, (s.hct[i] / s.rbc[i]) * 10))],
  ["MCH", "Середній вміст гемоглобіну в еритроциті", "CBC", "27–32 pg", "", each((i) => d(1, s.hb[i] / s.rbc[i]))],
  ["MCHC", "Середня концентрація гемоглобіну", "CBC", "320–360 g/L", "", each((i) => d(0, (s.hb[i] / s.hct[i]) * 100))],
  ["Neutrophils %", "Нейтрофіли (%)", "CBC", "40–70 %", "", vals(1, s.neu)],
  ["Neutrophils #", "Нейтрофіли (абс.)", "CBC", "2–7 ×10⁹/L", "", count(s.neu)],
  ["Lymphocytes %", "Лімфоцити (%)", "CBC", "20–40 %", "", vals(1, s.lym)],
  ["Lymphocytes #", "Лімфоцити (абс.)", "CBC", "1–3 ×10⁹/L", "", count(s.lym)],
  ["Monocytes %", "Моноцити (%)", "CBC", "2–10 %", "", vals(1, s.mon)],
  ["Eosinophils %", "Еозинофіли (%)", "CBC", "1–6 %", "", vals(1, s.eos)],
  ["Basophils %", "Базофіли (%)", "CBC", "0–1 %", "", vals(1, bas)],
  ["ESR", "ШОЕ (Швидкість осідання еритроцитів)", "CBC", "≤15 mm/h", "", ["17", "13", "11", "10", "9", "9", "8"]],
  ["hs-CRP", "Високочутливий С-реактивний білок (hs-CRP)", "Inflammation & Immunology", "≤3 mg/L", "≤0.5 mg/L", ["3.60", "2.90", "2.40", "2.10", "1.90", "1.60", "1.45"]],
  ["IgE (total)", "Імуноглобулін Е (IgE загальний)", "Inflammation & Immunology", "≤100 IU/mL", "", ["81", "74"]],
  ["H. pylori IgG", "Антитіла до Helicobacter pylori IgG", "Antibodies", "Not detected", "", ["not detected"]],
  ["Rubella IgG", "Краснуха IgG", "Antibodies", "≥10 IU/mL (immune)", "", ["56.2"]],
  ["Blood Group ABO", "Група крові (AB0)", "Blood Group", "Constant per individual", "", ["A (II)"]],
  ["Rh Factor", "Резус-фактор (Rh)", "Blood Group", "Constant per individual", "", ["Rh+"]],
];
const U = [
  ["Urine Color", "Колір сечі", "Routine", "Light yellow to yellow", "", ["yellow", "light yellow"]],
  ["Urine Transparency", "Прозорість сечі", "Routine", "Clear", "", ["clear", "clear"]],
  ["Urine Specific Gravity", "Питома вага сечі", "Routine", "1.005–1.025", "", ["1.019", "1.017"]],
  ["Urine pH", "pH сечі", "Routine", "5.5–7", "", ["6.0", "6.0"]],
  ["Urine Protein (qual.)", "Білок у сечі", "Routine", "Not detected", "", ["not detected", "not detected"]],
  ["Urine Glucose", "Глюкоза в сечі", "Routine", "Not detected", "", ["not detected", "not detected"]],
];
for (const i of DATES.keys()) if (bas[i] < 0 || bas[i] > 1) throw new Error(`basophils ${bas[i]}`);
const events = [["2024-04-02", "Started vitamin D", "Початок прийому вітаміну D"], ["2025-02-10", "Changed diet", "Зміна харчування"]];
writeFileSync(new URL("../src/data/example.json", import.meta.url), JSON.stringify({ dates: DATES, sheets: { Blood: B, Urine: U }, events }) + "\n");
