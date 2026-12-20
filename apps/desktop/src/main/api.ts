import type { UpdateManager } from './updates.ts';
import {
  addOwnIban,
  addTrade,
  backupStatus,
  applyRules,
  categorizeAlways,
  categoryByMonth,
  categoryTotals,
  createAsset,
  createCategory,
  createInvestment,
  createRule,
  deleteAsset,
  deleteCategory,
  deleteRule,
  deleteTrade,
  EnableBankingClient,
  EnableBankingError,
  getOwnerNames,
  getSetting,
  investmentHistory,
  listAssets,
  listCategories,
  listConnections,
  listOwnIbans,
  listRules,
  listSyncLog,
  listTrades,
  listTransactions,
  monthlySummary,
  netWorthSeries,
  overview,
  parseIsin,
  previewRule,
  removeOwnIban,
  reorderRules,
  resetTransfer,
  setAssetValue,
  setManualPrice,
  setOwnerNames,
  setSetting,
  setTransactionCategory,
  setTransactionNotes,
  setTransfer,
  suggestRuleForTransaction,
  updateAccount,
  updateAsset,
  updateCategory,
  updateRule,
  type Db,
  type TransactionFilter,
  CodedError,
} from '@finanzas/core';
import type { AiChat } from '../shared/ai-chats.ts';
import { appSettingsPatch } from '../shared/ipc.ts';
import type { AppInfo, AppSettings, Channel, ChannelArgs, ChannelResults, ConnectionView, SecretsStatus } from '../shared/ipc.ts';
import { maskIban } from './format.ts';
import type { PriceService } from './prices.ts';
import type { LinkManager } from './link-manager.ts';
import type { SyncScheduler } from './scheduler.ts';
import { maskId, validatePrivateKey, type PriceKeyStore, type SecretStore } from './secrets.ts';
import { i18n, localize } from '../shared/i18n/i18n.ts';

export type Handlers = {
  [C in Channel]: (...args: ChannelArgs<C>) => ChannelResults[C] | Promise<ChannelResults[C]>;
};

export interface ApiContext {
  db: Db;
  secrets: SecretStore;
  /** Throws if credentials aren't configured. */
  client(): EnableBankingClient;
  /** Builds a client for credentials that aren't saved yet (connection test during onboarding). */
  makeClient(applicationId: string, privateKeyPem: string): EnableBankingClient;
  scheduler: SyncScheduler;
  links: LinkManager;
  prices: PriceService;
  priceKeys: PriceKeyStore;
  /** Shows the OS file picker in main and returns the file's text, or null if cancelled. */
  pickKeyFile(): Promise<string | null>;
  /** Credentials were saved or cleared. */
  onSecretsChanged(): void;
  onSettingsChanged(s: AppSettings): void;
  /** File dialog + confirmation + replace + restart (see index.ts). */
  importDatabase(): Promise<{ transactions: number; accounts: number } | null>;
  /** Save dialog → backup; null when cancelled. */
  exportBackup(): Promise<boolean>;
  /** Save dialog → CSV file; null when cancelled. */
  exportCsv(filter: TransactionFilter): Promise<{ count: number; path: string } | null>;
  /** Save dialog → Markdown report for an AI assistant; null when cancelled. */
  exportForAi(): Promise<{ count: number; path: string } | null>;
  /** Clipboard ← AI report, then open the chat (none of them can receive a file by URL); null: copy only. */
  askAi(chat: AiChat | null): Promise<{ count: number }>;
  openDataFolder(): Promise<void>;
  info(): AppInfo;
  /** Null when the build has no update source (see main/updates.ts). */
  updates: UpdateManager | null;
  now?: () => Date;
}

const DEFAULT_SETTINGS: AppSettings = { autoSyncHours: 6, theme: 'system', language: 'system', checkUpdates: true, callbackUrl: null, aiChat: null, aiIntroSeen: false };

export function readSettings(db: Db): AppSettings {
  // Field by field: they can come from an imported database, and a bad one must not stop the app.
  const stored = getSetting<Record<string, unknown> | null>(db, 'app.settings') ?? {};
  const valid = Object.entries(appSettingsPatch.shape).flatMap(([key, schema]) => {
    const r = schema.safeParse(stored[key]);
    return r.success && r.data !== undefined ? [[key, r.data]] : [];
  });
  return { ...DEFAULT_SETTINGS, ...(Object.fromEntries(valid) as Partial<AppSettings>) };
}

export function createHandlers(ctx: ApiContext): Handlers {
  const { db } = ctx;
  const now = ctx.now ?? (() => new Date());

  const secretsStatus = (): SecretsStatus => {
    const s = ctx.secrets.current();
    return { configured: !!s, applicationId: s ? maskId(s.applicationId) : null, strongEncryption: ctx.secrets.isStrong() };
  };

  const connectionsView = (): ConnectionView[] =>
    listConnections(db).map((c) => ({
      id: c.id,
      aspspName: c.aspspName,
      aspspCountry: c.aspspCountry,
      status: c.status,
      validUntil: c.validUntil,
      daysLeft: c.validUntil ? Math.floor((new Date(c.validUntil).getTime() - now().getTime()) / 86_400_000) : null,
      lastSyncAt: c.lastSyncAt,
      lastSuccessfulSyncAt: c.lastSuccessfulSyncAt,
      backoffUntil: c.backoffUntil,
      lastError: c.lastError,
      accounts: c.accounts.map((a) => ({
        id: a.id,
        name: a.name,
        displayName: a.displayName,
        ibanMasked: maskIban(a.iban),
        currency: a.currency,
        balanceCents: a.balanceCents,
        balanceType: a.balanceType,
        balanceAt: a.balanceAt,
        includeInTotals: a.includeInTotals,
        hidden: a.hidden,
        linked: a.uid != null,
      })),
    }));

  return {
    'app:info': () => ctx.info(),
    'settings:get': () => readSettings(db),
    'settings:update': (patch) => {
      const next = { ...readSettings(db), ...patch };
      setSetting(db, 'app.settings', next);
      ctx.onSettingsChanged(next);
      return next;
    },

    'secrets:status': secretsStatus,
    'secrets:setup': async ({ applicationId }) => {
      const pem = await ctx.pickKeyFile();
      if (pem == null) return null;
      validatePrivateKey(pem);
      try {
        await ctx.makeClient(applicationId, pem).getAspsps('ES');
      } catch (e) {
        throw new Error(describeCredentialError(e));
      }
      await ctx.secrets.save({ applicationId, privateKeyPem: pem });
      ctx.onSecretsChanged();
      return secretsStatus();
    },
    'secrets:test': async () => {
      try {
        await ctx.client().getAspsps('ES');
        return { ok: true };
      } catch (e) {
        return { ok: false, error: describeCredentialError(e) };
      }
    },
    'secrets:clear': () => {
      ctx.secrets.clear();
      ctx.onSecretsChanged();
    },

    // Every country's banks: Enable Banking identifies a bank by name and country, and the
    // chooser lists the user's own country first.
    'banks:list': async () =>
      (await ctx.client().getAspsps()).map((a) => ({
        name: a.name,
        country: a.country,
        logo: a.logo ?? null,
        maxConsentDays: a.maximum_consent_validity ? Math.round(a.maximum_consent_validity / 86_400) : null,
        beta: !!a.beta,
      })),
    'connections:list': connectionsView,
    'link:start': ({ aspspName, country }) => ctx.links.start(aspspName, country),
    'link:complete': (input) => ctx.links.complete(input),
    'link:cancel': () => ctx.links.cancel(),
    'link:pending': () => ctx.links.pending(),
    'sync:now': async (opts) => {
      await ctx.scheduler.sync('present', opts?.connectionIds);
      return ctx.scheduler.getState();
    },
    'sync:state': () => ctx.scheduler.getState(),
    'updates:state': () => ctx.updates?.getState() ?? null,
    'updates:check': async () => (ctx.updates ? ctx.updates.check(true) : null),
    'updates:download': async () => (ctx.updates ? ctx.updates.download() : null),
    'updates:cancel': () => ctx.updates?.cancel(),
    // Not awaited: with a sync running, the restart waits for it, and its state says so.
    'updates:restart': () => {
      void ctx.updates?.restart();
      return ctx.updates?.getState() ?? null;
    },
    'updates:cancelRestart': () => ctx.updates?.cancelRestart(),
    'updates:skip': () => ctx.updates?.skip(),
    'syncLog:list': (limit) => listSyncLog(db, limit),
    'accounts:update': (id, patch) => updateAccount(db, id, patch),

    overview: (month) => overview(db, month, now()),
    'summary:monthly': (from, to) => monthlySummary(db, from, to),
    'categories:totals': (f) => categoryTotals(db, f),
    'categories:byMonth': (from, to) => categoryByMonth(db, from, to),
    'networth:series': (from, to) => netWorthSeries(db, from, to),

    'transactions:list': (f) => listTransactions(db, f),
    'transactions:setCategory': (id, categoryId) => setTransactionCategory(db, id, categoryId),
    'transactions:suggestRule': (id) => suggestRuleForTransaction(db, id),
    'transactions:categorizeAlways': (id, categoryId, spec) => {
      const { rule, affected } = categorizeAlways(db, id, categoryId, spec ?? undefined);
      return { ruleId: rule.id, affected };
    },
    'transactions:setTransfer': (id, value) => (value == null ? resetTransfer(db, id) : setTransfer(db, id, value)),
    'transactions:setNotes': (id, notes) => setTransactionNotes(db, id, notes),

    'rules:list': () => listRules(db),
    'rules:create': (r) => {
      createRule(db, r);
      applyRules(db, { scope: 'all' });
      return listRules(db);
    },
    'rules:update': (id, patch) => {
      updateRule(db, id, patch);
      applyRules(db, { scope: 'all' });
      return listRules(db);
    },
    'rules:delete': (id) => {
      deleteRule(db, id);
      applyRules(db, { scope: 'all' });
      return listRules(db);
    },
    'rules:reorder': (ids) => {
      reorderRules(db, ids);
      applyRules(db, { scope: 'all' });
      return listRules(db);
    },
    'rules:preview': (spec, categoryId) => previewRule(db, spec, categoryId),
    'rules:reapply': () => ({ changed: applyRules(db, { scope: 'all' }) }),
    'categories:list': () => listCategories(db),
    'categories:create': (c) => {
      createCategory(db, c);
      return listCategories(db);
    },
    'categories:update': (id, patch) => {
      updateCategory(db, id, patch);
      return listCategories(db);
    },
    'categories:delete': (id) => {
      deleteCategory(db, id);
      return listCategories(db);
    },

    'ownIbans:list': () => listOwnIbans(db),
    'ownIbans:add': (iban, label) => {
      addOwnIban(db, iban, label);
      return listOwnIbans(db);
    },
    'ownIbans:remove': (iban) => {
      removeOwnIban(db, iban);
      return listOwnIbans(db);
    },
    'ownerNames:get': () => getOwnerNames(db),
    'ownerNames:set': (names) => {
      setOwnerNames(db, names);
      return getOwnerNames(db);
    },

    'assets:list': () => listAssets(db),
    'assets:create': ({ name }) => {
      createAsset(db, { name });
      return listAssets(db);
    },
    'assets:update': (id, patch) => {
      updateAsset(db, id, patch);
      return listAssets(db);
    },
    'assets:delete': (id) => {
      deleteAsset(db, id);
      return listAssets(db);
    },
    'assets:lookup': async (input) => {
      const isin = parseIsin(input);
      if (!isin) throw new CodedError('errors.badIsin');
      const source = ctx.prices.source();
      if (!source) throw new CodedError('errors.prices.noKey');
      const listing = await source.find(isin);
      return { ...listing, priceEur: await ctx.prices.inEuros(listing) };
    },
    'assets:createInvestment': async (n) => {
      const a = createInvestment(db, n);
      // Its price history; if that fails, the reason is shown next to the investment.
      await ctx.prices.refresh({ assetId: a.id });
      return listAssets(db);
    },
    'assets:trades': (id) => listTrades(db, id),
    'assets:addTrade': (id, date, unitsMicro) => {
      addTrade(db, id, date, unitsMicro);
      return listAssets(db);
    },
    'assets:deleteTrade': (tradeId) => {
      deleteTrade(db, tradeId);
      return listAssets(db);
    },
    'assets:setPrice': async (id, date, price, currency) => {
      setManualPrice(db, id, date, price, currency);
      await ctx.prices.refreshRates();
      return listAssets(db);
    },
    'assets:history': () => investmentHistory(db),
    'prices:status': () => {
      const k = ctx.priceKeys.current();
      return { configured: !!k, maskedKey: k ? maskId(k.apiKey) : null, fromEnv: ctx.priceKeys.fromEnv(), strongEncryption: ctx.priceKeys.isStrong() };
    },
    'prices:setKey': async (apiKey) => {
      await ctx.prices.setKey(apiKey.trim());
    },
    'prices:clearKey': () => ctx.priceKeys.clear(),
    'prices:refresh': async (id) => {
      await ctx.prices.refresh({ force: true, assetId: id });
      return listAssets(db);
    },
    'data:import': () => ctx.importDatabase(),
    'data:openFolder': () => ctx.openDataFolder(),
    'backup:status': () => backupStatus(db, now()),
    'backup:export': async () => ((await ctx.exportBackup()) ? backupStatus(db, now()) : null),
    'transactions:exportCsv': (filter) => ctx.exportCsv(filter),
    'data:exportForAi': () => ctx.exportForAi(),
    'data:askAi': (chat) => ctx.askAi(chat),
    'assets:setValue': (id, date, amountCents) => {
      setAssetValue(db, id, date, amountCents);
      return listAssets(db);
    },
  };
}

/** Turns API failures during credential checks into actionable messages. */
export function describeCredentialError(e: unknown): string {
  if (e instanceof EnableBankingError) {
    if (e.status === 401 || e.status === 403) return i18n.t('errors.credentials.rejected');
    if (e.status === 0) return i18n.t('errors.credentials.offline');
    return i18n.t('errors.credentials.other', { detail: e.message });
  }
  return localize(e instanceof Error ? e.message : String(e));
}
