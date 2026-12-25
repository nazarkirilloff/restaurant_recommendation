# Analiznyk (Аналізник)

> The name is set in one place, `src/brand.json` (page title, reports, the installed app).

A portal for blood, urine and stool test results. Open a spreadsheet or a PDF from the lab
and see what is out of range, by how much and how it changes over the years. With a
**cabinet** the history opens from any device, encrypted so that the server can't read it.

> Educational visualization only — not medical advice.

## Privacy

**Without a cabinet** the file is read in the browser and stays on the screen. Nothing is
uploaded and nothing about the results is stored; closing the page clears them.

**With a cabinet** (login and password, no e-mail or phone) everything is encrypted on the
person's device before it is sent:

- The vault (results, events, names of profiles) is compressed, padded to 4 KB steps and
  encrypted with AES-256-GCM under a random key made on the device. The ciphertext is bound
  to its account and revision, so the server can't swap in another or an altered one.
- That key is stored twice: wrapped by a key from the password (Argon2id, 64 MiB, in a
  worker) and by a 160-bit **recovery key** shown once. Lose both and the results are gone;
  nobody can reset them.
- The login is hashed on the device too. The server stores that hash, a keyed hash of the
  password proof, the wrapped keys, the vault, sessions (hashed cookie, encrypted device
  name, times), and counters of attempts under keyed hashes of accounts and network
  addresses, which expire. It keeps no logs.
- Changes from several devices are merged item by item, also after working offline. Different
  results of one test and day are all kept, wherever they were entered.
- On a device where the person chose to stay signed in, an encrypted copy is kept under a
  key the browser won't export. Signing out deletes it.
  If a session ends while changes are still unsent, they stay as ciphertext without a key
  until the same person signs in again.
- Every request names the account the page belongs to (`X-Cabinet`), so two people in two
  tabs of one browser can't write into each other's cabinet. The header also keeps other
  sites from calling the API with the person's cookie.
- Password guessing is limited per cabinet and per network address.

What this can't do: whoever controls the site could serve different code, as with any
encryption in a web page. The code is open so it can be checked. The server still learns
that a cabinet exists, its size, the number of devices, and when they connect. A dishonest
server could show a *new* device an older version of the vault (devices already signed in
don't go back to it: they send their newer data again). A large distributed flood of guesses can keep new devices from signing in for a
while; devices already signed in are not affected.

The whole design is described in `src/cabinet/crypto.ts` and `server/api.ts`.

### Enforced, not just promised

- A strict **Content-Security-Policy**: only the site's own files, connections only to its
  own server, inline code only by hash, **Trusted Types**; no outside addresses at all.
- Exactly one module can call the server (`src/cabinet/api.ts`). `npm run build` fails if
  network code appears anywhere else, if the file readers leave their workers, or if the
  first screen outgrows its size budget (`scripts/check-dist.mjs`).
- Files are parsed in a **Web Worker** with a 30-second timeout and size limits (50 sheets,
  5,000 rows, 300 columns).
- Marker names never appear in the address bar or the browser history.
- CI runs the real built site with its real server in a browser (`e2e/`): hostile files,
  exfiltration attempts, framing, two devices, a lost password, offline work, erasing.

### Supply chain

- CI installs with `npm ci --ignore-scripts`, fails on any high or critical `npm audit`
  finding, and verifies every registry package's signature.
- Four runtime dependencies: Preact, `@noble/hashes` (Argon2id), the vendored SheetJS and
  pdf.js (its network code is removed at build time). Charts are hand-written SVG; fonts
  and icons are the site's own files.
- GitHub Actions are pinned to commit SHAs; the job token is read-only and not persisted.
- Dependabot opens weekly PRs for npm packages and Actions; each runs the full CI.

### Keeping real data out of this (public) repository

- `.gitignore` blocks spreadsheets, CSVs, Numbers files and PDFs everywhere except
  `fixtures/`.
- `fixtures/` holds only generated synthetic files; `src/lib/fixtures.test.ts` fails CI
  if a data file there isn't marked "synthetic".
- Keep your real results outside the repository folder.

## What it does

- **Overview**: what is out of range, grouped by body system, and what changed
- **Markers**: every result with its place on a gradient bar around the range; search in
  English or Ukrainian; a page per marker with its chart, meaning and all results
- **Trends**: what came back into range, what left it, events (a medicine, a diet) on charts
- **Doctor's report**: one A4 page, readable in black and white
- **Cabinet**: all analyses, comparing two dates, what to retest (calendar reminder), family
  profiles, devices, an Excel copy of everything
- **Medical range ⇄ biohacker targets** from the file; ranges by sex and age
  (`135–175 g/L (men); 120–155 g/L (women 18–50)`); **SI ⇄ US units** for 22 markers.
- **Reference ranges** where the file has none, marked as such, with links to the
  publications. The laboratory's own range always comes first. They are used only for adults
  of a known age (and sex, where it matters), in a known unit and for the same test; where
  laboratories' methods differ too much they are only shown (`src/lib/norms.ts`). A doctor
  hasn't reviewed them yet
- **Nothing left out in silence**: cells and date columns that can't be read (say, "5.6"
  that a spreadsheet turned into 5 June) are listed on the screen after opening a file.
- **No guessing**: results and ranges are brought to one unit first. Where units don't
  convert, `<1,000` can be read in two ways, or the range depends on an unknown sex or age,
  the portal says so and gives no verdict. A positive test for something that should be
  absent is "found", never "in range"
- **Lab PDFs**: rows are recognised without relying on one laboratory's layout, and every
  line is shown for checking before it is added. Scans and protected files are not supported
- English / Українська, light and dark, phone to desktop, keyboard and screen reader;
  installable and usable offline

## Run it

```bash
npm install
npm run build
npm run server       # http://127.0.0.1:8787 — site and cabinet server; data only in memory
DB=cabinet.sqlite npm run server    # …or kept in a file
```

For development: `npm run server` and `npm run dev` side by side (Vite on
`http://127.0.0.1:5173` passes `/api` on). Neither is reachable from your network.
The page needs a server: opening `dist/index.html` from disk doesn't work.

## Hosting

One Cloudflare Worker serves the static files and `/api/*`; cabinets are in a D1 database
kept in the EU. The first deployment:

```bash
npx wrangler login
npx wrangler d1 create analiznyk --jurisdiction eu   # put the printed id into wrangler.jsonc
npx wrangler d1 migrations apply analiznyk --remote
openssl rand -hex 32 | npx wrangler secret put CABINET_SECRET
npm run deploy
node scripts/check-headers.mjs https://<address>/
```

- **Never change or lose `CABINET_SECRET`**: password proofs and wrapped keys depend on it,
  so every password would stop working (recovery keys still open the data).
- Use a dedicated address: pages on one origin share storage.
- Erased cabinets may stay in the host's automatic database backups for up to 30 days, encrypted.
- Requests are handled in the data centre nearest to the visitor; only storage is in the EU.
- Before inviting other people: a privacy policy, and advice on health-data law (GDPR).

Any other host works if it sends the headers in `dist/_headers`, answers `/api/*` with
`server/api.ts` (see `server/node.ts` for SQLite), calls its `tidy()` once a day and uses HTTPS.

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
- Sheets without this layout (e.g. `README`) are kept and exported, but not shown.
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
| `npm run dev` | Dev server for the interface |
| `npm run server` | The built site with the cabinet server, on this computer |
| `npm run build` | Typecheck, build to `dist/`, verify it |
| `npm test` | Unit tests: parsing, ranges, encryption, server and sync |
| `npm run test:e2e` | Browser tests on the built site (needs Playwright + Chromium) |
| `npm run deploy` | Build and publish to Cloudflare |
| `node scripts/check-headers.mjs <url>` | Verify a deployed copy's security headers |
| `npm run fixture`, `npm run icons` | Rebuild sample files, app icons |

## Layout

- `src/lib/` — parsing, ranges, units (`comparable.ts`), verdicts, history, units, search (no UI; tested)
- `src/cabinet/` — encryption, sync, the only network code
- `src/app/`, `src/screens/`, `src/ui/` — state and routes, screens, shared parts
- `src/i18n/` — all texts, English and Ukrainian (a missing translation fails the build)
- `src/data/` — marker descriptions, short names, the example
- `server/` — cabinet API, Cloudflare and local entry points, database schema

The code is written against React and runs on Preact (`preact/compat`), a third of the size.

## Dependencies

SheetJS (`xlsx`) is **vendored**: `vendor/xlsx-0.20.3.tgz` is the official tarball from the
SheetJS CDN (the npm registry copy, 0.18.5, has known security issues). Its sha512 is pinned in
`package-lock.json`, so `npm install` verifies it and needs no access to `cdn.sheetjs.com`.
The package has no install scripts and no dependencies. To upgrade: download the new tarball
from `https://cdn.sheetjs.com/`, put it in `vendor/`, and run
`npm install xlsx@file:vendor/xlsx-<version>.tgz`.
