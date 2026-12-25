import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type { Route } from "../app/router";
import { useApp } from "../app/store";
import { cabinet } from "../cabinet/browser";
import type { Device } from "../cabinet/cabinet";
import { MIN_PASSWORD } from "../cabinet/crypto";
import { getWorkbook, keySaved, newPersonId, putWorkbook, removeProfile, renameProfile, type Profile } from "../cabinet/vaultDoc";
import { isoDay } from "../lib/dates";
import { emptyWorkbook } from "../lib/edit";
import { downloadFile, exportInBrowser } from "../lib/exportInBrowser";
import { analyses, comparePair, withoutDay, type Analysis } from "../lib/history";
import { showDate, showSheet } from "../lib/show";
import { Icon, Sign, type SignKind } from "../ui/marks";
import { Field, Head, Modal } from "../ui/parts";
import { ApiError } from "../cabinet/api";
import { passwordError, SignIn, TroubleBox, troubleOf } from "./Account";

export function Cabinet({ route }: { route: Extract<Route, { at: "cab" }> }) {
  const { t, cab, file, demo, go, latest } = useApp();
  if (cab.status === "starting") return <Head title={t.ui.nav.cab} />;
  if (cab.status !== "open") {
    if (!file || demo || cab.status === "ended") return <SignIn />;
    return (
      <>
        <Head title={t.ui.arch.title}><p>{t.ui.sync.here}</p></Head>
        <section className="dkc dkc-w"><div><h2>{t.ui.unsaved.title}</h2><p>{t.ui.unsaved.text}</p></div><button type="button" className="bt b3" onClick={() => go({ at: "create" })}>{t.ui.unsaved.create}</button><button type="button" className="ln" onClick={() => go({ at: "signin" })}>{t.ui.arch.signIn}</button></section>
        {latest && <Archive />}
        <section className="col gd"><Table /></section>
      </>
    );
  }
  const tab = route.tab === "data";
  return (
    <>
      <div className="tabs" role="group" aria-label={t.ui.arch.tabs}>
        <button type="button" className={tab ? "" : "on"} aria-pressed={!tab} onClick={() => go({ at: "cab" }, true)}>{t.ui.arch.tabA}</button>
        <button type="button" className={tab ? "on" : ""} aria-pressed={tab} onClick={() => go({ at: "cab", tab: "data" }, true)}>{t.ui.arch.tabD}</button>
      </div>
      <Sync />
      {tab ? <MyData /> : <Mine />}
    </>
  );
}

/** Whether everything has reached the server. */
export function Sync() {
  const { t, cab } = useApp();
  if (cab.status !== "open") return null;
  const s = t.ui.sync;
  const bad = cab.sync === "full" || cab.sync === "unreadable";
  return (
    <p className={bad ? "syn syn-x" : "syn"} role="status">
      {cab.sync === "waiting" ? (cab.stay ? s.waiting : s.waitingOpen) : s[cab.sync]}
      {cab.sync === "unreadable" && <> <button type="button" className="ln" onClick={() => location.reload()}>{s.reload}</button></>}
    </p>
  );
}

function Mine() {
  const { t, view, mode, people, person, setPerson, pickFile, startManual } = useApp();
  const a = t.ui.arch;
  const days = useMemo(() => (view ? analyses(view, mode) : []), [view, mode]);
  return (
    <>
      <Head title={a.title} actions={people.length > 1 && (
        <label className="fd fd-l">{t.ui.data.profile}<select className="in" value={person} onChange={(e) => setPerson(e.target.value)}>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      )}><p>{days.length ? a.lead(days.length, showDate(days.at(-1)!.date, t)) : `${a.empty}. ${a.emptyText}`}</p></Head>
      {days.length > 0 && <Archive />}
      <section className="dkc dkc-w"><h2>{a.fresh}</h2><button type="button" className="bt b3" onClick={pickFile}>{a.open}</button><button type="button" className="bt b1i" onClick={startManual}>{a.manual}</button></section>
    </>
  );
}

function Archive() {
  const { t, view, file, mode, rows, ask, commit, cab } = useApp();
  const a = t.ui.arch;
  const days = useMemo(() => (view ? analyses(view, mode) : []), [view, mode]);
  const [ticked, setTicked] = useState<string[] | null>(null);
  const picked = (ticked ?? days.slice(0, 2).map((d) => d.day)).filter((d) => days.some((x) => x.day === d));
  const tick = (day: string) => setTicked(picked.includes(day) ? picked.filter((d) => d !== day) : [...picked.slice(-1), day]);
  const pair = [...picked].sort();
  const list = view && pair.length === 2 ? comparePair(view, rows, mode, pair[0], pair[1]) : null;
  const n = (k: string) => list?.filter((p) => p.kind === k).length ?? 0;
  const top = Math.max(1, ...days.map((d) => d.total));
  const date = (day: string) => showDate(days.find((d) => d.day === day)!.date, t);
  const remove = (d: Analysis) => {
    const next = days.at(-1) === d ? days.at(-2) : undefined;
    ask({ k: "ask", title: a.delTitle(showDate(d.date, t)), text: cab.status === "open" ? a.delText(d.total, next ? showDate(next.date, t) : null) : a.delGuest(d.total), yes: a.remove, no: a.keep, run: () => file && commit(file, withoutDay(file, d.day)) });
  };
  if (!days.length) return null;
  return (
    <div className="arc">
      <table>
        <thead><tr><th scope="col" className="vh">{a.cmp}</th><th scope="col">{a.date}</th><th scope="col" className="arc-m">{a.total}</th><th scope="col">{a.ok}</th><th scope="col">{a.high}</th><th scope="col">{a.low}</th><th scope="col" className="arc-m">{a.mix}</th><th scope="col" className="vh">{a.remove}</th></tr></thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.day}>
              <td><input type="checkbox" checked={picked.includes(d.day)} disabled={days.length < 2} aria-label={a.pick(showDate(d.date, t))} onChange={() => tick(d.day)} /></td>
              <th scope="row">{showDate(d.date, t)}{d.sheets.length > 0 && <small>{d.sheets.map((s) => showSheet(s, t)).join(", ")}</small>}</th>
              <td className="arc-m">{d.total}</td>
              <Num k="ok" n={d.ok} /><Num k="high" n={d.high} /><Num k="low" n={d.low} />
              <td className="arc-m"><span className="mix" aria-hidden="true" style={{ width: `${Math.max(8, (d.total / top) * 100)}%` }}>{(["ok", "high", "low", "other"] as const).map((k) => d[k] > 0 && <i key={k} className={`m-${k}`} style={{ flexGrow: d[k] }} />)}</span></td>
              <td><button type="button" className="ib-b" aria-label={a.del(showDate(d.date, t))} onClick={() => remove(d)}><Icon name="bin" size={18} /></button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {days.some((d) => d.other > 0) && <p className="mu arc-g">{a.grey}</p>}
      {days.length > 1 && (
        <section className="bx" aria-live="polite">
          <h2>{a.cmp}</h2>
          {!list ? <p>{a.cmpHint}</p> : (
            <>
              <p>{date(pair[0])} {a.and} {date(pair[1])}: {a.common(list.length)}</p>
              <ul className="cnt">{([["returned", a.returned], ["left", a.left], ["off", a.off], ["ok", a.okBoth]] as const).map(([k, x]) => <li key={k}><b>{n(k)}</b><span>{x}</span></li>)}</ul>
              <button type="button" className="bt b2" onClick={() => ask({ k: "compare", a: pair[0], b: pair[1] })}>{a.detail}</button>
            </>
          )}
        </section>
      )}
      <button type="button" className="ln" onClick={() => ask({ k: "retest" })}>{a.retest}</button>
    </div>
  );
}
const Num = ({ k, n }: { k: SignKind; n: number }) => <td>{n > 0 ? <span className={`st t-${k}`}><Sign kind={k} size={11} />{n}</span> : <span className="mu">0</span>}</td>;

/** The readable copy: everything of one person as an Excel file. */
function Table() {
  const { t, file, toast } = useApp();
  const [busy, setBusy] = useState(false);
  if (!file) return null;
  const save = () => {
    setBusy(true);
    exportInBrowser(file).then(downloadFile, () => toast(t.editor.downloadFailed)).finally(() => setBusy(false));
  };
  return <><h2>{t.ui.data.copy}</h2><p className="mu">{t.ui.data.copyText}</p><button type="button" className="bt b2" title={t.ui.data.tableTitle} disabled={busy} onClick={save}>{t.ui.data.table}</button></>;
}

type Form = "password" | "key" | "erase" | { rename: Profile } | "profile" | null;

function MyData() {
  const { t, cab, people, person, setPerson, ask, go, toast } = useApp();
  const d = t.ui.data;
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [bad, setBad] = useState<ReturnType<typeof troubleOf> | null>(null);
  const [form, setForm] = useState<Form>(null);
  const load = useCallback(() => cabinet.devices().then((x) => { setDevices(x); setBad(null); }, (e) => setBad(troubleOf(e, t))), [t]);
  useEffect(() => void load(), [load]);
  if (cab.status !== "open") return null;
  const doc = cab.doc;
  const seen = (ms: number) => (isoDay(new Date(ms)) === isoDay(new Date()) ? d.today : d.was(showDate(new Date(ms), t)));
  const out = (run: () => Promise<void>) => void run().then(load, (e) => setBad(troubleOf(e, t)));
  const leave = () => {
    const now = () => void cabinet.signOut();
    // Another tab may have left something unsent on this device.
    void cabinet.allSent().then((sent) => sent ? now() : ask({ k: "ask", title: d.leaveTitle, text: d.leaveText, yes: d.leaveAnyway, no: d.stayIn, run: now }));
  };
  const others = devices?.some((x) => !x.here);
  return (
    <>
      <Head title={d.title} actions={<button type="button" className="bt b2" onClick={leave}>{d.leave}</button>}><p>{d.yourLogin}: <b className="lgn">{cab.login}</b></p></Head>
      <div className="mine">
        <section className="bx">
          <h2>{d.family}</h2>
          <ul className="rowz">
            {people.map((p) => {
              const wb = getWorkbook(doc, p.id);
              const n = wb ? analyses(wb, "standard").length : 0;
              return (
                <li key={p.id}>
                  <span className="grow"><b>{p.name}</b><small>{d.analyses(n)}{p.id === person && `, ${d.current2}`}</small></span>
                  {p.id !== person && <button type="button" className="ln" onClick={() => { setPerson(p.id); go({ at: "over" }); }}>{d.openProfile}</button>}
                  <button type="button" className="ln" aria-label={`${d.rename}: ${p.name}`} onClick={() => setForm({ rename: p })}>{d.rename}</button>
                  {people.length > 1 && <button type="button" className="ib-b" aria-label={`${d.removeProfile}: ${p.name}`} onClick={() => ask({ k: "ask", title: `${d.removeProfile}: ${p.name}?`, text: d.removeProfileText(p.name), yes: t.ui.arch.remove, no: t.ui.arch.keep, run: () => cabinet.update((now) => removeProfile(now, p.id)) })}><Icon name="bin" size={18} /></button>}
                </li>
              );
            })}
          </ul>
          <button type="button" className="ln" onClick={() => setForm("profile")}>{d.addProfile}</button>
        </section>
        <section className="bx">
          <h2>{d.devices}</h2>
          <TroubleBox x={bad} />
          <ul className="rowz">
            {devices?.map((x) => (
              <li key={x.sid}><span className="grow"><b>{x.name ?? d.unknown}</b><small>{x.here ? d.here : seen(x.seen)}</small></span>{!x.here && <button type="button" className="ln" aria-label={d.outOf(x.name ?? d.unknown)} onClick={() => out(() => cabinet.signOutDevice(x.sid))}>{d.out}</button>}</li>
            ))}
          </ul>
          {others && <><button type="button" className="ln" onClick={() => out(() => cabinet.signOutOthers())}>{d.outOthers}</button><p className="mu">{d.outNote}</p></>}
        </section>
        <section className="bx"><h2>{d.keys}</h2>{!keySaved(doc) && <div className="trb"><b>{d.noKey}</b><p>{d.noKeyText}</p></div>}<p className="mu">{d.keysText}</p><div className="btns"><button type="button" className="bt b2" onClick={() => setForm("password")}>{d.change}</button><button type="button" className="bt b2" onClick={() => setForm("key")}>{d.newKey}</button></div></section>
        <section className="bx"><Table /></section>
        <section className="bx"><h2>{d.sees}</h2><p>{d.seesText}</p><h2>{d.notSees}</h2><p>{d.notSeesText}</p><button type="button" className="ln" onClick={() => ask({ k: "privacy" })}>{t.ui.privacy.link}</button></section>
        <section className="bx bx-r"><h2>{d.erase}</h2><p>{d.eraseText}</p><button type="button" className="bt bd" onClick={() => setForm("erase")}>{d.eraseButton}</button></section>
      </div>
      {(form === "password" || form === "key" || form === "erase") && <SecretForm kind={form} login={cab.login} onClose={() => setForm(null)} onDone={(x) => { setForm(null); if (x) toast(x); }} />}
      {form !== null && typeof form !== "string" && <NameForm title={d.rename} initial={form.rename.name} onClose={() => setForm(null)} onSave={(name) => cabinet.update((now) => renameProfile(now, form.rename.id, name))} />}
      {form === "profile" && <NameForm title={d.addProfile} initial="" onClose={() => setForm(null)} onSave={(name) => {
        const id = newPersonId();
        cabinet.update((now) => putWorkbook(now, id, name, emptyWorkbook()));
        setPerson(id);
        go({ at: "over" });
      }} />}

    </>
  );
}

function NameForm({ title, initial, onSave, onClose }: { title: string; initial: string; onSave: (name: string) => void; onClose: () => void }) {
  const { t } = useApp();
  const [name, setName] = useState(initial);
  const clean = name.replace(/\s+/g, " ").trim();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!clean) return;
    onClose();
    onSave(clean);
  };
  return (
    <Modal title={title} onClose={onClose} onSubmit={submit} foot={<><button type="button" className="bt b2" onClick={onClose}>{t.ui.cancel}</button><button type="submit" className="bt b3" disabled={!clean}>{t.ui.save}</button></>}>
      <Field label={t.ui.data.profileName} value={name} onChange={setName} maxLength={60} complete="off" autoFocus />
    </Modal>
  );
}

/** Things that need the password again. */
function SecretForm({ kind, login, onClose, onDone }: { kind: "password" | "key" | "erase"; login: string; onClose: () => void; onDone: (message?: string) => void }) {
  const { t, showKey } = useApp();
  const d = t.ui.data;
  const [old, setOld] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<ReturnType<typeof troubleOf> | null>(null);
  const [tried, setTried] = useState(false);
  const weak = kind === "password" ? passwordError(login, next, t) : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (busy || weak) return;
    setBusy(true);
    setBad(null);
    const run = kind === "password" ? cabinet.changePassword(old, next).then(() => onDone(d.changed))
      : kind === "key" ? cabinet.newRecoveryKey(old).then((k) => { onDone(); showKey({ login, ...k }); })
      : cabinet.erase(old).then(() => onDone(d.erased));
    run.catch((err) => {
      setBusy(false);
      const x = troubleOf(err, t);
      // Without an answer nobody knows whether the server has changed it.
      const unsure = kind === "password" && err instanceof ApiError && err.code === "offline";
      setBad(unsure ? { title: x.title, text: d.unsure } : x);
    });
  };
  const title = kind === "password" ? d.change : kind === "key" ? d.newKey : d.eraseTitle;
  return (
    <Modal title={title} help={kind === "erase" ? d.eraseSure : kind === "key" ? d.keysText : undefined} onClose={busy ? () => {} : onClose} onSubmit={submit} foot={
      <><button type="button" className="bt b2" disabled={busy} onClick={onClose}>{kind === "erase" ? d.eraseNo : t.ui.cancel}</button><button type="submit" className={kind === "erase" ? "bt bd" : "bt b3"} disabled={busy}>{busy ? t.ui.acc.busySave : kind === "erase" ? d.eraseYes : title}</button></>
    }>
      <TroubleBox x={bad} />
      <input type="text" autoComplete="username" value={login} readOnly hidden />
      <Field label={kind === "erase" ? d.eraseConfirm : d.current} value={old} onChange={setOld} complete="current-password" password />
      {kind === "password" && <Field label={t.ui.acc.nextPassword} value={next} onChange={setNext} complete="new-password" password hint={t.ui.acc.passwordHint(MIN_PASSWORD)} error={tried ? weak : null} />}
    </Modal>
  );
}
