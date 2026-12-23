import { ArrowLeftRight, CalendarClock, Flag, UserRound } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Disclaimer } from "./components/Disclaimer";
import { TopBar } from "./components/TopBar";
import { FileUpload } from "./components/FileUpload";
import { ReadmePanel } from "./components/ReadmePanel";
import { SHEET_PANEL_ID, SheetTabs, sheetTabId } from "./components/SheetTabs";
import { Summary, type FilterKey } from "./components/Summary";
import { CategorySection } from "./components/CategorySection";
import { Footer } from "./components/Footer";
import { isOutOfRange, latestStatus } from "./lib/ranges";
import { matchesQuery, searchByCategory } from "./lib/search";
import { SearchBox } from "./components/SearchBox";
import { Report } from "./components/Report";
import { convertWorkbook, type UnitSystem } from "./lib/units";
import { forPerson, needsPerson } from "./lib/person";
import { useDeviceMemory } from "./hooks/useDeviceMemory";
import { useI18n } from "./i18n/I18n";
import { ResultsEditor } from "./components/ResultsEditor";
import { EventsContext } from "./components/TrendChart";
import { CompareDialog, EventsDialog, PersonDialog, RetestDialog } from "./components/ToolDialogs";
import { PdfImport } from "./components/PdfImport";
import { emptyWorkbook } from "./lib/edit";
import { downloadFile, exportInBrowser } from "./lib/exportInBrowser";
import { LanguageToggle } from "./components/LanguageToggle";
import type { Marker, ParsedWorkbook, RangeMode } from "./types";

function useTheme(): ["light" | "dark", () => void] {
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    if (typeof document === "undefined") return "light";
    return document.documentElement.classList.contains("dark") ? "dark" : "light";
  });
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") root.classList.add("dark");
    else root.classList.remove("dark");
    try {
      localStorage.setItem("theme", theme);
    } catch {
      /* ignore */
    }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))];
}

const UNITS_KEY = "medical-portal:units";

function useUnits(): [UnitSystem, (u: UnitSystem) => void] {
  const [units, setUnits] = useState<UnitSystem>(() => {
    try {
      return localStorage.getItem(UNITS_KEY) === "us" ? "us" : "si";
    } catch {
      return "si";
    }
  });
  return [
    units,
    (u) => {
      setUnits(u);
      try {
        localStorage.setItem(UNITS_KEY, u);
      } catch {
        /* storage unavailable: lasts for this visit */
      }
    },
  ];
}

export default function App() {
  const [fileWorkbook, setWorkbook] = useState<ParsedWorkbook | null>(null);
  const [units, setUnits] = useUnits();
  const memory = useDeviceMemory();
  // Everything below works on the workbook in the chosen units.
  const workbook = useMemo(
    () => (fileWorkbook ? convertWorkbook(forPerson(fileWorkbook), units) : null),
    [fileWorkbook, units],
  );
  const [mode, setMode] = useState<RangeMode>("standard");
  const [activeSheet, setActiveSheet] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey | null>(null);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"dashboard" | "report">("dashboard");
  const [theme, toggleTheme] = useTheme();
  const { t } = useI18n();
  const [editor, setEditor] = useState<{ date?: Date; query?: string } | null>(null);
  const [tool, setTool] = useState<"events" | "compare" | "retest" | "person" | null>(null);
  const [pdf, setPdf] = useState<File | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);

  // Edits live only in this tab until downloaded; ask before losing them.
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const onEdit = useCallback((m: Marker, date: Date) => setEditor({ date, query: m.nameEn }), []);

  const { keep } = memory;
  // A new file must not silently replace the saved copy of someone else's.
  const claimSavedCopy = useCallback(() => {
    if (memory.active?.hasCopy && !window.confirm(t.remember.replace(memory.active.label))) {
      memory.detach();
      return false;
    }
    return true;
  }, [memory, t]);
  const applyEdit = (next: ParsedWorkbook, sheet: string) => {
    setWorkbook(next);
    setActiveSheet(sheet);
    setEditor(null);
    setPdf(null);
    setUnsaved(true);
    // The encrypted on-device copy (if the user turned it on) follows the edits.
    if (memory.remember && memory.unlocked) void exportInBrowser(next).then(keep, () => undefined);
  };
  const download = async () => {
    if (!fileWorkbook) return;
    setExportFailed(false);
    try {
      downloadFile(await exportInBrowser(fileWorkbook));
      setUnsaved(false);
    } catch {
      setExportFailed(true);
    }
  };

  useEffect(() => {
    if (workbook && !activeSheet && workbook.data[0]) {
      setActiveSheet(workbook.data[0].name);
    }
  }, [workbook, activeSheet]);

  const measurementCount = useMemo(() => {
    if (!workbook) return 0;
    return workbook.data.reduce(
      (acc, s) => acc + s.markers.reduce((a, m) => a + m.measurements.length, 0),
      0,
    );
  }, [workbook]);

  const currentSheet =
    workbook?.data.find((s) => s.name === activeSheet) ?? workbook?.data[0];

  // Whether the query should also match category names (see searchByCategory).
  const byCategory = useMemo(
    () => !!workbook && searchByCategory(workbook.data.flatMap((s) => s.markers), query),
    [workbook, query],
  );

  const filteredCategories = useMemo(() => {
    if (!currentSheet) return [];
    const out: { category: string; markers: Marker[]; outOfRangeCount: number }[] = [];
    for (const category of currentSheet.categories) {
      const inCat = currentSheet.markers.filter((m) => m.category === category);
      const decorated = inCat.map((m) => ({ m, status: latestStatus(m, mode) }));
      const visible = decorated.filter(({ m, status }) => {
        if (!matchesQuery(m, query, byCategory)) return false;
        if (filter === "outOfRange") return isOutOfRange(status);
        if (filter === "qualitativeFail") return status === "mismatch";
        return true;
      });
      if (visible.length === 0) continue;
      out.push({
        category,
        markers: visible.map((d) => d.m),
        outOfRangeCount: decorated.filter(({ status }) => isOutOfRange(status)).length,
      });
    }
    return out;
  }, [currentSheet, filter, mode, query, byCategory]);

  const matchCount = filteredCategories.reduce((n, c) => n + c.markers.length, 0);
  const matchesElsewhere = useMemo(() => {
    if (!workbook || !currentSheet || query.trim() === "") return [];
    return workbook.data
      .filter((s) => s.name !== currentSheet.name)
      .map((s) => ({
        sheet: s.name,
        count: s.markers.filter((m) => matchesQuery(m, query, byCategory)).length,
      }))
      .filter((x) => x.count > 0);
  }, [workbook, currentSheet, query, byCategory]);

  if (!workbook) {
    return (
      <div className="min-h-screen">
        <Disclaimer />
        <main className="mx-auto flex min-h-[80vh] max-w-4xl flex-col items-center justify-center gap-8 px-4 py-12">
          <div className="text-center">
            <div className="mb-4 flex justify-center">
              <LanguageToggle />
            </div>
            <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">
              {t.app.title}
            </h1>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400 md:text-base">
              {t.app.intro}
            </p>
          </div>
          <FileUpload onLoaded={setWorkbook} memory={memory}
            claimSavedCopy={claimSavedCopy}
            onPdf={(file) => {
              claimSavedCopy();
              setPdf(file);
            }}
          />
          <button
            type="button"
            onClick={() => {
              claimSavedCopy();
              setWorkbook(emptyWorkbook());
              setEditor({});
            }}
            className="text-sm font-medium text-teal-700 hover:underline dark:text-teal-300"
          >
            {t.editor.startEmpty}
          </button>
        </main>
        <Footer remembered={memory.remember && memory.hasSaved} />
        {pdf && <PdfImport file={pdf} workbook={emptyWorkbook()} onSave={applyEdit} onClose={() => setPdf(null)} />}
      </div>
    );
  }

  if (view === "report") {
    return <Report workbook={workbook} mode={mode} onBack={() => setView("dashboard")} />;
  }

  return (
    <EventsContext.Provider value={workbook.events}>
    <div className="min-h-screen">
      <Disclaimer />
      <TopBar
        fileName={workbook.fileName}
        measurementCount={measurementCount}
        mode={mode}
        onModeChange={setMode}
        onAdd={() => setEditor({})}
        onDownload={() => void download()}
        unsaved={unsaved}
        onReset={() => {
          if (unsaved && !window.confirm(t.editor.leave)) return;
          setUnsaved(false);
          setExportFailed(false);
          setWorkbook(null);
          setActiveSheet(null);
          setFilter(null);
          setQuery("");
          setView("dashboard");
        }}
        theme={theme}
        onThemeToggle={toggleTheme}
        onReport={() => setView("report")}
        units={units}
        onUnitsChange={setUnits}
      />

      <main className="mx-auto max-w-6xl px-4 py-6">
        <div className="space-y-6">
          {exportFailed && (
            <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
              {t.editor.downloadFailed}
            </p>
          )}
          {fileWorkbook && needsPerson(fileWorkbook) && (
            <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              <p className="min-w-60 flex-1">{t.person.needed}</p>
              <button type="button" onClick={() => setTool("person")} className="rounded-md border border-amber-700 px-3 py-1.5 font-medium hover:bg-amber-100 dark:border-amber-400 dark:hover:bg-amber-900/40">
                {t.person.open}
              </button>
            </div>
          )}
          <ReadmePanel info={workbook.info} />

          {workbook.data.length > 1 && (
            <SheetTabs
              sheets={workbook.data}
              active={activeSheet ?? workbook.data[0].name}
              onChange={(name) => {
                setActiveSheet(name);
                setFilter(null);
              }}
            />
          )}

          {currentSheet && (
            <div
              className="space-y-6"
              {...(workbook.data.length > 1
                ? {
                    role: "tabpanel",
                    id: SHEET_PANEL_ID,
                    "aria-labelledby": sheetTabId(currentSheet.name),
                  }
                : {})}
            >
              <div className="no-print flex flex-wrap gap-2">
                {(["compare", "events", "retest", "person"] as const).map((k) => {
                  const Icon = { compare: ArrowLeftRight, events: Flag, retest: CalendarClock, person: UserRound }[k];
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setTool(k)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden />
                      {k === "person" ? t.person.open : t.tools[k]}
                    </button>
                  );
                })}
              </div>
              <Summary
                sheet={currentSheet}
                mode={mode}
                filter={filter}
                onFilter={setFilter}
              />

              <SearchBox
                value={query}
                onChange={setQuery}
                count={matchCount}
                elsewhere={matchesElsewhere}
                onJump={(name) => {
                  setActiveSheet(name);
                  setFilter(null);
                }}
              />

              {filter && (
                <div
                  aria-live="polite"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
                >
                  {t.app.filtered}{" "}
                  <span className="font-medium">
                    {filter === "outOfRange" ? t.app.filterOutOfRange : t.app.filterUnexpected}
                  </span>
                  <button
                    type="button"
                    onClick={() => setFilter(null)}
                    className="ml-2 text-teal-700 hover:underline dark:text-teal-300"
                  >
                    {t.app.clear}
                  </button>
                </div>
              )}

              <div className="space-y-6">
                {filteredCategories.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                    {currentSheet.markers.length === 0 ? t.editor.noMarkers : t.app.nothingMatches}
                  </div>
                ) : (
                  filteredCategories.map(({ category, markers, outOfRangeCount }) => (
                    <CategorySection
                      key={category}
                      category={category}
                      markers={markers}
                      mode={mode}
                      outOfRangeCount={outOfRangeCount}
                      onEdit={onEdit}
                    />
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </main>
      <Footer remembered={memory.remember && memory.hasSaved} />
      {editor && fileWorkbook && currentSheet && (
        <ResultsEditor
          workbook={fileWorkbook}
          sheet={currentSheet.name}
          date={editor.date}
          query={editor.query}
          onSave={applyEdit}
          onClose={() => setEditor(null)}
          onPdf={(file) => {
            setEditor(null);
            setPdf(file);
          }}
        />
      )}
      {tool === "events" && fileWorkbook && currentSheet && (
        <EventsDialog
          events={fileWorkbook.events}
          onChange={(events) => applyEdit({ ...fileWorkbook, events }, currentSheet.name)}
          onClose={() => setTool(null)}
        />
      )}
      {tool === "person" && fileWorkbook && currentSheet && (
        <PersonDialog
          person={fileWorkbook.person}
          onSave={(person) => {
            applyEdit({ ...fileWorkbook, person }, currentSheet.name);
            setTool(null);
          }}
          onClose={() => setTool(null)}
        />
      )}
      {tool === "compare" && currentSheet && <CompareDialog sheet={currentSheet} mode={mode} onClose={() => setTool(null)} />}
      {tool === "retest" && <RetestDialog workbook={workbook} mode={mode} onClose={() => setTool(null)} />}
      {pdf && fileWorkbook && <PdfImport file={pdf} workbook={fileWorkbook} onSave={applyEdit} onClose={() => setPdf(null)} />}
    </div>
    </EventsContext.Provider>
  );
}
