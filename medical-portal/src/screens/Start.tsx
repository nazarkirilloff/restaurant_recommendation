import { useState } from "react";
import { useApp } from "../app/store";
import { SYSTEMS } from "../lib/systems";
import { Plate } from "../ui/marks";

const ORDER = ["heart", "thyroid", "vit", "cells", "kidney", "hormones", "iron", "flare", "anti", "liver", "group", "sugar"] satisfies readonly (typeof SYSTEMS)[number][];

/** First visit, or an empty cabinet. */
export function Start() {
  const { t, pickFile, startManual, openExample, go, openFile, cab, ask } = useApp();
  const s = t.ui.start;
  const inside = cab.status === "open";
  const [over, setOver] = useState(false);
  return (
    <div className="start">
      <header className="hd"><div><h1 tabIndex={-1}>{inside ? t.ui.arch.empty : s.title}</h1></div></header>
      <div className="mo" aria-hidden="true">{ORDER.map((k) => <Plate key={k} system={k} />)}</div>
      <section
        className={over ? "card drop" : "card"}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files[0];
          if (f) openFile(f);
        }}
      >
        <p className="big-p">{over ? s.drop : s.text}</p>
        <button type="button" className="bt b3" onClick={pickFile}>{s.open}</button>
        <button type="button" className="bt b2" onClick={startManual}>{s.manual}</button>
        <p className="mu">{s.formats}</p>
      </section>
      <div className="start-l">
        {!inside && <button type="button" className="ln" onClick={() => go({ at: "signin" })}>{s.signIn}</button>}
        {!inside && <button type="button" className="ln" onClick={openExample}>{s.example}</button>}
        <p>{inside ? t.ui.note.cabinet : t.ui.note.guest} <button type="button" className="ln" onClick={() => ask({ k: "privacy" })}>{t.ui.privacy.link}</button></p>
      </div>
    </div>
  );
}
