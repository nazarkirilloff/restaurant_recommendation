#!/usr/bin/env node
// The cabinet as people use it: one history on two devices, a lost password,
// lost connections, signing out and erasing.
import { openPage, suite } from "./lib.mjs";

const PW = "four quiet green turtles";
const PW2 = "seven loud orange pianos";
const DENIED = /status of 4(01|09|29)/;

await suite("cabinet", async ({ check, site, browser }) => {
  const device = async (size = { width: 1280, height: 900 }) => {
    const context = await browser.newContext({ locale: "en-GB", viewport: size });
    return { context, ...(await openPage(context, site.url, { expect: /status of 4(01|09|29)|ERR_INTERNET_DISCONNECTED/ })) };
  };
  const days = (d) => d.page.locator(".arc tbody tr").count();
  const cabinet = async (d) => { await d.go("Cabinet"); await d.page.locator(".arc").waitFor(); return days(d); };
  const look = (d) => d.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const until = async (f, ms = 8_000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await f()) return true; return false; };
  const enterDay = async (d, day, text) => {
    await d.page.getByRole("button", { name: "Add results" }).click();
    await d.dlg.getByRole("button", { name: "Enter by hand" }).click();
    await d.dlg.getByLabel("Test date").fill(day);
    await d.dlg.getByLabel(/^Total cholesterol/i).fill(text);
    await d.dlg.getByRole("button", { name: "Save", exact: true }).click();
  };

  // A computer creates the cabinet from the file on its screen.
  const pc = await device();
  await pc.open("sample_lab_results.xlsx");
  await pc.loaded();
  const n = await cabinet(pc);
  await pc.page.getByRole("button", { name: "Create a cabinet" }).click();
  await pc.page.getByLabel("Choose a login").fill("olena");
  await pc.page.getByLabel("Choose a password").fill("password1234");
  const make = () => pc.page.getByRole("button", { name: "Create the cabinet" }).click();
  await make();
  check("without the consent nothing happens", await pc.page.getByLabel(/^I agree that/).evaluate((x) => x === document.activeElement && !x.validity.valid));
  await pc.page.getByLabel(/^I agree that/).check();
  await make();
  check("nor without the age", await pc.page.getByLabel(/^I am at least 18/).evaluate((x) => x === document.activeElement && !x.validity.valid));
  await pc.page.getByLabel(/^I am at least 18/).check();
  await pc.page.getByRole("button", { name: "Create the cabinet" }).click();
  check("an easy password is refused before anything is sent", (await pc.page.getByText("easy to guess").isVisible()) && !pc.api.some((x) => x.path.endsWith("/create")));
  const key = await pc.create("Olena", PW);
  await pc.loaded();
  check("the recovery key has 32 characters", /^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/.test(key), key);
  check("the new cabinet starts with the results on the screen", (await cabinet(pc)) === n && n === 9, n);
  await pc.saved();

  // A phone opens the same history.
  const phone = await device({ width: 390, height: 844 });
  await phone.go("Cabinet");
  await phone.signIn("olena", "not the password at all");
  check("a wrong password is refused in words", await phone.page.getByText("The login or password doesn’t match").waitFor().then(() => true));
  await phone.signIn(" OLENA ", PW, true);
  await phone.loaded();
  check("the phone sees the whole history", (await cabinet(phone)) === n);

  // Changes travel both ways, also when both change at once.
  await enterDay(phone, "2026-06-01", "5,1");
  await phone.go("Cabinet");
  await phone.saved();
  await look(pc);
  check("a result entered on the phone appears on the computer", await until(async () => (await days(pc)) === n + 1));
  await phone.context.setOffline(true);
  await enterDay(phone, "2026-06-02", "5,2");
  await phone.go("Cabinet");
  check("without a connection the phone says that it waits", await phone.page.getByText("Waiting for a connection").waitFor().then(() => true));
  await enterDay(pc, "2026-06-03", "5,3");
  await pc.go("Cabinet");
  await pc.saved();
  await phone.context.setOffline(false);
  check("changes made apart are joined on the phone", await until(async () => (await days(phone)) === n + 3), await days(phone));
  await phone.saved();
  await look(pc);
  check("…and on the computer", await until(async () => (await days(pc)) === n + 3), await days(pc));

  // Staying signed in, and not.
  await phone.page.reload();
  await phone.loaded();
  check("a device that stays signed in opens by itself", (await cabinet(phone)) === n + 3);
  await phone.context.setOffline(true);
  await phone.page.evaluate(() => navigator.serviceWorker.ready).catch(() => {});
  await phone.page.reload().catch(() => {});
  check("…also without a connection", await phone.loaded().then(() => true, () => false));
  await phone.context.setOffline(false);
  const second = await openPage(pc.context, site.url, { expect: DENIED });
  await second.go("Cabinet");
  check("a second tab of a device that doesn't stay signed in asks for the password", await second.page.getByRole("heading", { name: "Sign in to your cabinet" }).waitFor().then(() => true));
  await second.page.close();

  // Family: another profile has its own results.
  await pc.page.getByRole("button", { name: "My data" }).click();
  await pc.page.getByRole("button", { name: "Add a profile" }).click();
  await pc.dlg.getByLabel("Name").fill("Mum");
  await pc.dlg.getByRole("button", { name: "Save" }).click();
  check("a new profile starts empty", await pc.page.getByRole("heading", { name: "No analyses yet" }).waitFor().then(() => true));
  await pc.open("realistic_lab_results.xlsx");
  await pc.loaded();
  const mum = await cabinet(pc);
  check("…and gets results of its own", mum === 5, mum);
  await pc.page.getByRole("button", { name: "My data" }).click();
  check("both people are listed", /Me[\s\S]*12 analyses[\s\S]*Mum[\s\S]*5 analyses/.test(await pc.page.locator(".mine .bx").first().innerText()), await pc.page.locator(".mine .bx").first().innerText());

  // A lost password: the key sets a new one and signs the others out.
  const tablet = await device({ width: 820, height: 1180 });
  await tablet.go("Cabinet");
  await tablet.page.getByRole("button", { name: /Forgot the password/ }).click();
  await tablet.page.getByLabel("Login", { exact: true }).fill("olena");
  await tablet.page.getByLabel("Recovery key").fill(key.toLowerCase().replaceAll("-", " "));
  await tablet.page.getByLabel("New password").fill(PW2);
  await tablet.page.getByRole("button", { name: "Change the password and sign in" }).click();
  await tablet.loaded();
  check("the recovery key opens the history and sets a new password", (await cabinet(tablet)) === n + 3);
  await look(phone);
  check("the other devices have to sign in again", await phone.page.getByText("Please sign in again").first().waitFor().then(() => true));
  check("…and keep nothing", (await phone.page.evaluate(() => new Promise((res) => { const r = indexedDB.open("analiznyk-cabinet", 1); r.onsuccess = () => { const g = r.result.transaction("copy").objectStore("copy").getAllKeys(); g.onsuccess = () => res(g.result.length); }; r.onerror = () => res(-1); }))) === 0);
  await phone.signIn("olena", PW);
  check("the old password no longer works", await phone.page.getByText("The login or password doesn’t match").waitFor().then(() => true));
  await phone.signIn("olena", PW2);
  await phone.loaded();

  // Results opened before signing in go to the person they are of.
  await look(pc);
  await pc.page.getByText("Please sign in again").first().waitFor();
  await pc.page.reload();
  await pc.open("sample_lab_results.xlsx");
  await pc.loaded();
  await pc.go("Cabinet");
  await pc.page.getByRole("button", { name: "Sign in to my cabinet" }).click();
  await pc.signIn("olena", PW2);
  await pc.dlg.getByLabel("Profile").selectOption({ label: "Mum" });
  await pc.dlg.getByRole("button", { name: "Add", exact: true }).click();
  await pc.dlg.waitFor({ state: "detached" });
  await pc.saved().catch(() => {});
  await pc.go("Cabinet");
  await pc.page.getByRole("button", { name: "My data" }).click();
  const both = () => pc.page.locator(".mine .bx").first().innerText();
  check("results opened before signing in go to the chosen profile", await until(async () => /Me[\s\S]*12 analyses/.test(await both()) && !/Mum[\s\S]*\b5 analyses/.test(await both())), await both());

  // A dialog about one person must not become a dialog about another.
  await look(phone);
  await phone.go("Cabinet");
  await phone.page.getByLabel("Profile").selectOption({ label: "Mum" });
  await phone.page.getByRole("button", { name: "Settings" }).click();
  await phone.dlg.getByRole("button", { name: "Change" }).click();
  await phone.dlg.getByLabel("Birth year").fill("1950");
  await pc.page.getByRole("button", { name: "Delete profile: Mum" }).click();
  await pc.dlg.getByRole("button", { name: "Delete", exact: true }).click();
  await pc.saved().catch(() => {});
  await look(phone);
  check("a dialog about a deleted person closes", await phone.dlg.waitFor({ state: "detached" }).then(() => true, () => false));
  check("…and the other person's history is untouched", (await cabinet(phone)) === n + 3, await days(phone));

  // Signing out and erasing.
  await tablet.page.getByRole("button", { name: "My data" }).click();
  await tablet.page.getByRole("button", { name: "Sign out", exact: true }).first().click();
  check("after signing out nothing is on the screen", await tablet.page.getByRole("heading", { name: /See what in your lab results/ }).waitFor().then(() => true));
  await phone.go("Cabinet");
  await phone.page.getByRole("button", { name: "My data" }).click();
  await phone.page.getByRole("button", { name: "Erase the cabinet…" }).click();
  await phone.dlg.getByLabel(/^To confirm/).fill("wrong wrong wrong");
  await phone.dlg.getByRole("button", { name: "Erase", exact: true }).click();
  check("erasing needs the right password", await phone.dlg.getByText("doesn’t match").waitFor().then(() => true));
  await phone.dlg.getByLabel(/^To confirm/).fill(PW2);
  await phone.dlg.getByRole("button", { name: "Erase", exact: true }).click();
  await phone.page.getByRole("heading", { name: /See what in your lab results/ }).waitFor();
  if (site.db) {
  const left = await Promise.all((await site.db.run("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")).rows.map(async (t) => `${t.name}:${(await site.db.run(`SELECT count(*) AS n FROM "${t.name}"`)).rows[0].n}`));
  check("erasing leaves no cabinet and no session on the server", left.filter((x) => !/limit|attempt|guess|rate/i.test(x)).every((x) => x.endsWith(":0")), left.join(" "));
  }

  for (const [who, d] of Object.entries({ computer: pc, phone, tablet })) check(`${who}: no errors, violations or outside requests`, d.bad.length === 0, d.bad.join(" | "));
});
