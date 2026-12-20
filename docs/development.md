# Finanzas: development

How the app is built, and how to work on it. For what it does and how to install it, see the
[README](../README.md).

## Repository layout

| Path | What |
| --- | --- |
| `packages/core` | Everything except UI: Enable Banking client, DB schema and migrations, sync engine, dev CLI. Pure Node/TS, no Electron, so a future server version can reuse it. |
| `apps/callback` | Static page for the bank redirect, hosted on Cloudflare Pages at `https://finanzas.augustomessina.dev/callback`. |
| `apps/desktop` | Electron app: `src/main` (main process: IPC handlers, secrets, sync scheduler, deep links), `src/preload` (the `window.api` bridge), `src/renderer` (React UI), `src/shared` (the typed IPC contract). |

## Requirements

- Node 22+ (developed on 24) and pnpm (`corepack enable`).
- No C/C++ toolchain needed: `better-sqlite3` ships prebuilt N-API binaries for Windows, macOS and Linux, and the same binary works in Electron. Its build script is disabled on purpose in `pnpm-workspace.yaml`.

```sh
pnpm install
pnpm test
```

## The callback page

Production Enable Banking apps need an HTTPS redirect URL. The bank sends the user to
`https://finanzas.augustomessina.dev/callback?code=…&state=…`, the shared page every install
uses. It shows the link to copy into the app and also tries to open `finanzas://callback?…`,
which the desktop app handles. Anyone can host their own copy of `apps/callback` (any static
host with https) and enter its URL in the app: onboarding ("Hosting your own callback page?") or
Settings → Data and security → Callback URL. It must also be registered on their Enable Banking
application. The default lives in `apps/desktop/src/shared/callback-url.ts`;
`FINANZAS_REDIRECT_URL` overrides everything in development.

Deploying it (maintainers):

```sh
npx wrangler login
npx wrangler pages deploy apps/callback --project-name finanzas-callback
```

Then in the Cloudflare dashboard: **Workers & Pages → finanzas-callback → Custom domains →
Set up a custom domain → `finanzas.augustomessina.dev`**. Since the domain is already on
Cloudflare, DNS and HTTPS are configured automatically. Check that
`https://finanzas.augustomessina.dev/callback?code=test` shows the "Bank authorised" page.

(Pages serves `callback.html` at `/callback`.) The page is static: the code never reaches a
server, and on its own it's useless without the app's private key.

## Enable Banking credentials for development

The README covers creating an application. For development:

1. Sign up at <https://enablebanking.com/cp/> and go to **Applications → Register new application**.
2. Environment **Production**. Add the redirect URL
   `https://finanzas.augustomessina.dev/callback`. Privacy/terms URLs and GDPR email aren't checked
   in restricted mode, so any of your own URLs and your email are fine.
3. Let the Control Panel generate the key: it downloads a `.pem` private key (named after the
   application ID). Store it **outside the repo**, e.g. `~/.config/finanzas/eb.pem`, with `chmod 600`.
   You can also generate your own key and upload the certificate:
   `openssl req -new -x509 -days 3650 -nodes -newkey rsa:4096 -keyout eb.pem -out eb.crt -subj "/CN=finanzas"`.
4. Note the **Application ID**.
5. Activate it in **restricted mode**: on the application, click **Activate by linking accounts**
   and authorize at each of your banks. Only accounts linked here will ever be returned by the
   API, so link all of them.

Restricted mode only *activates* the app. You still have to authorize data access through the
API, which is what `pnpm cli link` (and later the app) does.

### Configure the dev CLI

```sh
cp .env.example .env
# fill in EB_APPLICATION_ID and EB_PRIVATE_KEY_PATH (e.g. ~/.config/finanzas/eb.pem)
```

`.env`, `*.pem`, `data/` and `*.db` are gitignored.

## Dev CLI

```sh
pnpm cli banks --search caixa      # find the exact bank name and its consent length
pnpm cli link "CaixaBank"          # authorize at the bank, paste the redirect URL back
pnpm cli link "Openbank"
pnpm cli sync                      # user-present sync (sends PSU headers)
pnpm cli sync --background         # what the scheduled sync will do (≤3/day/account)
pnpm cli accounts                  # balances and net total
pnpm cli tx --limit 50             # latest transactions
pnpm cli status                    # consent expiry, backoff, sync log
pnpm cli sync --record             # also save redacted API responses as test fixtures
pnpm cli categorize                # re-apply rules to all history + re-detect transfers
pnpm cli summary --months 12       # income / spending / savings per month
pnpm cli spending --month 2026-11  # spending by category
pnpm cli uncategorized             # most frequent uncategorized merchants
pnpm cli transfers                 # what was detected as internal transfers
pnpm cli networth --months 24      # month-end net worth
```

The database is in `data/finanzas.db` (override with `FINANZAS_DB`). The CLI is a developer tool
and its messages are in Spanish.

**Link, then sync right away.** Many banks only return the full transaction history during
roughly the first hour after authorization, and about 90 days after that. `link` therefore
starts a full-history sync immediately. If it fails, run `pnpm cli sync` within the hour.

**Recording fixtures.** `--record` writes responses to `packages/core/test/fixtures/recorded/`
(gitignored). IBANs, IDs and people's names are replaced; merchant text is kept. The test suite
then checks that every recorded transaction parses and dedupes cleanly.

## How sync works

- **First sync after (re)linking**: `strategy=longest`. The bank returns as much history as it allows.
- **Later syncs**: from `last successful sync − 7 days` to today. If the bank refuses that range
  (old consents are often limited to 90 days), the sync retries with the last 89 days.
- **Dedupe**: by `entry_reference` (stable per account). Otherwise a hash of
  (account, date, amount, description, counterparty) plus an occurrence counter, so two identical
  coffees on the same day stay two. `transaction_id` is **not** used: Enable Banking documents it as
  unstable between fetches.
- **Pending transactions** are replaced on every sync within the fetched window. Manual categories
  and notes on a pending item carry over to its booked version (same amount, within 5 days).
- **Rate limits**: user-initiated syncs send PSU headers (public IP via Cloudflare's
  `cdn-cgi/trace`, user agent, language) so the bank treats you as present. Background syncs send
  none and are capped at 3 per account per day. On `429` a bank is paused for 6 h. Other bank
  errors back off 1 min → 1 h → 2 h → 4 h. Banks sync in parallel and fail independently.
- **Accounts** have their own stable IDs. Enable Banking `uid`s change on every reconnect, so
  accounts are matched by identification hash or IBAN, and history is kept.
- **Balances**: one snapshot per account per day (booked balance preferred) for net worth over time.

## Categorization

- **Rules** are ordered; the first match wins. Each matches `description`, `counterparty`, `mcc` or
  `any` with `contains`, `equals` or `regex`, optionally only for money `in` or `out`. Text is
  compared normalized: lowercase, without accents.
- **Default categories** are named in the language of the first run (English, Spanish or
  French) and keep a stable `seed_key`, so rules still find them after a rename. Changing the
  language while there are no transactions yet (the welcome screen has a picker) renames the
  ones still called by their default name (`renameDefaultCategories`); after that, names stay.
- **Seed rules** (`packages/core/src/categorize/seed-rules.ts`): a common set (international
  brands) plus one set per country: Spain, Portugal, France, Belgium, the Netherlands, Germany,
  Austria, Italy, Ireland, the UK, Poland, Sweden, Denmark, Finland and Norway. Each covers local
  shops, utilities, transport and the words banks there use for salary, rent, fees and cash. A
  new database gets the common set plus the OS region's country (else the OS language's), so a
  German speaker in Austria gets Austrian rules with the UI in English. Contributions for more
  countries, or corrections from people who live there, are welcome; the tests check that every
  pattern compiles. CaixaBank truncates card merchants to 17 characters and sends no MCC, so they match on
  text prefixes. Bizum (Spain only) is the last rule and only applies when nothing else matched. CaixaBank
  writes Bizum counterparties as `NOMBRE;APELLIDO`.
- **Manual categories always win.** "Always categorize like this" creates a rule at the top from
  the counterparty, or from the merchant part of the description, and re-applies rules to history.
  Personal rules (employer, landlord, friends) live only in your database, never in the repo.
- **Category kinds** decide how money counts. `expense` nets into spending, so refunds and Bizum
  paybacks reduce it. `income` nets into income. `other` and uncategorized count by sign.

## Internal transfers

Many banks don't send counterparty IBANs, so detection doesn't depend on them:

- **Pair:** an outflow and an inflow of the same amount on two own accounts, at most 3 days apart.
  At least one side must look like a transfer (counterparty is an own IBAN or **your own name**,
  or it says transferencia/traspaso/ahorro…). Neither side may name someone else as the counterparty.
- **Single-sided:** money to or from an own IBAN or your own name, e.g. an account that isn't linked.
- Your names come from the linked accounts' holder names, plus any configured (`owner_names` setting).
  Own IBANs come from the linked accounts plus the ones configured in Settings.
- Transfers are excluded from income and spending. Manual overrides are never changed by
  re-detection. Unmarking one side of a pair unmarks both.

## Net worth

Month-end balances are reconstructed from the most recent known balance (a daily snapshot or
the current balance) by undoing the booked transactions in between. That gives history from each
account's first transaction, not just from when the app started taking snapshots. Other assets
are added from their first value.

## Investments

An asset with an ISIN is worth units held × price; one without is valued by hand. `assetValues()`
in `assets.ts` turns both into dated values, which net worth uses.

- **Units** are the sum of purchases and sales (`asset_trades`), stored in millionths.
- **Prices** (`asset_prices`, per unit) come from a `PriceSource`. The only one is EODHD
  (`prices/eodhd.ts`), with the user's own key: free plan, 20 requests a day, one year of history.
  An investment has no value before its first known price. Prices typed by hand are never overwritten.
- **Requests:** one per investment, at most every 20 hours, after a sync; plus one to look up a new
  ISIN. Errors are stored on the asset and the last price stays in use.
- **Listings:** a euro one if there is any, else another currency; the fund's NAV first, then the
  larger exchanges.
- **Currencies:** each price keeps the currency it's quoted in (`GBX` is pence). `prices/fx.ts`
  converts with the European Central Bank's daily rates (`fx_rates`; no key), using the rate of each
  day, so history is right. Without a rate an investment has no value rather than a wrong one.
- **Graphs:** `investmentHistory()` returns daily euro prices and trades; the renderer works out
  period changes, gains and average prices from them (`renderer/src/lib/investments.ts`) and draws
  them with `components/Plot.tsx`. The app stores units, not what was paid, so gains use the closing
  price of each purchase's day; with no price for that day there is no average or gain since purchase.
- The key goes in EODHD's URLs, so never log a URL or put one in an error message. The desktop app
  stores it encrypted in `price-key.json`. `EODHD_API_KEY` in the environment (or in `.env`, with
  `pnpm dev`) wins over it, and Settings then shows the key masked and read-only.

## Desktop app (development)

```sh
pnpm dev          # your real data (data/finanzas.db) + credentials from .env, syncs on start
pnpm dev:fresh    # empty profile in ~/.config/Finanzas: goes through onboarding
```

- **Electron security:** context isolation and a sandboxed renderer, no Node in the renderer, and
  a strict CSP in the packaged app. The window can't navigate away, external links open in the
  browser (https only), and all permission requests are denied.
- **IPC:** every channel is declared once in `src/shared/ipc.ts`, with a zod schema for its
  arguments and a result type. Main checks that each call comes from the app's own page and
  validates the arguments. The renderer calls `window.api['overview']('2026-11')`.
  Errors cross as data, so the renderer gets the original message.
- **Credentials:** the Application ID and private key are encrypted with Electron's `safeStorage`
  (DPAPI on Windows, Keychain on macOS, libsecret on Linux) in `credentials.json` in the app data folder. The key is
  picked with a file dialog in main and never reaches the renderer.
- **Sync:** runs on start and from "Sync", in user-present mode with PSU headers. It also
  runs every N hours (Settings; default 6) in background mode. Syncs never overlap. After linking
  a bank, its first full-history sync always runs immediately.
- **Bank linking:** the bank login opens in the browser. The callback page hands the code back
  via `finanzas://callback?…`, which the installed app registers (the .deb and the macOS app do;
  the AppImage and dev builds may not), so the link from the "Bank authorised" page can also be
  pasted into the app.
- **Ubuntu:** `--noSandbox` is needed in dev, because Electron's `chrome-sandbox` isn't setuid root
  in `node_modules`. Packaged builds are unaffected.
- **macOS:** the app has a standard menu bar (needed for ⌘C/⌘V/⌘Q); Windows and Linux have none.
- **Moving to another computer:** "Import data…" (onboarding) or Settings → Data and security →
  "Import database…". Pick a `finanzas.db` file. It's checked first: it must be a
  Finanzas database, intact, and not from a newer version, with no triggers or views and only valid
  dates, currencies and JSON. The callback URL and the update setting stay as they are on this
  computer (`db/import-checks.ts`). The current data is kept as
  `finanzas.before-import-<date>.db`, then the app restarts. Bank links live at Enable Banking,
  so they keep working once the same credentials are entered. Onboarding then only asks for
  those.
- **Backups:** Settings → Data and security → "Export backup…" writes a consistent copy of the
  live database (SQLite online backup, then checked) wherever you choose. Overview reminds you
  after 30 days without one. Restoring a copy is "Import database…". "Export CSV…" (there, or
  in Transactions with the current filters) writes CSV that Excel opens correctly for the
  region: `;` separators, decimal comma and dd/mm/yyyy where numbers are written "1,5";
  `,` separators, decimal point and ISO dates elsewhere. UTF-8 with BOM, in the app language.
- **Ask an AI:** a split button (Overview header, and Settings → Data and security) copies a
  Markdown report, in the app language, to the clipboard and opens a new chat in ChatGPT, Claude or Gemini
  (`shared/ai-chats.ts`); paste and ask. None of them can receive a file through a link, so this is the closest
  to "open a chat with it attached". The arrow picks the chat, remembered in the `aiChat` setting (null until the
  first choice, when the main button opens the menu), or only copies. The first time it would open a chat, a
  dialog explains the two steps (copy, then paste in the chat); `aiIntroSeen` records that it was shown.
  "Export .md…" in Settings saves the same report as a file instead. The report
  (`financeReportMarkdown` in core) holds: conventions
  (transfers aren't spending, how savings rate is computed), balances and net worth, monthly
  income/spending/savings, 3/6/12-month averages over complete months, spending by category
  (12-month summary and month grid), top payees, recurring payments, and every transaction.
  Totals come from the same queries as the screens, so the assistant doesn't add up rows. No
  IBANs (those inside bank texts are cut to `···1234`); accounts appear as "Bank ···1234" unless renamed. No API key involved.
- **Window:** size, position and maximized state are remembered.
- **Performance:** measured with 10,000 transactions. Screen queries take 1–7 ms. Transactions
  renders only the visible rows (`VirtualList`) and loads 200 more as you scroll, so it stays
  at about 35 ms per step however much history is loaded. Recategorizing takes under 1 ms, and
  the post-sync step about 40 ms.
- **Dev-only switches** (ignored in the packaged app):
  - `FINANZAS_DEV_ENV_CREDENTIALS=1`: use the `.env` credentials in memory (and `EODHD_API_KEY`, if set).
  - `FINANZAS_NO_SYNC=1`: don't sync on start.
  - `FINANZAS_SMOKE_SCREENSHOT=out.png [FINANZAS_SMOKE_ROUTE=/cuentas] [FINANZAS_SMOKE_JS=…]`:
    render a screen offscreen (optionally run a script in it first), screenshot it, quit.
  - `FINANZAS_DB` overrides the database path.

## Updates

`src/main/updates.ts` checks the latest GitHub Release of the repository in `"repository"` in
`apps/desktop/package.json` (packaged builds only; without it, updates are off), 15 s after start
and every 12 h, unless turned off in Settings. A newer version shows a banner above every
screen. "Download" fetches the file for this system in the background (the banner can be
hidden: a reminder with the progress stays at the bottom of the sidebar; "Cancel" stops it) and
checks its size and SHA-256 against the release. Then the state is `ready`, and the user decides
when to restart:

- Windows: "Restart now" runs the NSIS installer with `/S --updated --force-run` (silent,
  reopens the app); otherwise it runs with `/S --updated` when the app quits.
- Linux AppImage: the running AppImage is replaced as soon as the download is checked (renaming
  over it is safe), so the next start is the new version; "Restart now" relaunches.
- macOS (`.dmg`) and Linux `.deb`: "Open installer" opens the file for the user to finish.

"Restart now" during a bank sync waits for it to end (`installing` with `waiting`, which the user
can cancel) instead of cutting it.

There's no code signing, so this deliberately doesn't use electron-updater: Squirrel.Mac only
installs signed apps. Downloads are only accepted from github.com / githubusercontent.com.
`FINANZAS_UPDATE_REPO=owner/name` turns checks on in dev, for testing.

## Translations

The app is in English, Spanish and French. It follows the OS language, or the choice in
Settings → Appearance or on the welcome screen.

- UI, dialogs and menus: `apps/desktop/src/shared/i18n/locales/{en,es,fr}.json` (i18next, with
  `_one`/`_other` plurals). A test fails if a key or placeholder is missing in any language.
- Errors thrown by core carry a key (`coded()` / `CodedError` in `packages/core/src/util/coded.ts`)
  that the app translates; a test checks every such key exists.
- CSV and AI-report text: `packages/core/src/queries/export-text.ts`.
- Default category names: `packages/core/src/categorize/seed.ts`.
- The callback, privacy and terms pages: `apps/callback/*.html`.

To add a language, add it to `LANGUAGES` in `apps/desktop/src/shared/i18n/languages.ts` and to
each of the places above; the type checker and the tests point out what's missing.

## Database

SQLite via Drizzle. Money is stored as integer cents (negative = money out).

```sh
pnpm --filter @finanzas/core db:generate --name <change>   # after editing src/db/schema.ts
```

Migrations in `packages/core/drizzle/` are applied automatically when the database is opened.

## Release workflow

Installers for Windows, macOS and Linux are built on GitHub Actions
(`.github/workflows/release.yml`, one job per system):

```sh
git tag v0.2.0
git push origin v0.2.0
```

Each job runs typecheck and all tests on its own system, builds with electron-builder, and checks
that the native SQLite binary and the migrations are inside. A last job publishes one GitHub
Release with everything attached. The version comes from the tag, so `package.json` doesn't need
bumping. "Run workflow" in the Actions tab does test builds without a release; the files are
kept as workflow artifacts for 14 days.

| System | Files | Notes |
| --- | --- | --- |
| Windows | `Finanzas-Setup-<v>.exe` | Per-user install in `%LOCALAPPDATA%\Programs\Finanzas`, no admin rights. Not code-signed: SmartScreen warns the first time (**More info → Run anyway**). |
| macOS | `Finanzas-<v>-mac-arm64.dmg` (Apple Silicon), `…-mac-x64.dmg` (Intel), and `.zip` of each | Ad-hoc signed, without an Apple Developer ID. On first launch macOS refuses to open it: **System Settings → Privacy & Security → Open Anyway**. After an update, macOS may ask once again for access to the saved credentials in the Keychain. |
| Linux | `Finanzas-<v>-linux-amd64.deb`, `Finanzas-<v>-linux-x86_64.AppImage` | The .deb registers `finanzas://`. The AppImage runs without installing. |

Data stays in the app data folder (`%APPDATA%\Finanzas`, `~/Library/Application Support/Finanzas`,
`~/.config/Finanzas`), which upgrades and uninstalling leave alone. To update, install the new
version over the old one.

### Local packages

```sh
pnpm --filter @finanzas/desktop dist:linux   # AppImage + .deb (the .deb needs binutils)
pnpm --filter @finanzas/desktop dist:mac     # dmg + zip, on a Mac
pnpm --filter @finanzas/desktop dist:win     # Windows installer (works on Windows; from Linux it needs Wine)
```

Packaging notes (`apps/desktop/electron-builder.yml`):
- electron-vite bundles the main process completely. The only runtime module is
  `better-sqlite3`: its N-API prebuild loads in Electron unchanged (no `electron-rebuild`). It's
  kept outside the asar, with only the target platform's binary (per architecture on macOS).
- The Drizzle migrations ship as `resources/drizzle`.
- The icon is `apps/desktop/build/icon.png`, generated by `pnpm --filter @finanzas/desktop icon`.
