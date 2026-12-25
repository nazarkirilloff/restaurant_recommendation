#!/usr/bin/env node
// Every screen at every width, in both languages: no sideways scrolling, no cut
// text. Then the keyboard's place on the page, and the report on one sheet.
import { FIX, openPage, suite } from "./lib.mjs";

const WIDTHS = [320, 390, 480, 699, 700, 820, 1024, 1099, 1100, 1280, 1343, 1344, 1920];
const SAY = {
  "en-GB": { example: "Try it with an example", create: "Create a cabinet", signIn: /^Sign in/ },
  "uk-UA": { example: /приклад/, create: "Створити кабінет", signIn: /^Увійти/ },
};

await suite("layout", async ({ check, site, browser }) => {
  const sizes = async (locale) => {
    const say = SAY[locale];
    const { page: p, bad } = await openPage(await browser.newContext({ locale }), site.url);
    const wrong = [];
    const look = async (screen) => {
      for (const width of WIDTHS) {
        await p.setViewportSize({ width, height: 900 });
        await p.waitForTimeout(40);
        const out = await p.evaluate(() => {
          const W = document.documentElement.clientWidth;
          const found = [];
          if (document.documentElement.scrollWidth > W) found.push(`page +${document.documentElement.scrollWidth - W}`);
          for (const e of document.querySelectorAll("main *,dialog *")) {
            if (e.closest(".vh,.pick,svg,.em,.a4,.scroll")) continue;
            const r = e.getBoundingClientRect();
            if (r.width < 2) continue;
            const s = getComputedStyle(e);
            if (r.right > W + 1) found.push(`outside ${e.className || e.tagName}`);
            else if (!e.children.length && e.scrollWidth > e.clientWidth + 1 && s.display !== "inline" && s.overflowX !== "visible" && !/INPUT|SELECT|OPTION/.test(e.tagName)) found.push(`cut ${e.className || e.tagName}`);
          }
          // The page's margins can hide a table that is wider than its place, until a font is a little wider.
          for (const e of document.querySelectorAll("main table,dialog table")) {
            const box = e.parentElement;
            const pad = getComputedStyle(box);
            const room = box.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
            if (room > 0 && !e.closest(".a4,.scroll") && e.getBoundingClientRect().width > room + 1) found.push(`table wider than its place by ${Math.ceil(e.getBoundingClientRect().width - room)}`);
          }
          const a4 = document.querySelector(".a4");
          if (a4 && W >= 700 && a4.scrollWidth > a4.clientWidth + 1) found.push("report cut");
          return [...new Set(found)].slice(0, 4).join(", ");
        });
        if (out) wrong.push(`${screen} ${width}: ${out}`);
      }
      await p.setViewportSize({ width: 1440, height: 900 });
      await p.waitForTimeout(60);
    };
    const nav = async (i) => { await p.locator(".side nav button").nth(i).click(); await p.locator("#main h1").waitFor(); await p.waitForTimeout(60); };
    const btn = (name) => p.getByRole("button", { name }).first();
    await p.setViewportSize({ width: 1440, height: 900 });
    await look("start");
    await btn(say.signIn).click();
    await p.locator("form").waitFor();
    await look("sign in");
    await nav(0);
    await btn(say.example).click();
    await p.locator(".cards").waitFor();
    await look("overview");
    await nav(1);
    await look("markers");
    await p.locator(".op li button").first().click();
    await p.locator(".dt").waitFor();
    await look("marker");
    await nav(3);
    await look("trends");
    await nav(4);
    await look("report");
    await p.locator(".side-s").click();
    await look("settings");
    await p.keyboard.press("Escape");
    await p.reload();
    await p.setInputFiles("input[type=file]", FIX("realistic_lab_results.xlsx"));
    await p.locator(".tiles").waitFor();
    await look("overview, all in range");
    await p.reload();
    await p.setInputFiles("input[type=file]", { name: "n.csv", mimeType: "text/csv", buffer: Buffer.from("Marker EN,Marker UA,2025-01-05\nFerritin,Феритин,250 ng/mL\n") });
    await p.locator(".op, .tiles").first().waitFor();
    await nav(1);
    await p.locator(".op li button").first().click();
    await p.locator(".dt .src summary").click();
    await look("marker with a reference range");
    await nav(5);
    await look("cabinet of a guest");
    await btn(say.create).click();
    await p.locator("form input").nth(1).waitFor();
    await look("create");
    await p.locator("form input").nth(0).fill(`layout-${locale}`);
    await p.locator("form input").nth(1).fill("ворона краде сім яблук");
    for (const i of [1, 2]) await p.locator("form input[type=checkbox]").nth(i).check();
    await p.locator("form button[type=submit]").click();
    await p.locator(".key").waitFor();
    await look("key");
    await p.locator("input[type=checkbox]").first().check();
    await p.locator(".acc .bt.b3").last().click();
    await p.locator(".key").waitFor({ state: "detached" });
    await nav(5);
    await p.locator(".arc").waitFor();
    await look("cabinet");
    await p.locator(".tabs button").nth(1).click();
    await p.locator(".mine").waitFor();
    await look("my data");
    check(`${locale}: nothing is cut or scrolls sideways at ${WIDTHS.length} widths`, !wrong.length, wrong.join(" | ").slice(0, 900));
    check(`${locale}: no errors`, !bad.length, bad.join(" | "));
  };

  const keyboard = async () => {
    const a = await openPage(await browser.newContext({ locale: "en-GB", viewport: { width: 1280, height: 900 } }), site.url);
    const { page } = a;
    const focus = () => page.evaluate(() => document.activeElement?.tagName + ":" + (document.activeElement?.textContent ?? "").slice(0, 30));
    await a.open("sample_lab_results.xlsx");
    await a.loaded();
    for (const s of ["Markers", "Trends", "Cabinet"]) {
      await a.go(s);
      await page.waitForTimeout(250);
      check(`${s}: the heading has the focus, also when opened for the first time`, (await focus()).startsWith("H1:"), await focus());
    }
    await page.getByRole("button", { name: /^Delete the analysis/ }).last().click();
    await a.dlg.getByRole("button", { name: "Delete" }).click();
    await page.waitForTimeout(150);
    check("after deleting, the focus isn't lost", !(await focus()).startsWith("BODY"), await focus());
  };

  const paper = async () => {
    for (const locale of ["uk-UA", "en-GB"]) {
      const { page } = await openPage(await browser.newContext({ locale, viewport: { width: 1280, height: 900 } }), site.url);
      await page.getByRole("button", { name: SAY[locale].example }).click();
      await page.locator(".cards").waitFor();
      await page.locator(".side nav button").nth(4).click();
      await page.locator(".a4").waitFor();
      const pages = ((await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length;
      check(`${locale}: the report of the example fits one sheet`, pages === 1, pages);
    }
  };
  await Promise.all([sizes("uk-UA"), sizes("en-GB"), keyboard(), paper()]);
});
