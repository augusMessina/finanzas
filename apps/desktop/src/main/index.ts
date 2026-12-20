import { spawn } from 'node:child_process';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, net, safeStorage, screen, session, shell } from 'electron';
import { backupDatabase, buildPsuHeaders, getSetting, setSetting, detectPublicIp, EnableBankingClient, importDatabaseFile, transactionsToCsv, financeReportMarkdown, inspectDatabaseFile, renameDefaultCategories, listConnections, listTransactions, openDatabase, ruleCountry, syncAll, type Db, type SyncMode } from '@finanzas/core';
import { AI_CHAT_URLS } from '../shared/ai-chats.ts';
import { i18n, localize, setLanguage } from '../shared/i18n/i18n.ts';
import { formatLocale, resolveLanguage, type Language, type LanguageSetting } from '../shared/i18n/languages.ts';
import type { AppSettings, Events } from '../shared/ipc.ts';
import { createHandlers, readSettings } from './api.ts';
import { applyAppMenu } from './menu.ts';
import { findDeepLink, parseDeepLink, PROTOCOL } from './deeplink.ts';
import { registerIpc } from './ipc.ts';
import { LinkManager } from './link-manager.ts';
import { PriceService } from './prices.ts';
import { SyncScheduler } from './scheduler.ts';
import { PriceKeyStore, SecretStore, type Encryptor } from './secrets.ts';
import { UpdateManager } from './updates.ts';
import { DEFAULT_CALLBACK_URL } from '../shared/callback-url.ts';
import { initialBounds, MIN_SIZE, type WindowState } from './window-state.ts';
import desktopPackage from '../../package.json' with { type: 'json' };

const PRODUCT = 'Finanzas';
/**
 * GitHub repository ("owner/name") whose releases are offered as updates, from "repository" in
 * apps/desktop/package.json. Packaged builds only; FINANZAS_UPDATE_REPO overrides it (testing).
 */
const UPDATE_REPO =
  process.env.FINANZAS_UPDATE_REPO ??
  (app.isPackaged ? (/github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec((desktopPackage as { repository?: { url?: string } }).repository?.url ?? '')?.[1] ?? '') : '');
const here = fileURLToPath(new URL('.', import.meta.url));
const devServerUrl = process.env.ELECTRON_RENDERER_URL;
const rendererIndex = join(here, '../renderer/index.html');

// Stable data folder ("%APPDATA%/Finanzas" on Windows, "~/.config/Finanzas" on Linux).
app.setName(PRODUCT);
// Windows groups the taskbar entry and attributes notifications by this id (must match electron-builder's appId).
if (process.platform === 'win32') app.setAppUserModelId('app.finanzas.desktop');
app.setPath('userData', join(app.getPath('appData'), PRODUCT));

let mainWindow: BrowserWindow | null = null;
/** Language and formatting locale for dialogs and exports; follows the setting (see applyLanguage). */
let language: Language = 'en';
let locale = 'en-IE';

function applyLanguage(setting: LanguageSetting): void {
  const systemLanguages = app.getPreferredSystemLanguages();
  language = resolveLanguage(setting, systemLanguages);
  locale = formatLocale(language, [app.getSystemLocale(), ...systemLanguages]);
  // Resources are bundled, so this completes synchronously.
  void setLanguage(language, locale);
}

/** Regions that write "1,5": their spreadsheets expect semicolon-separated CSV. */
const usesDecimalComma = () => new Intl.NumberFormat(locale).formatToParts(1.5).find((p) => p.type === 'decimal')?.value === ',';
let pendingDeepLink: string | null = findDeepLink(process.argv);

if (!app.requestSingleInstanceLock()) {
  // Another instance is running: it receives our argv (incl. a deep link) via 'second-instance'.
  app.quit();
} else {
  registerProtocol();
  app.on('second-instance', (_e, argv) => {
    focusWindow();
    const url = findDeepLink(argv);
    if (url) handleDeepLink(url);
  });
  app.on('open-url', (e, url) => {
    e.preventDefault();
    handleDeepLink(url);
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(start).catch((e) => {
    dialog.showErrorBox(PRODUCT, i18n.t('main.startFailed', { detail: localize(e instanceof Error ? e.message : String(e)) }));
    app.quit();
  });
}

function registerProtocol(): void {
  if (process.defaultApp && process.argv[1]) {
    // Dev: `electron path/to/app` must be relaunched with the app path.
    app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [resolve(process.argv[1])]);
  } else {
    app.setAsDefaultProtocolClient(PROTOCOL);
  }
}

// Set once services exist; deep links that arrive earlier wait in `pendingDeepLink`.
let handleDeepLink: (url: string) => void = (url) => {
  pendingDeepLink = url;
};

async function start(): Promise<void> {
  // Until the settings are read: the OS language, for any early error.
  applyLanguage('system');
  // Nothing in this app needs camera, notifications, etc.
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));

  const dataPath = process.env.FINANZAS_DB ?? join(app.getPath('userData'), 'finanzas.db');
  const migrationsFolder = app.isPackaged
    ? join(process.resourcesPath, 'drizzle')
    : resolve(app.getAppPath(), '../../packages/core/drizzle');
  // A fresh database gets its default categories in the system language (the setting is stored
  // in it), and the default rules for the OS region's country.
  const seedCountry = ruleCountry([app.getSystemLocale(), ...app.getPreferredSystemLanguages()]);
  const db: Db = openDatabase(dataPath, { migrationsFolder, seedLanguage: language, seedCountry });

  const secrets = new SecretStore(join(app.getPath('userData'), 'credentials.json'), electronEncryptor());
  await secrets.init();
  const priceKeys = new PriceKeyStore(join(app.getPath('userData'), 'price-key.json'), electronEncryptor());
  await priceKeys.init();
  if (!app.isPackaged && process.env.FINANZAS_DEV_ENV_CREDENTIALS === '1') loadDevCredentials(secrets);
  // After .env is loaded in development; works in the installed app too.
  priceKeys.useEnv(process.env.EODHD_API_KEY);
  const prices = new PriceService({ db, keys: priceKeys, onChanged: () => send('data:changed', { reason: 'prices' }) });
  // Dev only: don't contact banks automatically (smoke tests, UI work on a copy of the data).
  const autoSync = app.isPackaged || process.env.FINANZAS_NO_SYNC !== '1';
  let clientCache: EnableBankingClient | null = null;
  const client = (): EnableBankingClient => {
    if (clientCache) return clientCache;
    const s = secrets.current();
    if (!s) throw new Error(i18n.t('errors.credentials.missing'));
    return (clientCache = new EnableBankingClient({ applicationId: s.applicationId, privateKeyPem: s.privateKeyPem }));
  };

  // PSU headers mark user-initiated syncs as "present" so banks don't count them against
  // their ~4/day unattended limit. The public IP is looked up at most every 10 minutes.
  let ip: { value: string | undefined; at: number } | null = null;
  const psuHeaders = async () => {
    if (!ip || Date.now() - ip.at > 10 * 60_000) ip = { value: await detectPublicIp(), at: Date.now() };
    return buildPsuHeaders({ ip: ip.value, userAgent: `${PRODUCT}/${app.getVersion()} (${process.platform})` });
  };

  const runSync = async (mode: SyncMode, connectionIds?: string[]) => {
    if (!secrets.current()) return [];
    const results = await syncAll(db, client(), {
      mode,
      psuHeaders: mode === 'present' ? await psuHeaders() : undefined,
      connectionIds,
    });
    send('data:changed', { reason: 'sync' });
    // Not awaited: a slow price source doesn't hold up the sync. Skips prices checked today.
    prices.refreshInBackground();
    return results;
  };

  const lastSync = listConnections(db)
    .map((c) => c.lastSyncAt)
    .filter((d): d is string => !!d)
    .sort()
    .at(-1);
  const scheduler = new SyncScheduler({
    run: runSync,
    lastFinishedAt: lastSync ?? null,
    intervalHours: () => readSettings(db).autoSyncHours,
    onState: (state) => send('sync:state', state),
  });

  const links = new LinkManager({
    db,
    client,
    // FINANZAS_REDIRECT_URL overrides everything (development).
    redirectUrl: () => process.env.FINANZAS_REDIRECT_URL ?? readSettings(db).callbackUrl ?? DEFAULT_CALLBACK_URL,
    language: () => language,
    openExternal: (url) => openExternalSafe(url),
    syncConnection: (id) => scheduler.sync('present', [id]),
  });

  const updates = UPDATE_REPO
    ? new UpdateManager({
        repo: UPDATE_REPO,
        currentVersion: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        appImagePath: process.env.APPIMAGE,
        tempDir: app.getPath('temp'),
        fetch: (input, init) => net.fetch(input instanceof URL ? input.href : (input as string), init),
        enabled: () => readSettings(db).checkUpdates,
        skipped: () => getSetting<string>(db, 'updates.skipped') ?? null,
        setSkipped: (v) => setSetting(db, 'updates.skipped', v),
        onState: (state) => send('updates:state', state),
        runInstaller: (path, args) => spawn(path, args, { detached: true, stdio: 'ignore' }).unref(),
        quit: () => app.quit(),
        syncing: () => scheduler.getState().running,
        relaunch: (execPath) => {
          app.relaunch({ execPath, args: process.argv.slice(1) });
          app.quit();
        },
        openFile: (path) => shell.openPath(path),
      })
    : null;

  const applySettings = (s: AppSettings) => {
    nativeTheme.themeSource = s.theme;
    const before = language;
    applyLanguage(s.language);
    renameDefaultCategories(db, before, language);
    applyAppMenu(PRODUCT, () => mainWindow);
    scheduler.reschedule();
  };

  const handlers = createHandlers({
    db,
    secrets,
    client,
    makeClient: (applicationId, privateKeyPem) => new EnableBankingClient({ applicationId, privateKeyPem, maxRetries: 0 }),
    scheduler,
    links,
    prices,
    priceKeys,
    pickKeyFile,
    onSecretsChanged: () => {
      clientCache = null;
      if (secrets.current()) void scheduler.start().catch(logError('sync'));
      else scheduler.stop();
    },
    onSettingsChanged: applySettings,
    updates,
    info: () => ({
      version: app.getVersion(),
      platform: process.platform,
      dataPath,
      dev: !app.isPackaged,
      systemLanguages: app.getPreferredSystemLanguages(),
      systemLocale: app.getSystemLocale(),
    }),
    exportBackup: async () => {
      const today = new Date().toISOString().slice(0, 10);
      const opts: Electron.SaveDialogOptions = {
        title: i18n.t('main.backup.title'),
        defaultPath: join(app.getPath('documents'), `finanzas-${today}.db`),
        filters: [{ name: i18n.t('main.dbFilter'), extensions: ['db'] }],
      };
      const res = mainWindow ? await dialog.showSaveDialog(mainWindow, opts) : await dialog.showSaveDialog(opts);
      if (res.canceled || !res.filePath) return false;
      if (resolve(res.filePath) === resolve(dataPath)) throw new Error(i18n.t('main.backup.sameFile'));
      await backupDatabase(db, res.filePath, migrationsFolder);
      return true;
    },
    exportCsv: async (filter) => {
      const today = new Date().toISOString().slice(0, 10);
      const opts: Electron.SaveDialogOptions = {
        title: i18n.t('main.csv.title'),
        defaultPath: join(app.getPath('documents'), `${i18n.t('main.csv.fileName')}-${today}.csv`),
        filters: [{ name: 'CSV (Excel)', extensions: ['csv'] }],
      };
      const res = mainWindow ? await dialog.showSaveDialog(mainWindow, opts) : await dialog.showSaveDialog(opts);
      if (res.canceled || !res.filePath) return null;
      const { rows } = listTransactions(db, { ...filter, limit: Number.MAX_SAFE_INTEGER, offset: 0 });
      await writeFile(res.filePath, transactionsToCsv(rows, { language, decimalComma: usesDecimalComma() }), 'utf8');
      return { count: rows.length, path: res.filePath };
    },
    exportForAi: async () => {
      const today = new Date().toISOString().slice(0, 10);
      const opts: Electron.SaveDialogOptions = {
        title: i18n.t('main.ai.title'),
        defaultPath: join(app.getPath('documents'), `${i18n.t('main.ai.fileName')}-${today}.md`),
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      };
      const res = mainWindow ? await dialog.showSaveDialog(mainWindow, opts) : await dialog.showSaveDialog(opts);
      if (res.canceled || !res.filePath) return null;
      const { markdown, transactions } = financeReportMarkdown(db, language);
      await writeFile(res.filePath, markdown, 'utf8');
      return { count: transactions, path: res.filePath };
    },
    askAi: async (chat) => {
      const { markdown, transactions } = financeReportMarkdown(db, language);
      clipboard.writeText(markdown);
      if (chat) await openExternalSafe(AI_CHAT_URLS[chat]);
      return { count: transactions };
    },
    openDataFolder: async () => {
      const err = await shell.openPath(dirname(dataPath));
      if (err) throw new Error(i18n.t('main.openFolderFailed', { detail: err }));
    },
    importDatabase: async () => {
      if (scheduler.getState().running) throw new Error(i18n.t('main.import.syncRunning'));
      const opts: Electron.OpenDialogOptions = {
        title: i18n.t('main.import.pickTitle'),
        filters: [{ name: i18n.t('main.dbFilter'), extensions: ['db', 'sqlite', 'sqlite3'] }],
        properties: ['openFile'],
      };
      const picked = mainWindow ? await dialog.showOpenDialog(mainWindow, opts) : await dialog.showOpenDialog(opts);
      const file = picked.filePaths[0];
      if (picked.canceled || !file) return null;
      if (resolve(file) === resolve(dataPath)) throw new Error(i18n.t('main.import.sameFile'));

      const info = inspectDatabaseFile(file, migrationsFolder);
      const hasData = listConnections(db).length > 0 || listTransactions(db, { limit: 1 }).total > 0;
      const counts = {
        transactions: i18n.t('main.import.transactions', { count: info.transactions }),
        accounts: i18n.t('main.import.accounts', { count: info.accounts }),
      };
      const confirmOpts: Electron.MessageBoxOptions = {
        type: 'question',
        title: i18n.t('main.import.title'),
        message: info.newestDate
          ? i18n.t('main.import.confirmNewest', {
              ...counts,
              date: new Date(`${info.newestDate}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' }),
            })
          : i18n.t('main.import.confirm', counts),
        detail: hasData ? i18n.t('main.import.replaces') : i18n.t('main.import.restarts'),
        buttons: [i18n.t('main.import.button'), i18n.t('common.cancel')],
        defaultId: 0,
        cancelId: 1,
      };
      const answer = mainWindow ? await dialog.showMessageBox(mainWindow, confirmOpts) : await dialog.showMessageBox(confirmOpts);
      if (answer.response !== 0) return null;

      scheduler.stop();
      db.$client.close();
      try {
        await importDatabaseFile(file, dataPath, migrationsFolder);
      } catch (e) {
        dialog.showErrorBox(i18n.t('main.import.title'), i18n.t('main.import.failed', { detail: localize(e instanceof Error ? e.message : String(e)) }));
      } finally {
        // The open connection is gone either way: start fresh.
        setTimeout(() => {
          app.relaunch();
          app.exit(0);
        }, 300);
      }
      return { transactions: info.transactions, accounts: info.accounts };
    },
  });
  registerIpc(ipcMain, handlers, isTrustedUrl, (channel, msg) => console.error(`[ipc] ${channel}: ${msg}`));

  handleDeepLink = (url) => {
    const params = parseDeepLink(url);
    if (!params) return;
    focusWindow();
    links
      .complete(params)
      .then((r) => send('link:completed', r))
      .catch((e) => send('link:failed', { message: localize(e instanceof Error ? e.message : String(e)) }));
  };

  applySettings(readSettings(db));
  createWindow(getSetting<WindowState>(db, 'window.state'), (state) => {
    try {
      setSetting(db, 'window.state', state);
    } catch {
      /* database already closed (import in progress) */
    }
  });

  // Keep the database file compact and fully written when the app closes.
  app.on('will-quit', () => {
    updates?.installOnQuit();
    try {
      db.$client.pragma('optimize');
      db.$client.pragma('wal_checkpoint(TRUNCATE)');
      db.$client.close();
    } catch {
      /* already closed (e.g. after an import) */
    }
  });

  updates?.start();
  if (secrets.current() && autoSync) void scheduler.start().catch(logError('sync'));
  else if (secrets.current()) scheduler.reschedule();
  // With a bank, the first sync refreshes them.
  if (!secrets.current() && autoSync) prices.refreshInBackground();
  if (pendingDeepLink) {
    const url = pendingDeepLink;
    pendingDeepLink = null;
    // Give the renderer a moment to subscribe to events before the result arrives.
    mainWindow?.webContents.once('did-finish-load', () => handleDeepLink(url));
  }
}

function createWindow(saved: WindowState | undefined, save: (state: WindowState) => void): void {
  const bounds = initialBounds(saved, screen.getAllDisplays().map((d) => d.workArea));
  mainWindow = new BrowserWindow({
    ...(bounds.x != null && bounds.y != null ? { x: bounds.x, y: bounds.y } : {}),
    width: bounds.width,
    height: bounds.height,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    title: PRODUCT,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0D1220' : '#F2F4F8',
    webPreferences: {
      preload: join(here, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      // Dev smoke tests render offscreen at full frame rate (a merely hidden window gets ~1 frame/s).
      ...(!app.isPackaged && process.env.FINANZAS_SMOKE_SCREENSHOT ? { offscreen: true } : {}),
    },
  });
  // Dev-only smoke test: FINANZAS_SMOKE_SCREENSHOT=out.png [FINANZAS_SMOKE_ROUTE=/cuentas] [FINANZAS_SMOKE_JS=…] renders
  // a screen without showing the window, saves a screenshot and quits.
  const smoke = !app.isPackaged ? process.env.FINANZAS_SMOKE_SCREENSHOT : undefined;
  if (smoke) {
    // Hidden windows get their timers/rAF throttled to ~1/s, which would distort any timing.
    mainWindow.webContents.setBackgroundThrottling(false);
    mainWindow.webContents.once('did-finish-load', () => {
      const route = process.env.FINANZAS_SMOKE_ROUTE;
      if (route) void mainWindow?.webContents.executeJavaScript(`location.hash = ${JSON.stringify(`#${route}`)}`);
      // Optional script to put the screen in a state first (open a popover, a dialog…).
      const script = process.env.FINANZAS_SMOKE_JS;
      if (script) setTimeout(() => void mainWindow?.webContents.executeJavaScript(script).catch(logError('smoke-js')), 2000);
      setTimeout(async () => {
        const img = await mainWindow!.webContents.capturePage();
        await writeFile(smoke, img.toPNG());
        app.quit();
      }, Number(process.env.FINANZAS_SMOKE_DELAY ?? 3000));
    });
  } else {
    mainWindow.once('ready-to-show', () => {
      if (bounds.maximized) mainWindow?.maximize();
      mainWindow?.show();
    });
    // Remember size/position (the un-maximized bounds) for next time.
    mainWindow.on('close', () => {
      if (!mainWindow) return;
      save({ ...mainWindow.getNormalBounds(), maximized: mainWindow.isMaximized() });
    });
  }
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Links open in the system browser; the app window never navigates away.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void openExternalSafe(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!isTrustedUrl(url)) e.preventDefault();
  });

  if (devServerUrl) void mainWindow.loadURL(devServerUrl);
  else void mainWindow.loadFile(rendererIndex);
}

function isTrustedUrl(url: string): boolean {
  if (devServerUrl) return url.startsWith(devServerUrl);
  return url.startsWith(pathToFileURL(rendererIndex).href);
}

async function openExternalSafe(url: string): Promise<void> {
  // Only web links (bank login pages, docs). Never file:// or custom schemes.
  if (/^https:\/\//i.test(url)) await shell.openExternal(url);
}

function focusWindow(): void {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

function send<E extends keyof Events>(event: E, payload: Events[E]): void {
  mainWindow?.webContents.send(`event:${event}`, payload);
}

async function pickKeyFile(): Promise<string | null> {
  const opts: Electron.OpenDialogOptions = {
    title: i18n.t('main.key.title'),
    filters: [{ name: i18n.t('main.key.filter'), extensions: ['pem', 'key'] }],
    properties: ['openFile'],
  };
  const res = mainWindow ? await dialog.showOpenDialog(mainWindow, opts) : await dialog.showOpenDialog(opts);
  const file = res.filePaths[0];
  if (res.canceled || !file) return null;
  if ((await stat(file)).size > 64 * 1024) throw new Error(i18n.t('main.key.tooBig'));
  return readFile(file, 'utf8');
}

function electronEncryptor(): Encryptor {
  return {
    isAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
    encrypt: (s) => safeStorage.encryptStringAsync(s),
    decrypt: async (b) => {
      const r = await safeStorage.decryptStringAsync(b);
      return { result: r.result, reEncrypt: r.shouldReEncrypt };
    },
    isStrong: () => process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text',
  };
}

/** Dev only: reuse the CLI's credentials from the repo's .env, in memory. */
function loadDevCredentials(secrets: SecretStore): void {
  const envFile = resolve(app.getAppPath(), '../../.env');
  try {
    process.loadEnvFile(envFile);
    if (secrets.current()) return;
    const id = process.env.EB_APPLICATION_ID;
    const keyPath = process.env.EB_PRIVATE_KEY_PATH?.replace(/^~(?=$|\/)/, homedir());
    if (id && keyPath) secrets.useTransient({ applicationId: id, privateKeyPem: readFileSync(resolve(app.getAppPath(), '../..', keyPath), 'utf8') });
  } catch (e) {
    logError('dev-credentials')(e);
  }
}

function logError(scope: string) {
  return (e: unknown) => console.error(`[${scope}]`, e instanceof Error ? e.message : e);
}
