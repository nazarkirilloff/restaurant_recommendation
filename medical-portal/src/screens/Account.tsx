// Creating a cabinet, signing in, recovering it with the key.
import { MIN_AGE } from "../cabinet/consent";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useApp } from "../app/store";
import { ApiError } from "../cabinet/api";
import type { NewKey } from "../app/store";
import { cabinet } from "../cabinet/browser";
import { MAX_LOGIN, MIN_LOGIN, MIN_PASSWORD, normalLogin, TooLarge } from "../cabinet/crypto";
import { noteKeySaved } from "../cabinet/vaultDoc";
import { weakness } from "../cabinet/password";
import { downloadFile } from "../lib/exportInBrowser";
import type { Strings } from "../i18n/strings";
import { Check, Field, Head } from "../ui/parts";

type Trouble = { title: string; text: string };

/** What went wrong, in words; `key` is for the recovery form. */
export function troubleOf(e: unknown, t: Strings, key = false): Trouble {
  const a = t.ui.acc;
  const code = e instanceof ApiError ? e.code : e instanceof TooLarge ? "too_large" : "server";
  if (code === "wrong") return key ? { title: a.wrongKey, text: a.wrongKeyText } : { title: a.wrong, text: a.wrongText };
  if (code === "too_many") return { title: a.many(Math.max(1, Math.ceil(Number((e as ApiError).data.wait ?? 60) / 60))), text: a.manyText };
  if (code === "offline") return { title: a.offline, text: a.offlineText };
  if (code === "too_large") return { title: a.large, text: "" };
  if (code === "taken") return { title: a.taken, text: "" };
  return { title: a.server, text: a.serverText };
}
export function TroubleBox({ x }: { x: Trouble | null }) {
  return <div role="alert">{x && <div className="trb"><b>{x.title}</b>{x.text && <p>{x.text}</p>}</div>}</div>;
}
export const passwordError = (login: string, pw: string, t: Strings) => {
  const w = weakness(login, pw);
  return w === null ? null : w === "common" ? t.ui.acc.common : t.ui.acc.short(w.short);
};

export function SignIn() {
  const { t, go, cab } = useApp();
  const a = t.ui.acc;
  const ended = cab.status === "ended" ? cab.login : null;
  const [login, setLogin] = useState(ended ?? "");
  const [pw, setPw] = useState("");
  const [stay, setStay] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<Trouble | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setBad(null);
    cabinet.signIn(login, pw, stay).then(() => go({ at: "over" }), (err) => {
      setBusy(false);
      setBad(troubleOf(err, t));
    });
  };
  return (
    <div className="acc">
      <Head title={ended === null ? a.signTitle : a.ended}>{cab.status === "ended" && <p>{a.endedText}{cab.unsaved && ` ${a.endedUnsaved}`}</p>}</Head>
      <form className="card" onSubmit={submit}>
        <TroubleBox x={bad} />
        <Field label={a.login} value={login} onChange={setLogin} complete="username" maxLength={MAX_LOGIN} />
        <Field label={a.password} value={pw} onChange={setPw} complete="current-password" password />
        <Check label={a.stay} hint={a.stayHint} checked={stay} onChange={setStay} />
        <button type="submit" className="bt b3" disabled={busy}>{busy ? a.busyOpen : a.signIn}</button>
        <p className="mu">{a.signNote}</p>
      </form>
      <div className="acc-l">
        <button type="button" className="ln" onClick={() => go({ at: "recover" })}>{a.forgot}</button>
        <button type="button" className="ln" onClick={() => go({ at: "create" })}>{a.createTitle}</button>
        {ended !== null && <button type="button" className="ln" onClick={() => { cabinet.leaveEnded(); go({ at: "over" }, true); }}>{a.lookFile}</button>}
      </div>
    </div>
  );
}

export function Create() {
  const { t, go, docForNew, rows, demo, ask, showKey } = useApp();
  const a = t.ui.acc;
  const [login, setLogin] = useState("");
  const [pw, setPw] = useState("");
  const [stay, setStay] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [adult, setAdult] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<Trouble | null>(null);
  const [tried, setTried] = useState(false);
  const keep = !demo && rows.length > 0;
  const short = [...normalLogin(login)].length < MIN_LOGIN ? a.loginShort(MIN_LOGIN) : null;
  const weak = passwordError(login, pw, t);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (busy || short || weak || !agreed || !adult) return;
    setBusy(true);
    setBad(null);
    cabinet.create(login, pw, stay, docForNew()).then((code) => { showKey({ login: login.trim(), code }); go({ at: "over" }, true); }, (err) => {
      setBusy(false);
      setBad(troubleOf(err, t));
    });
  };
  return (
    <div className="acc">
      <Head title={keep ? a.saveTitle : a.createTitle}><p>{keep ? `${a.ready(rows.length)}. ` : ""}{a.createLead}</p></Head>
      <form className="card" onSubmit={submit}>
        <TroubleBox x={bad} />
        <Field label={a.newLogin} value={login} onChange={setLogin} complete="username" maxLength={MAX_LOGIN} hint={/@|^\+?\d{9,}$/.test(login) ? a.loginContact : a.loginHint} error={tried ? short : null} />
        <Field label={a.newPassword} value={pw} onChange={setPw} complete="new-password" password hint={a.passwordHint(MIN_PASSWORD)} error={tried || [...pw].length >= MIN_PASSWORD ? weak : null} />
        <Check label={a.stay} hint={a.stayHint} checked={stay} onChange={setStay} />
        <Check label={a.consent} hint={a.consentHint} checked={agreed} required onChange={setAgreed} />
        <Check label={a.adult(MIN_AGE)} checked={adult} required onChange={setAdult} />
        <button type="submit" className="bt b3" disabled={busy}>{busy ? a.busyKey : a.create}</button>
        <p className="mu">{a.how} <button type="button" className="ln" onClick={() => ask({ k: "privacy" })}>{t.ui.privacy.link}</button></p>
      </form>
      <div className="acc-l"><button type="button" className="ln" onClick={() => go({ at: "signin" })}>{a.have}</button><p className="mu">{a.lookNote}</p></div>
    </div>
  );
}

/** Shown once: leaving needs a tick that the key is saved. */
export function RecoveryKey({ login, code, use }: NewKey) {
  const { t, toast, showKey, cab } = useApp();
  const a = t.ui.acc;
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<Trouble | null>(null);
  const done = () => {
    cabinet.update((doc) => noteKeySaved(doc));
    showKey(null);
    if (use) toast(a.keyChanged);
  };
  const go = () => {
    if (!use) return done();
    setBusy(true);
    setBad(null);
    // Without an answer nobody knows which key works now, so both have to be kept.
    use().then(done, (e) => {
      setBusy(false);
      setBad({ title: troubleOf(e, t).title, text: a.keyUnsure });
    });
  };
  const title = useRef<HTMLDivElement>(null);
  useEffect(() => {
    title.current?.querySelector("h1")?.focus();
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, []);
  return (
    <div className="acc" ref={title}>
      <Head title={a.keyTitle}><p>{a.keyLead}{use && ` ${a.keyOldWorks}`}</p></Head>
      <section className="card">
        <p className="key" aria-label={a.keyLabel}>{code.split("-").map((x, i) => <span key={i}>{x}</span>)}</p>
        <div className="btns">
          <button type="button" className="bt b3" onClick={() => downloadFile(new File([a.keyFileText(login, code, location.origin)], a.keyFile, { type: "text/plain" }))}>{a.download}</button>
          <button type="button" className="bt b2" onClick={() => void navigator.clipboard.writeText(code).then(() => toast(a.copied), () => toast(a.copyFailed))}>{a.copy}</button>
        </div>
        <div className="trb"><b>{a.keyWarn}</b><p>{a.keyWarnText}</p></div>
        <Check label={a.keySaved} checked={saved} onChange={setSaved} />
        <TroubleBox x={bad} />
        <button type="button" className="bt b3" disabled={!saved || busy} onClick={go}>{busy ? a.busySave : use ? a.keyUse : a.keyGo}</button>
        {(use || cab.status !== "open") && <button type="button" className="ln" disabled={busy} onClick={() => showKey(null)}>{bad || !use ? t.ui.close : a.keyKeepOld}</button>}
      </section>
    </div>
  );
}

export function Recover() {
  const { t, go } = useApp();
  const a = t.ui.acc;
  const [login, setLogin] = useState("");
  const [key, setKey] = useState("");
  const [pw, setPw] = useState("");
  const [stay, setStay] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [bad, setBad] = useState<Trouble | null>(null);
  const weak = passwordError(login, pw, t);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (busy || weak) return;
    setBusy(true);
    setBad(null);
    cabinet.recover(login, key, pw, stay).then(() => go({ at: "over" }, true), (err) => {
      setBusy(false);
      setBad(troubleOf(err, t, true));
    });
  };
  return (
    <div className="acc">
      <Head title={a.recTitle}><p>{a.recLead}</p></Head>
      <form className="card" onSubmit={submit}>
        <TroubleBox x={bad} />
        <Field label={a.login} value={login} onChange={setLogin} complete="username" maxLength={MAX_LOGIN} />
        <Field label={a.recKey} value={key} onChange={setKey} complete="off" hint={a.recKeyHint} area maxLength={80} />
        <Field label={a.nextPassword} value={pw} onChange={setPw} complete="new-password" password hint={a.passwordHint(MIN_PASSWORD)} error={tried ? weak : null} />
        <Check label={a.stay} hint={a.stayHint} checked={stay} onChange={setStay} />
        <button type="submit" className="bt b3" disabled={busy}>{busy ? a.busyOpen : a.recGo}</button>
        <p className="mu">{a.recNote}</p>
      </form>
      <div className="acc-l"><p className="mu">{a.recLost}</p><button type="button" className="ln" onClick={() => go({ at: "create" })}>{a.newCabinet}</button></div>
    </div>
  );
}
