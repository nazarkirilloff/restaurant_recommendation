#!/usr/bin/env node
// What must never happen: a result lost or given to someone else, and
// something found or out of range that looks fine.
import { openPage, suite } from "./lib.mjs";

const PW = "four quiet green turtles";
const csv = (name, text) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });

await suite("safety", async ({ check, site, browser }) => {
  const device = async () => {
    const context = await browser.newContext({ locale: "en-GB", viewport: { width: 1280, height: 900 } });
    return { context, ...(await openPage(context, site.url, { expect: /status of 4(01|09|29)/ })) };
  };
  const until = async (f, ms = 8_000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await f()) return true; return false; };
  const look = (d) => d.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const days = (d) => d.page.locator(".arc tbody tr").count();
  const heading = (d, name) => d.page.getByRole("heading", { name }).first().waitFor().then(() => true, () => false);

  const verdicts = async () => {
    const a = await device();
    await a.open(csv("a.csv", `Marker EN,Reference,Biohacker Range,2024-01-05,2025-01-05
HBsAg,<1.0 S/CO (negative),,0.2,3.4
Anti-HCV,<0.9 S/CO (negative),,negative,positive
Creatinine,62–106 µmol/L,,80,0.9 mg/dL
LDL Cholesterol,<3.0 mmol/L,<70 mg/dL,2.4,2.5
Hemoglobin,130–170 g/L (men); 120–150 g/L (women),,140,125
`));
    await a.loaded();
    const h = await a.h1.innerText();
    check("a found virus is in the title, not “all in range”", /Two answers not as expected/.test(h), h);
    const text = await a.page.locator(".cards").innerText();
    check("…and first on the screen", /HBsAg[\s\S]*Found/.test(text) && /Anti-HCV[\s\S]*Found/.test(text), text);
    const row = async (name) => (await a.find(name)).innerText();
    check("a result in another unit is converted", /79\.\d+[\s\S]*In range|In range[\s\S]*79\.\d+/.test(await row("Creatinine")), await row("Creatinine"));
    check("no verdict while it depends on the sex", /Depends on sex or age/.test(await row("Hemoglobin")), await row("Hemoglobin"));
    await a.go("Overview");
    await a.page.getByRole("button", { name: "Biohacker target" }).click();
    check("a target in another unit is converted too", /above the target/.test(await row("LDL Cholesterol")), await row("LDL Cholesterol"));
    await a.go("Report");
    const rep = await a.page.locator(".a4").innerText();
    check("the report names what was found", /Not as expected or found:.*HBsAg 3\.4.*Anti-HCV/.test(rep), rep.slice(0, 600));
    check("the report says that the sex isn't given", /Sex or age isn’t given/.test(rep));

    // The unreadable file is told about once.
    await a.open(csv("b.csv", "nothing,here\n1,2\n"));
    check("an unreadable file is explained", await a.page.getByText("needs a column with marker names").waitFor().then(() => true, () => false));
    await a.go("Overview");
    check("…and the results are still there", /Two answers|off target/.test(await a.h1.innerText()), await a.h1.innerText());
    check("verdicts: no errors or outside requests", a.bad.length === 0, a.bad.join(" | "));
  };

  const people = async () => {
    const pc = await device();
    await pc.open("sample_lab_results.xlsx");
    await pc.loaded();
    const key = await pc.create("ivan", PW);
    await pc.loaded();
    await pc.go("Cabinet");
    await pc.saved();
    const n = await days(pc);

    // Signing in with results on the screen offers to keep them.
    const lap = await device();
    await lap.open(csv("new.csv", "Marker EN,Reference,2026-07-01\nTotal Cholesterol,<5.2 mmol/L,4.9\n"));
    await lap.loaded();
    await lap.go("Cabinet");
    await lap.page.getByRole("button", { name: "Sign in to my cabinet" }).click();
    check("someone with results on the screen can sign in", await heading(lap, "Sign in to your cabinet"));
    await lap.signIn("ivan", PW);
    await lap.dlg.waitFor();
    const offer = await lap.dlg.innerText();
    await lap.dlg.locator(".bt.b3").first().click();
    await lap.go("Cabinet");
    check("…and those results can be added", await until(async () => (await days(lap)) === n + 1), offer);
    await lap.saved();
    await look(pc);
    await until(async () => (await days(pc)) === n + 1);

    // An open editor and a change from another device.
    await pc.page.getByRole("button", { name: "Enter by hand" }).click();
    await pc.dlg.getByLabel("Test date").fill("2026-08-01");
    await pc.dlg.getByLabel(/^Total cholesterol/i).fill("5.5");
    await lap.page.getByRole("button", { name: "Enter by hand" }).click();
    await lap.dlg.getByLabel("Test date").fill("2026-08-02");
    await lap.dlg.getByLabel(/^Total cholesterol/i).fill("5.6");
    await lap.dlg.getByRole("button", { name: "Save", exact: true }).click();
    await lap.go("Cabinet");
    await lap.saved();
    await look(pc);
    await pc.page.waitForTimeout(400);
    await pc.dlg.getByRole("button", { name: "Save", exact: true }).click();
    await pc.go("Cabinet");
    await pc.saved();
    check("a change made elsewhere while typing isn't overwritten", await until(async () => (await days(pc)) === n + 3), await days(pc));

    // A new recovery key: the old one works until the new one is confirmed.
    const askKey = async () => {
      await pc.page.getByRole("button", { name: "My data" }).click();
      await pc.page.getByRole("button", { name: "New key" }).click();
      await pc.dlg.locator("input[type=password]").fill(PW);
      await pc.dlg.locator("button[type=submit]").click();
      await pc.page.locator(".key").waitFor();
      return (await pc.page.locator(".key span").allInnerTexts()).join("-");
    };
    const opens = async (k) => {
      const d = await device();
      await d.go("Cabinet");
      await d.page.getByRole("button", { name: /Forgot the password/ }).click();
      await d.page.getByLabel("Login", { exact: true }).fill("ivan");
      await d.page.getByLabel("Recovery key").fill(k);
      await d.page.getByLabel("New password").fill(PW);
      await d.page.getByRole("button", { name: "Change the password and sign in" }).click();
      const ok = await Promise.race([d.loaded().then(() => true), d.page.getByRole("alert").getByText(/key/i).first().waitFor().then(() => false)]).catch(() => false);
      await d.context.close();
      return ok;
    };
    const next = await askKey();
    check("a new key is another key", next !== key && /^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/.test(next), next);
    await pc.page.getByLabel(/^The key is saved/).check();
    await pc.page.getByRole("button", { name: "Use the new key" }).click();
    await pc.page.locator(".key").waitFor({ state: "detached" });
    check("the old key stops working once the new one is in use", !(await opens(key)));
    check("the new key opens the cabinet", await opens(next));
    check("cabinet: no errors or outside requests", pc.bad.length + lap.bad.length === 0, [...pc.bad, ...lap.bad].join(" | "));
  };

  const tabs = async () => {
    // Two people in two tabs of one browser: the second sign-in takes over, nothing is mixed.
    const context = await browser.newContext({ locale: "en-GB", viewport: { width: 1280, height: 900 } });
    const open = () => openPage(context, site.url, { expect: /status of 4(01|09|29)/ });
    const [x, y] = [await open(), await open()];
    await x.open(csv("x.csv", "Marker EN,Reference,2026-01-01\nTotal Cholesterol,<5.2 mmol/L,4.1\n"));
    await x.loaded();
    await x.create("anna", PW);
    await x.go("Cabinet");
    await x.saved();
    await y.open(csv("y.csv", "Marker EN,Reference,2026-02-02\nTotal Cholesterol,<5.2 mmol/L,5.9\n"));
    await y.loaded();
    await y.create("bohdan", PW);
    await y.go("Cabinet");
    await y.saved();
    await look(x);
    check("the first tab is asked to sign in again", await x.page.getByText("Please sign in again").first().waitFor().then(() => true, () => false));
    const list = await y.page.locator(".arc tbody").innerText();
    check("the second person sees only their own results", /2\s+Feb\s+2026/.test(list) && !/1\s+Jan\s+2026/.test(list), list);
  };

  await Promise.all([verdicts(), people(), tabs()]);
});
