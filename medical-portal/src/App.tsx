import { Component, lazy, Suspense, type ReactNode } from "react";
import { AppProvider, useApp } from "./app/store";
import { Overview } from "./screens/Overview";
import { Shell } from "./screens/Shell";
import { Start } from "./screens/Start";
import { Head } from "./ui/parts";

// Loaded in the background right after the first screen (main.tsx), so they open at once and offline.
const load = {
  list: () => import("./screens/List"),
  detail: () => import("./screens/Detail"),
  dyn: () => import("./screens/Dynamics"),
  rep: () => import("./screens/Report"),
  cab: () => import("./screens/Cabinet"),
  account: () => import("./screens/Account"),
  dialogs: () => import("./screens/Dialogs"),
};
const List = lazy(() => load.list().then((m) => ({ default: m.List })));
const Detail = lazy(() => load.detail().then((m) => ({ default: m.Detail })));
const Dynamics = lazy(() => load.dyn().then((m) => ({ default: m.Dynamics })));
const Report = lazy(() => load.rep().then((m) => ({ default: m.Report })));
const Cabinet = lazy(() => load.cab().then((m) => ({ default: m.Cabinet })));
const Create = lazy(() => load.account().then((m) => ({ default: m.Create })));
const SignIn = lazy(() => load.account().then((m) => ({ default: m.SignIn })));
const RecoveryKey = lazy(() => load.account().then((m) => ({ default: m.RecoveryKey })));
const Recover = lazy(() => load.account().then((m) => ({ default: m.Recover })));
const Dialogs = lazy(() => load.dialogs().then((m) => ({ default: m.Dialogs })));
export const warmUp = () => Object.values(load).forEach((f) => void f().catch(() => {}));

export default function App() {
  return <AppProvider>{(toast) => <Shell toast={toast}><Safe><Suspense fallback={<div className="wait" />}><Screen /></Suspense></Safe><Safe><Windows /></Safe></Shell>}</AppProvider>;
}

/** Loaded after the first screen, which opens none of them. */
function Windows() {
  const { dialog } = useApp();
  return dialog && <Suspense fallback={null}><Dialogs /></Suspense>;
}

/** A part that couldn't be loaded or drawn must not take the results on the screen with it. */
class Safe extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    return this.state.failed ? <Failed retry={() => this.setState({ failed: false })} /> : this.props.children;
  }
}
function Failed({ retry }: { retry: () => void }) {
  const { t, go, ask } = useApp();
  const f = t.ui.broken;
  return (
    <div className="acc">
      <Head title={f.title} />
      <section className="card" role="alert"><p>{f.text}</p><div className="btns"><button type="button" className="bt b3" onClick={() => { ask(null); go({ at: "over" }); retry(); }}>{f.home}</button><button type="button" className="bt b2" onClick={() => location.reload()}>{f.reload}</button></div></section>
    </div>
  );
}

/** What a file seems to hold but the portal couldn't read: said, never dropped in silence. */
function Unread() {
  const { t, unread, clearUnread } = useApp();
  if (!unread.length) return null;
  const u = t.ui.unread;
  return (
    <section className="note unr" role="alert"><div><h2>{u.title}</h2><p>{u.text}</p><ul>{unread.slice(0, 5).map((x, i) => <li key={i}>{x}</li>)}</ul>{unread.length > 5 && <p>{u.more(unread.length - 5)}</p>}</div><button type="button" className="bt b2" onClick={clearUnread}>{u.ok}</button></section>
  );
}

function Screen() {
  const { t, route, rows, cab, reading, failure, clearFailure, pickFile, newKey } = useApp();
  if (newKey) return <RecoveryKey key={newKey.code} {...newKey} />;
  if (reading) return <div role="status"><Head title={t.ui.start.reading}><p>{t.ui.start.readingText}</p></Head></div>;
  if (failure) {
    const e = t.errors[failure.code](failure.ext);
    return (
      <div className="acc">
        <Head title={t.ui.start.failed} />
        <section className="card" role="alert"><p><b>{e.message}</b></p>{e.detail && <p>{e.detail}</p>}<div className="btns"><button type="button" className="bt b3" onClick={pickFile}>{t.ui.start.other}</button><button type="button" className="bt b2" onClick={clearFailure}>{t.ui.cancel}</button></div></section>
      </div>
    );
  }
  switch (route.at) {
    case "cab": return <Cabinet route={route} />;
    case "signin": return <SignIn />;
    case "create": return <Create />;
    case "recover": return <Recover />;
  }
  if (cab.status === "starting") return <div className="wait" />;
  if (!rows.length) return <><Unread /><Start /></>;
  switch (route.at) {
    case "over": return <><Unread /><Overview /></>;
    case "list": return <List route={route} />;
    case "marker": return <Detail id={route.id} />;
    case "dyn": return <Dynamics id={route.id} />;
    case "rep": return <Report />;
  }
}
