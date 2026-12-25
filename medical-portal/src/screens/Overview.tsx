import { useApp } from "../app/store";
import { needsPerson } from "../lib/person";
import { byLook, bySeverity, count, isOff, needsLook, type Group, type Row, type Tone } from "../lib/rows";
import { showDate, showName, showPercent, showValue } from "../lib/show";
import { Plate } from "../ui/marks";
import { changeOf, GroupTile, groupTitle, Head, ModeSwitch, OldDate, Reading, RowValue, RowVerdict, unitText } from "../ui/parts";

/** With more than this many the farthest ones come first instead of a card per system. */
const CALM = 6;

export function Overview() {
  const { t, rows, groups, latest, go, target, demo, cab, closeGuest, pickFile, ask, file, view } = useApp();
  const o = t.ui.over;
  const look = rows.filter((r) => needsLook(r.verdict));
  const off = rows.filter((r) => isOff(r.verdict));
  const ok = count(rows, "ok");
  const n = (k: Tone) => count(rows, k);
  const s = t.ui.state;
  // What the title doesn't say.
  const rest = [
    ok > 0 && look.length > 0 && o.rest(ok),
    off.length > 0 && n("odd") > 0 && s.odd(n("odd")),
    n("found") > 0 && s.found(n("found")),
    n("none") > 0 && s.none(n("none")),
  ].filter(Boolean).join(", ");
  const title = off.length ? (target ? o.headTarget : o.head)(off.length) : look.length ? o.headOdd(look.length) : ok ? (target ? o.allTarget : o.allOk)(ok, ok === rows.length) : o.nothing;
  return (
    <>
      <Head title={title} actions={<ModeSwitch />}>
        <p>{latest && o.date(showDate(latest, t))} {rest && `${rest}.`}</p>
      </Head>
      {demo && <p className="note"><span>{t.ui.example.banner}</span><button type="button" className="ln" onClick={() => { closeGuest(); pickFile(); }}>{t.ui.example.leave}</button></p>}
      {!demo && file && (needsPerson(file) || (view && needsPerson(view))) && (
        <section className="note"><div><h2>{t.ui.set.needed}</h2><p>{t.ui.set.neededText}</p></div><button type="button" className="bt b2" onClick={() => ask({ k: "person" })}>{t.ui.set.neededButton}</button></section>
      )}
      {look.length > CALM ? <Many look={look} /> : <ByGroup groups={groups} />}
      <section className="zone" aria-label={o.systems}>
        <h2>{o.systems}</h2>
        <p>{o.legend}</p>
        <div className="tiles">{groups.map((g) => <GroupTile key={g.id} g={g} strip onClick={() => go({ at: "list", sheet: [...g.rows].sort(byLook)[0].sheet, group: g.id })} />)}</div>
      </section>
      <div className="pair">
        <Changes off={off} />
        <section className="dkc">
          {cab.status === "open" || demo ? (
            <><h2>{o.doctor}</h2><p>{o.doctorText}</p><button type="button" className="bt b1i" onClick={() => go({ at: "rep" })}>{o.doctorButton}</button><small>{o.disclaimer}</small></>
          ) : (
            <><h2>{t.ui.unsaved.title}</h2><p>{t.ui.unsaved.text}</p><button type="button" className="bt b3" onClick={() => go({ at: "create" })}>{t.ui.unsaved.create}</button><button type="button" className="ln" onClick={() => go({ at: "rep" })}>{o.doctorButton}</button><small>{o.disclaimer}</small></>
          )}
        </section>
      </div>
    </>
  );
}

function ByGroup({ groups }: { groups: Group[] }) {
  const { t, lang } = useApp();
  const hot = groups
    .map((g) => ({ g, rows: g.rows.filter((r) => needsLook(r.verdict)).sort(bySeverity) }))
    .filter((x) => x.rows.length)
    .sort((a, b) => b.rows.length - a.rows.length || bySeverity(a.rows[0], b.rows[0]));
  const big = hot.filter((x) => x.rows.length > 1);
  const single = hot.filter((x) => x.rows.length === 1);
  return (
    <div className="cards">
      {big.map(({ g, rows }) => (
        <section key={g.id} className="card big">
          <div className={`pt sys-${g.system}`}><Plate system={g.system} className="bare" /><h2>{groupTitle(g, t, lang)}</h2></div>
          <div className="rds">{rows.map((r) => <Reading key={r.id} r={r} />)}</div>
        </section>
      ))}
      {single.length > 0 && <div className="three">{single.map(({ g, rows }) => <Card key={g.id} g={g} r={rows[0]} />)}</div>}
    </div>
  );
}
function Card({ g, r }: { g: Pick<Group, "system" | "sheet" | "category">; r: Row }) {
  const { t, lang } = useApp();
  return (
    <section className="card one">
      <div className={`pt sys-${g.system}`}><Plate system={g.system} className="bare" /><h2>{groupTitle(g, t, lang)}</h2></div>
      <Reading r={r} />
    </section>
  );
}
function Many({ look }: { look: Row[] }) {
  const { t, lang, go } = useApp();
  const list = [...look].sort(bySeverity);
  const as = (r: Row) => ({ system: r.system, sheet: r.sheet, category: r.marker.category });
  return (
    <div className="cards">
      <div className="three">{list.slice(0, 3).map((r) => <Card key={r.id} g={as(r)} r={r} />)}</div>
      <h2 className="vh">{t.ui.over.others}</h2>
      <ul className="lines">
        {list.slice(3).map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => go({ at: "marker", id: r.id })}><Plate system={r.system} /><span className="lines-n"><b>{showName(r.marker, lang)}</b><OldDate r={r} /><RowVerdict r={r} size={13} /></span><RowValue r={r} /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Changes({ off }: { off: Row[] }) {
  const { t, lang, go } = useApp();
  const o = t.ui.over;
  const list = off
    .flatMap((r) => {
      const c = changeOf(r, lang);
      return c && c !== "same" && c.percent !== null ? [{ r, c, p: c.percent }] : [];
    })
    .sort((a, b) => Math.abs(b.p) - Math.abs(a.p))
    .slice(0, 3);
  if (!list.length) return null;
  const lo = Math.min(0, ...list.map((x) => x.p));
  const hi = Math.max(0, ...list.map((x) => x.p));
  const k = 48 / (hi - lo || 1);
  const y0 = 10 + hi * k;
  return (
    <section className="chg">
      <h2>{o.changes}</h2>
      <p className="mu">{o.changesSub}</p>
      <ul>
        {list.map(({ r, c, p }) => {
          const [a, b] = r.marker.measurements.slice(-2);
          const pct = showPercent(Math.abs(p), t, lang);
          return (
            <li key={r.id}>
              <button type="button" onClick={() => go({ at: "marker", id: r.id })}>
                <b className="nm">{showName(r.marker, lang)}<small>{o.since(showDate(c.since, t))}</small></b>
                <strong>{(c.more ? o.more : o.fewer)(pct)}</strong>
                <span className="mu">{c.more === (r.verdict.tone === "high") ? o.away : o.closer}</span>
                {/* All slopes start on one line and share one scale. */}
                <svg aria-hidden="true" viewBox="0 0 196 68" width="196" height="68"><path d={`M10 ${y0}H196`} className="sl0" /><path d={`M10 ${y0}L184 ${y0 - p * k}`} className="sl1" /><circle cx="10" cy={y0} r="6" className="sl2" /><circle cx="184" cy={y0 - p * k} r="8" className={`f-${r.verdict.soft ? "soft" : r.verdict.tone}`} /></svg>
                <span className="fr"><span>{showValue(a.raw, lang)}</span><span>{showValue(b.raw, lang)} <small>{unitText(r, lang)}</small></span></span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
