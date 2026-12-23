# Lab Results Portal

> Working title. The name shown to people is a test one, set in `src/brand.json`
> (page title, header, reports, calendar files and the installed app all read it).

A one-page dashboard for blood, urine and stool test results. Upload a spreadsheet and see
what is in range, what is off, and how each marker trends over time — against standard
medical ranges or tighter "biohacker" (Attia / Outlive) targets.

**Privacy:** the file is read inside your browser. Nothing is uploaded or sent anywhere,
and the built page makes no network requests. By default nothing is stored either —
reloading clears it.

The opt-in "Remember my last file on this device (encrypted)" keeps a copy in this
browser's IndexedDB, **encrypted with your passphrase** (AES-GCM-256, key from
PBKDF2-SHA256 with 600,000 iterations; file name and date are inside the encryption).
This matters because on `file://` — and on shared hosts such as `*.github.io` — other
pages share the same storage and could otherwise read it; now they only see ciphertext,
and a modified copy fails to open. The passphrase is never stored and can't be
recovered: "Forget it", or turning the option off, deletes the copy. A plaintext copy
left by an earlier version is deleted on startup.

> Educational visualization only — not medical advice.

### Enforced, not just promised

- The built page carries a strict **Content-Security-Policy**: no network connections of
  any kind (`connect-src 'none'`), no external scripts, images, fonts, frames or forms,
  scripts allowed only by hash, and **Trusted Types**, so even injected code can't send
  your data anywhere or inject HTML.
- Files are parsed in a **Web Worker** with a 30-second timeout and size limits (50 sheets,
  5,000 rows, 300 columns), so a malicious or huge file can't freeze the page.
- `npm run build` fails if the page loses its CSP or contains any network API
  (`scripts/check-dist.mjs`), and CI runs browser security tests against the built page
  (`e2e/security.e2e.mjs`): hostile files, exfiltration attempts, and the encrypted
  on-device copy.

### Supply chain

- CI installs with `npm ci --ignore-scripts` (no dependency runs code at install time),
  fails on any high or critical `npm audit` finding, and verifies every registry package's
  signature (`npm audit signatures`).
- Few dependencies: React, lucide icons, the vendored SheetJS and pdf.js (its network code
  is removed at build time). Charts are hand-written
  SVG (`src/components/TrendChart.tsx`, `Sparkline.tsx`, geometry in `src/lib/chartGeometry.ts`).
- GitHub Actions are pinned to commit SHAs; the job token is read-only and not persisted.
- Dependabot opens weekly PRs for npm packages and Actions; each runs the full CI,
  including the browser security tests.

### Keeping real data out of this (public) repository

- `.gitignore` blocks spreadsheets, CSVs, Numbers files and PDFs everywhere except
  `fixtures/`.
- `fixtures/` holds only generated synthetic files; `src/lib/fixtures.test.ts` fails CI
  if a data file there isn't marked "synthetic".
- Keep your real results outside the repository folder.

## Features

- Tabs per sheet (Blood / Urine / Stool), categories in file order, status pill per marker
- **Standard ⇄ Biohacker** ranges; markers without a biohacker target are judged by the
  standard range and labelled so
- **SI ⇄ US units** (mmol/L ↔ mg/dL etc.) for 22 common markers; statuses never change
- Trend arrows colored by direction relative to the range; charts with the active range
  band, the other range as dashed lines, hollow dots for detection-limit values (`<9.0`)
- **Search** by English or Ukrainian name (`/` to focus, Esc to clear)
- **Enter and correct results** in the portal (or start without a spreadsheet) and
  **download everything as Excel**. The download has the portal's layout: data, ranges and
  info sheets are kept; the original file's colours, formulas and comment columns are not
- **Read lab PDFs** on the device: rows are recognised without relying on one laboratory's
  layout, matched to your markers by exact names (Ukrainian, English, abbreviations), units
  converted when the factor is known, and every line is shown for checking before it is
  added. Scans (pictures) and password-protected files are not supported
- **Events** (a medicine, an illness, a diet) drawn on every chart and kept in an "Events" sheet
- **Compare two dates**, and **what to retest**: markers not tested for a period you choose,
  with a calendar reminder that names no markers unless you ask it to
- **Ranges by sex and age**: a range written "(men)" isn't applied to a woman. A cell may list
  several: `135–175 g/L (men); 120–155 g/L (women 18–50)`. The portal has no ranges of its
  own; if the file has none for the person, there is no verdict
- **Several people**: one encrypted on-device copy each, with its own passphrase
- **Doctor report**: what needs attention, what came back into range, previous values
  and changes — print or save as PDF (A4)
- **Installable, opens offline** when hosted: after the second visit the page works without a
  connection. The offline worker (`sw.js`) has no network code either
- **English / Українська** interface, including explanations; dark mode; keyboard
  accessible

## Use it

```bash
npm install
npm run build        # → dist/index.html (one self-contained file, ~2.5 MB, mostly the PDF reader) + dist/_headers, sw.js, manifest.webmanifest
```

Open `dist/index.html` in any browser (double-click works, no server needed) and drop in
your `.xlsx`, `.numbers` or `.csv`. Every CI run also attaches the built file as the
`lab-results-portal` artifact.

For development: `npm run dev` (serves on `http://127.0.0.1:5173` only — never on your
network).

## Hosting (optional)

Opening `dist/index.html` from disk needs nothing else. If you put it on a web server:

- **Use a dedicated origin** — your own (sub)domain such as `labs.example.org`, not a path on
  a shared host like `username.github.io/repo`. Pages on one origin share storage, so other
  projects on a shared origin could read or delete the (encrypted) remembered file.
- **Send the security headers** the build writes to `dist/_headers` (regenerated on every
  build, because the CSP pins script hashes):
  - **Netlify / Cloudflare Pages:** deploy `dist/` as is; both read `_headers`.
  - **nginx:** one `add_header <Name> "<value>" always;` line per header from `_headers`.
  - **Apache:** one `Header always set <Name> "<value>"` line per header.
  - **GitHub Pages** can't set headers. The page still enforces its CSP (meta tag), never
    sends a referrer, and hides itself if another site embeds it (frame guard). But HSTS,
    `X-Content-Type-Options` and the other headers are missing, and `*.github.io` is a
    shared origin. Prefer another host.
- **Upload `sw.js` and `manifest.webmanifest` too** if you want it installable and offline;
  without them the page works the same online.
- **Serve over HTTPS only.**
- **Check the deployment:** `node scripts/check-headers.mjs https://labs.example.org/`
  exits non-zero and lists anything missing.

The headers add, beyond the page's own CSP: `frame-ancestors 'none'` and `X-Frame-Options`
(no clickjacking), HSTS, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`,
`Cross-Origin-Opener-Policy` / `-Resource-Policy: same-origin`, and a `Permissions-Policy`
that turns off camera, microphone, location, payment and device APIs. The browser tests
serve the built page over HTTP with these headers and check that it works, that
`check-headers` accepts it, and that embedding it on another origin fails, with and
without headers.

## File format

One sheet per test type (e.g. `Blood`, `Urine`, `Stool`). Each row is a marker; each
date column holds the results from that day:

| Marker EN | Marker UA | Category | Reference | Biohacker Range | 2024-03-11 | 2025-05-19 |
|---|---|---|---|---|---|---|
| ALT | АЛТ | Liver & Pancreas | <41 U/L (men) | <25 U/L (Attia) | 36 | 27 |
| Urine Protein | Білок у сечі | Routine | Negative | N/A | trace | negative |

- **Required:** a marker-name column (`Marker EN`, `Test Name`, `Analyte`…) and at least
  one date column (`2024-03-11`, `11.03.2024`, or a real Excel date).
- **Optional:** `Marker UA`, `Category`, `Reference`, `Biohacker Range`.
- **Ranges:** `3.9–5.6 mmol/L`, `<5.0`, `≥75 nmol/L`, `Negative`, `Not detected`,
  `Light yellow to yellow`, `Constant per individual`, `N/A`. Text in parentheses is kept
  as a note.
- **Values:** numbers, detection limits (`<9.0`, `>500`), or text (`trace`, `negative`, `A`).
- Sheets without this layout (e.g. `README`) are shown under "About this dataset".
- Apple Numbers files are read directly (multi-table sheets: the first table is used).
- CSV: comma or semicolon separated, UTF-8 or Windows-1251 (Excel's default "CSV" on Ukrainian Windows).
- Ukrainian range wording works too: `до 5,0 ммоль/л`, `від 1,0`, `від 3 до 5`.
- Title rows above the header, section-label rows (`ЛІПІДИ / LIPIDS`), comment columns, and `-` / `N/A` for "not done" are all fine.

Test fixtures (synthetic data, regenerate with `npm run fixture`):

- `fixtures/sample_lab_results.xlsx`: the clean master template
- `fixtures/realistic_lab_results.xlsx`: the same template with real-world mess (see the
  QUIRKS list in `fixtures/make-realistic.mjs`)
- `fixtures/realistic_blood_cp1251.csv`: its Blood sheet as Excel's `;` CSV in Windows-1251
- `fixtures/realistic_urine.numbers`: its Urine sheet as an Apple Numbers file
- `fixtures/hostile_*.{xlsx,xls}`: files that try to run script or reach the network

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Dev server |
| `npm run build` | Typecheck + single-file build to `dist/index.html` |
| `npm test` | Unit and fixture tests (Vitest) |
| `npm run typecheck` | TypeScript only |
| `npm run test:e2e` | Browser security tests on the built page (needs Playwright + Chromium) |
| `npm run check:dist` | Verify the built page's CSP and absence of network code |
| `node scripts/check-headers.mjs <url>` | Verify a deployed copy's security headers |
| `npm run fixture` | Rebuild the sample workbook |

## Layout

- `src/lib/` — parsing, ranges, flagging, trends, units, search, report (no React; tested)
- `src/components/` — UI
- `src/i18n/strings.ts` — all interface text, English and Ukrainian (typed: a missing
  translation fails the build)
- `src/data/markerExplanations*.ts` — plain-language marker descriptions (EN, UK)

## Dependencies

SheetJS (`xlsx`) is **vendored**: `vendor/xlsx-0.20.3.tgz` is the official tarball from the
SheetJS CDN (the npm registry copy, 0.18.5, has known security issues). Its sha512 is pinned in
`package-lock.json`, so `npm install` verifies it and needs no access to `cdn.sheetjs.com`.
The package has no install scripts and no dependencies. To upgrade: download the new tarball
from `https://cdn.sheetjs.com/`, put it in `vendor/`, and run
`npm install xlsx@file:vendor/xlsx-<version>.tgz`.
