import type { ReactNode } from "react";
import { useApp } from "../app/store";
import type { Route } from "../app/router";
import { Door, Icon, type IconName } from "../ui/marks";

const HOME: Record<string, Route["at"][]> = { over: ["over"], list: ["list", "marker"], dyn: ["dyn"], rep: ["rep"], cab: ["cab", "signin", "create", "recover"] };

export function Shell({ children, toast }: { children: ReactNode; toast: string | null }) {
  const { t, route, go, ask, cab, file, newKey } = useApp();
  const n = t.ui.nav;
  const item = (k: "over" | "list" | "dyn" | "rep" | "cab", text: string, cls = "") => {
    const on = newKey ? k === "cab" : HOME[k].includes(route.at);
    return (
      <button key={k} type="button" className={`${cls}${on ? " on" : ""}`} aria-current={on ? "page" : undefined} onClick={() => go({ at: k } as Route)}>
        <Icon name={k as IconName} /><span>{text}</span>
      </button>
    );
  };
  const open = cab.status === "open";
  return (
    <div className="shell">
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.querySelector<HTMLElement>("#main h1")?.focus(); }}>{t.locale === "uk-UA" ? "До вмісту" : "Skip to content"}</a>
      <div className="side">
        <button type="button" className="lg" aria-label={`${t.app.title}, ${n.home}`} onClick={() => go({ at: "over" })}><Door /><span>{t.app.title}</span></button>
        <button type="button" className="side-s" onClick={() => ask({ k: "settings" })}><Icon name="set" size={20} /><span>{t.ui.set.open}</span></button>
        <nav aria-label={n.label} className={file ? "" : "bare"}>
          {item("over", n.over)}
          {item("list", n.list)}
          <button type="button" className="add" onClick={() => ask({ k: "add" })} aria-label={n.add}><Icon name="add" size={18} /><span className="w1">{n.add}</span><span className="w0">{n.addShort}</span></button>
          {item("dyn", n.dyn)}
          <button type="button" className={`rep${route.at === "rep" && !newKey ? " on" : ""}`} aria-current={route.at === "rep" && !newKey ? "page" : undefined} onClick={() => go({ at: "rep" })}><Icon name="rep" /><span className="w1">{n.rep}</span><span className="w0">{n.repShort}</span></button>
          {item("cab", n.cab)}
        </nav>
        <p className="side-n">{open ? t.ui.note.cabinet : t.ui.note.guest} <button type="button" className="ln" onClick={() => ask({ k: "privacy" })}>{t.ui.privacy.link}</button></p>
      </div>
      <main id="main">{children}</main>
      <div className="toast" role="status">{toast && <p>{toast}</p>}</div>
    </div>
  );
}
