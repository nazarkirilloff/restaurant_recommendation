import { useMemo, useState } from "react";
import type { Route } from "../app/router";
import { useApp } from "../app/store";
import { fullName, showName, showSheet } from "../lib/show";
import { byLook, count, groupRows, needsLook, type Group, type Row } from "../lib/rows";
import { matchesQuery, searchByCategory } from "../lib/search";
import { Plate } from "../ui/marks";
import { changeOf, GroupTile, groupTitle, Head, ModeSwitch, OldDate, RowBar, RowValue, RowVerdict, Segmented } from "../ui/parts";

export function List({ route }: { route: Extract<Route, { at: "list" }> }) {
  const { t, lang, rows, go } = useApp();
  const l = t.ui.list;
  const sheets = useMemo(() => [...new Set(rows.map((r) => r.sheet))], [rows]);
  const sheet = sheets.includes(route.sheet ?? "") ? route.sheet! : sheets[0];
  const query = route.q ?? "";
  const [only, setOnly] = useState<"off" | "all">("all");
  const mine = useMemo(() => rows.filter((r) => r.sheet === sheet), [rows, sheet]);
  const groups = useMemo(() => groupRows(mine), [mine]);
  const byCategory = useMemo(() => searchByCategory(rows.map((r) => r.marker), query), [rows, query]);

  const searching = query.trim() !== "";
  const pick = groups.find((g) => g.id === route.group) ?? groups.find((g) => g.rows.some((r) => needsLook(r.verdict))) ?? groups[0];
  // Searching looks through every kind of analysis; "out of range" through all groups of this one.
  const q = query.trim().toLowerCase();
  const starts = (r: Row) => [r.marker.nameEn, r.marker.nameUa, showName(r.marker, lang)].some((n) => n.toLowerCase().startsWith(q));
  const best = (a: Row, b: Row) => (searching ? Number(starts(b)) - Number(starts(a)) : 0);
  const shown = (searching
    ? groupRows(rows.filter((r) => matchesQuery(r.marker, query, byCategory) || showName(r.marker, lang).toLowerCase().includes(q)))
    : only === "off" ? groups.map((g) => ({ ...g, rows: g.rows.filter((r) => needsLook(r.verdict)) })).filter((g) => g.rows.length)
    // The same system in other kinds of analysis (creatinine in blood, protein in urine).
    : pick ? [pick, ...sheets.filter((s) => s !== sheet).flatMap((s) => groupRows(rows.filter((r) => r.sheet === s && r.group === pick.id)))] : []
  ).map((g) => ({ ...g, rows: [...g.rows].sort((a, b) => best(a, b) || byLook(a, b)) })).sort((a, b) => best(a.rows[0], b.rows[0]));
  const found = shown.reduce((n, g) => n + g.rows.length, 0);
  const set = (p: Partial<typeof route>) => go({ ...route, sheet, ...p, at: "list" }, true);

  return (
    <>
      <Head title={l.title} actions={<ModeSwitch />} />
      <div className="tools">
        {sheets.length > 1 && <Segmented label={l.kind} value={sheet} options={sheets.map((s) => [s, showSheet(s, t)])} onChange={(s) => set({ sheet: s, group: undefined, q: undefined })} />}
        <Segmented label={l.show} value={only} options={[["off", l.off], ["all", l.all]]} onChange={(v) => { setOnly(v); if (searching) set({ q: undefined }); }} />
        <label className="find"><span>{l.find}</span><input className="in" type="search" aria-label={l.findLabel} placeholder={l.placeholder} value={query} maxLength={80} onChange={(e) => set({ q: e.target.value })} /></label>
      </div>
      <div className={searching || only === "off" ? "two two-1" : "two"}>
        {!searching && only === "all" && (
          <nav className="pick" aria-label={t.ui.over.systems}>{groups.map((g) => <GroupTile key={g.id} g={g} current={g === pick} onClick={() => set({ group: g.id })} />)}</nav>
        )}
        <div className="opens">
          <p className="vh" role="status">{searching && found > 0 ? l.found(found) : ""}</p>
          {shown.map((g) => <Section key={`${g.id}/${g.sheet}`} g={g} sheet={!searching && only === "all" && shown.length > 1} />)}
          {!shown.length && (
            <div className="bx">
              <h2 role="status">{searching ? l.notFound(query.trim()) : l.noneOff}</h2>
              {searching && <><p>{l.notFoundText}</p><button type="button" className="ln" onClick={() => set({ q: undefined })}>{l.clear}</button></>}
            </div>
          )}
          <p className="ft">{l.legend} {t.ui.over.disclaimer}</p>
        </div>
      </div>
    </>
  );
}

function Section({ g, sheet }: { g: Group; sheet: boolean }) {
  const { t, lang, go } = useApp();
  const l = t.ui.list;
  const s = t.ui.state;
  const line = (["high", "low", "odd", "found", "ok", "none"] as const).flatMap((k) => {
    const n = count(g.rows, k);
    return n ? [k === "ok" ? `${n} ${s.ok}` : s[k](n)] : [];
  });
  const change = (r: Row) => {
    const c = changeOf(r, lang);
    if (r.marker.measurements.length < 2) return l.first;
    return c === null ? "" : c === "same" ? l.same : (c.more ? l.more : l.fewer)(c.text);
  };
  return (
    <section className="op">
      <div className={`pt sys-${g.system} op-h`}><Plate system={g.system} className="bare" /><h2>{groupTitle(g, t, lang)}</h2><p>{sheet && `${showSheet(g.sheet, t)}: `}{line.join(", ")}</p></div>
      <div className="op-c" aria-hidden="true"><span>{l.marker}</span><span>{l.result}</span><span>{l.versus}</span><span>{l.since}</span></div>
      <ul>
        {g.rows.map((r) => (
          <li key={r.id} className={needsLook(r.verdict) && !r.verdict.soft ? `hot t-${r.verdict.tone}` : ""}>
            <button type="button" onClick={() => go({ at: "marker", id: r.id })}>
              <span className="op-n"><b>{showName(r.marker, lang)}</b>{fullName(r.marker, lang) && <small className="vh">{fullName(r.marker, lang)}</small>}<OldDate r={r} /><RowVerdict r={r} size={r.verdict.tone === "ok" ? 11 : 14} /></span>
              <RowValue r={r} />
              <span className="op-b"><RowBar r={r} /></span>
              <span className="op-d">{change(r)}{changeOf(r, lang) && <span className="w0"> {l.since.toLowerCase()}</span>}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
