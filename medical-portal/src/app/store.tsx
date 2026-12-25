// Everything the screens share: whose results are open, how they are judged,
// and the ways to change them. Results come either from the cabinet (saved,
// encrypted) or from a file that is only on this screen.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { cabinet } from "../cabinet/browser";
import type { CabinetState } from "../cabinet/cabinet";
import { clashes, clock, combine, identified, emptyDoc, getWorkbook, newPersonId, profiles, putWorkbook, sameWorkbook, type Profile, type VaultDoc } from "../cabinet/vaultDoc";
import { useI18n } from "../i18n/I18n";
import type { Lang, Strings } from "../i18n/strings";
import { comparable } from "../lib/comparable";
import { emptyWorkbook } from "../lib/edit";
import { forPerson } from "../lib/person";
import { buildRows, groupRows, type Group, type Row } from "../lib/rows";
import { convertWorkbook, type UnitSystem } from "../lib/units";
import { parseInBrowser } from "../lib/parseInBrowser";
import type { ParsedWorkbook, ParseResult, RangeMode } from "../types";
import { useRouter, type Route } from "./router";

export type Dialog =
  | { k: "add" } | { k: "settings" } | { k: "person" } | { k: "events" } | { k: "retest" } | { k: "privacy" }
  | { k: "editor"; date?: Date; nth?: number; query?: string; sheet?: string }
  | { k: "pdf"; file: File }
  | { k: "compare"; a: string; b: string }
  /** `to`: what `add` is being added to, even if another device deletes that profile meanwhile. `only`: nothing else has these results. */
  | { k: "clash"; add: ParsedWorkbook; to: ParsedWorkbook; only: boolean; n: number; dates: Date[] }
  | { k: "offer"; wb: ParsedWorkbook }
  | { k: "ask"; title: string; text: string; yes: string; no: string; run: () => void };

type Failure = Extract<ParseResult, { ok: false }>;

export interface AppState {
  t: Strings;
  lang: Lang;
  route: Route;
  go: (r: Route, replace?: boolean) => void;
  back: () => void;

  cab: CabinetState;
  /** In the file's own units; null while nothing is open. */
  file: ParsedWorkbook | null;
  /** The same, judged for the person and in the chosen units. */
  view: ParsedWorkbook | null;
  /** The reference ranges, once loaded. */
  norms: typeof import("../lib/norms") | null;
  rows: Row[];
  groups: Group[];
  latest: Date | null;
  demo: boolean;
  people: Profile[];
  person: string;
  setPerson: (id: string) => void;

  mode: RangeMode;
  setMode: (m: RangeMode) => void;
  /** Judged against personal targets rather than medical ranges. */
  target: boolean;
  units: UnitSystem;
  setUnits: (u: UnitSystem) => void;
  dark: boolean;
  setDark: (d: boolean) => void;

  /** Saves a changed workbook (in the file's units). `from` is the `file` it was made of: only the difference is saved. */
  commit: (from: ParsedWorkbook | null, next: ParsedWorkbook) => void;
  /** Adds a newly read workbook to what is open. */
  add: (wb: ParsedWorkbook, how?: { prefer?: "old" | "new"; to?: ParsedWorkbook | null; only?: boolean }) => void;
  /** Adds what was on the screen before signing in to one of the profiles. */
  addTo: (id: string, wb: ParsedWorkbook) => void;
  openFile: (f: File) => void;
  pickFile: () => void;
  reading: boolean;
  failure: Failure | null;
  clearFailure: () => void;
  /** Results of the last opened file that couldn't be read. */
  unread: string[];
  clearUnread: () => void;
  openExample: () => void;
  startManual: () => void;
  closeGuest: () => void;
  /** The results on the screen as the first content of a new cabinet. */
  docForNew: () => VaultDoc;

  /** A recovery key that has to be saved before anything else. */
  newKey: NewKey | null;
  showKey: (k: NewKey | null) => void;

  dialog: Dialog | null;
  ask: (d: Dialog | null) => void;
  toast: (text: string) => void;
}

export interface NewKey {
  login: string;
  code: string;
  /** Replaces the old key with this one; absent when the cabinet was created with it. */
  use?: () => Promise<void>;
}

/** Where a workbook on the screen came from. Another device may change the cabinet, or delete the person, while it's being edited. */
const origin = new WeakMap<ParsedWorkbook, { doc: VaultDoc; id: string; name: string }>();
function open(doc: VaultDoc, id: string): ParsedWorkbook | null {
  const p = profiles(doc).find((x) => x.id === id);
  const wb = p ? getWorkbook(doc, id) : null;
  if (wb) origin.set(wb, { doc, id, name: p!.name });
  return wb;
}
const hasResults = (wb: ParsedWorkbook | null) => !!wb?.data.some((s) => s.dates.length);
const total = (wb: ParsedWorkbook) => wb.data.reduce((n, s) => n + s.markers.reduce((k, m) => k + m.measurements.length, 0), 0);

const Ctx = createContext<AppState | null>(null);
export function useApp(): AppState {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp outside <AppProvider>");
  return c;
}

/** A display setting kept in this browser. */
function useSetting<T extends string>(key: string, values: readonly T[], initial: () => T): [T, (v: T) => void] {
  const [value, set] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key) as T;
      if (values.includes(saved)) return saved;
    } catch {
      /* storage unavailable */
    }
    return initial();
  });
  return [
    value,
    (v) => {
      set(v);
      try {
        localStorage.setItem(key, v);
      } catch {
        /* lasts for this visit */
      }
    },
  ];
}
export function AppProvider({ children }: { children: (toastText: string | null) => ReactNode }) {
  const { t, lang } = useI18n();
  const router = useRouter();
  const { go: goTo } = router;
  const cab = useSyncExternalStore(cabinet.subscribe, () => cabinet.state);
  const [guest, setGuest] = useState<{ wb: ParsedWorkbook; demo: boolean; typed: boolean } | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  /** The same at every attempt to create the cabinet, or a repeated one would add a second profile. */
  const [firstId] = useState(() => newPersonId());
  const [mode, setMode] = useState<RangeMode>("standard");
  const [units, setUnits] = useSetting<UnitSystem>("medical-portal:units", ["si", "us"], () => "si");
  const [theme, setTheme] = useSetting("theme", ["light", "dark"] as const, () => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  const [dialog, ask] = useState<Dialog | null>(null);
  const [newKey, showKey] = useState<AppState["newKey"]>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [unread, setUnread] = useState<string[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  // An unreadable file is told about once; the menu leads back to the results.
  const go = useCallback<AppState["go"]>((r, replace) => {
    setFailure(null);
    goTo(r, replace);
  }, [goTo]);

  useEffect(() => void document.documentElement.classList.toggle("dark", theme === "dark"), [theme]);

  const toast = useCallback((text: string) => setMessage(text), []);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 6000);
    return () => clearTimeout(timer);
  }, [message]);

  // --- the cabinet's life in this page ---------------------------------------------
  useEffect(() => {
    void cabinet.start();
    const look = () => document.visibilityState === "visible" && void cabinet.pull();
    const online = () => void cabinet.push().then(() => cabinet.pull());
    document.addEventListener("visibilitychange", look);
    addEventListener("online", online);
    return () => {
      document.removeEventListener("visibilitychange", look);
      removeEventListener("online", online);
    };
  }, []);
  const merged = cab.status === "open" ? cab.merged : 0;
  useEffect(() => {
    if (merged > 0) toast(t.ui.sync.merged);
  }, [merged, toast, t]);

  const doc = cab.status === "open" ? cab.doc : null;
  const people = useMemo(() => (doc ? profiles(doc) : []), [doc]);
  const person = people.find((p) => p.id === chosen)?.id ?? people[0]?.id ?? "";

  // Entering the cabinet with results on the screen: offer to keep them.
  const wasOpen = useRef(false);
  const guestRef = useRef(guest);
  guestRef.current = guest;
  const routeRef = useRef(router.route);
  routeRef.current = router.route;
  const dialogRef = useRef(dialog);
  dialogRef.current = dialog;
  const inside = cab.status === "open";
  useEffect(() => {
    if (inside && !wasOpen.current) {
      const g = guestRef.current;
      setGuest(null);
      // A new cabinet already starts with them (docForNew).
      if (routeRef.current.at !== "create" && g && !g.demo && hasResults(g.wb)) ask({ k: "offer", wb: g.wb });
    }
    if (!inside && wasOpen.current) {
      const d = dialogRef.current;
      if (d?.k === "offer") setGuest({ wb: d.wb, demo: false, typed: true });
      ask(null);
      setUnread([]);
      go({ at: cabinet.state.status === "ended" ? "cab" : "over" }, true);
    }
    wasOpen.current = inside;
  }, [inside, go]);

  const file = useMemo(() => (doc ? open(doc, person) : (guest?.wb ?? null)), [doc, person, guest]);
  // The table of reference ranges comes after the first screen.
  const [norms, setNorms] = useState<typeof import("../lib/norms") | null>(null);
  useEffect(() => {
    if (file && !norms) void import("../lib/norms").then((m) => setNorms(m), () => undefined);
  }, [file, norms]);
  const view = useMemo(() => {
    if (!file) return null;
    const mine = forPerson(file);
    const plain = comparable(mine);
    return convertWorkbook(norms ? norms.withNorms(plain, mine) : plain, units);
  }, [file, units, norms]);
  const rows = useMemo(() => (view ? buildRows(view, mode) : []), [view, mode]);
  const groups = useMemo(() => groupRows(rows), [rows]);
  const latest = useMemo(() => rows.reduce<Date | null>((d, r) => (!d || r.latest.date > d ? r.latest.date : d), null), [rows]);

  // --- leaving with something unsaved ------------------------------------------------
  const atRisk = cabinet.atRisk || (!inside && !!guest?.typed) || dialog?.k === "offer" || (dialog?.k === "clash" && dialog.only);
  useEffect(() => {
    if (!atRisk) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [atRisk]);

  // --- changes -------------------------------------------------------------------------
  const commit = useCallback(
    (from: ParsedWorkbook | null, next: ParsedWorkbook, typed = true) => {
      const s = cabinet.state;
      if (s.status === "open") {
        const was = from && origin.get(from);
        const list = profiles(s.doc);
        if (was && list.some((p) => p.id === was.id)) return cabinet.save(putWorkbook(was.doc, was.id, was.name, next, clock(s.doc)));
        // The person was deleted on another device meanwhile (what's on the screen comes back as a new
        // profile, never into someone else's), or this is the cabinet's first content.
        const id = newPersonId();
        cabinet.update((d) => putWorkbook(d, id, was?.name ?? t.ui.data.me, next));
        setChosen(id);
        if (was) toast(t.ui.sync.revived(was.name));
      } else setGuest((g) => ({ wb: next, demo: false, typed: typed || !!g?.typed }));
    },
    [t, toast],
  );
  const base = guest?.demo ? null : file;
  const add = useCallback<AppState["add"]>(
    (wb, { prefer, to = base, only = false } = {}) => {
      ask(null);
      if (!to || !hasResults(to)) {
        // An untouched empty profile keeps the sex and age already given for it.
        commit(to, to ? combine(to, wb) : wb, false);
        toast(t.ui.add.added(total(wb)));
        go({ at: "over" });
        return;
      }
      const c = clashes(to, wb);
      if (c.n && !prefer) return ask({ k: "clash", add: wb, to, only, ...c });
      const next = combine(to, wb, prefer ?? "new");
      const more = total(next) - total(to) + (prefer === "new" ? c.n : 0);
      const changed = !sameWorkbook(to, next);
      toast(more > 0 ? t.ui.add.added(more) : changed ? t.ui.add.updated : t.ui.add.nothing);
      if (changed) commit(to, next, false);
      go({ at: "over" });
    },
    [base, commit, toast, go, t],
  );
  const addTo = (id: string, wb: ParsedWorkbook) => {
    setChosen(id);
    add(wb, { to: doc && open(doc, id), only: true });
  };

  const openFile = useCallback(
    (f: File) => {
      setFailure(null);
      if (/\.pdf$/i.test(f.name)) return ask({ k: "pdf", file: f });
      ask(null);
      setReading(true);
      void parseInBrowser(f).then((r) => {
        setReading(false);
        setUnread((r.ok && r.unread) || []);
        if (r.ok) add(identified(r.workbook));
        else setFailure(r);
      });
    },
    [add],
  );

  const value: AppState = {
    t, lang, ...router, go, cab, file, view, norms, rows, groups, latest, demo: !!guest?.demo && !inside, people, person, setPerson: setChosen,
    mode, setMode, target: mode === "biohacker", units, setUnits, dark: theme === "dark", setDark: (d) => setTheme(d ? "dark" : "light"),
    commit, add, addTo, openFile, pickFile: () => picker.current?.click(), reading, failure, clearFailure: () => setFailure(null), unread, clearUnread: () => setUnread([]),
    openExample: () => void import("../data/example").then((m) => {
      setGuest({ wb: m.exampleWorkbook(lang), demo: true, typed: false });
      go({ at: "over" });
    }),
    startManual: () => {
      if (!base) commit(null, emptyWorkbook(), false);
      ask({ k: "editor" });
    },
    closeGuest: () => {
      setGuest(null);
      setUnread([]);
      go({ at: "over" });
    },
    docForNew: () => (guest && !guest.demo ? putWorkbook(emptyDoc(), firstId, t.ui.data.me, guest.wb) : emptyDoc()),
    newKey, showKey, dialog, ask, toast,
  };
  return (
    <Ctx.Provider value={value}>
      {children(message)}
      <input ref={picker} type="file" accept=".xlsx,.xls,.xlsm,.csv,.numbers,.pdf" hidden aria-label={t.ui.start.open}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) openFile(f);
        }} />
    </Ctx.Provider>
  );
}
