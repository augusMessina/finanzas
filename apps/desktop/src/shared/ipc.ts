import { AI_CHATS, type AiChat } from './ai-chats.ts';
import { isValidCallbackUrl } from './callback-url.ts';
/**
 * Typed IPC contract between the renderer and the main process.
 *
 * Every channel declares a zod schema for its arguments (validated in main, because the
 * renderer is untrusted) and its result type. The preload exposes one method per channel
 * on `window.api`, so the renderer calls e.g. `await api.overview('2026-11')`.
 *
 * Only plain data crosses the bridge. Secrets (the private key) never reach the renderer.
 */
import { z } from 'zod';
import type { ChannelName, EventName } from './channel-names.ts';
import { LANGUAGES, type LanguageSetting } from './i18n/languages.ts';
import type {
  AssetTrade,
  AssetWithValue,
  BackupStatus,
  Category,
  CategoryMonthCell,
  CategoryTotal,
  ConnectionSyncResult,
  InvestmentHistory,
  Listing,
  MonthSummary,
  NetWorthPoint,
  Overview,
  RuleSpec,
  RuleWithCategory,
  SyncLogEntry,
  TransactionRow,
} from '@finanzas/core';

const month = z.string().regex(/^\d{4}-\d{2}$/);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const id = z.number().int().positive();
const cents = z.number().int().safe();
/** ISO code, or an exchange's hundredths ("GBX"). */
const currency = z.string().regex(/^[A-Z]{3}$/);

const ruleSpec = z.object({
  field: z.enum(['description', 'counterparty', 'mcc', 'any']),
  matchType: z.enum(['contains', 'regex', 'equals']),
  pattern: z.string().min(1).max(500),
  direction: z.enum(['in', 'out']).nullable().optional(),
});

const transactionFilter = z
  .object({
    from: date.optional(),
    to: date.optional(),
    accountIds: z.array(z.string()).optional(),
    categoryIds: z.array(id.nullable()).optional(),
    search: z.string().max(200).optional(),
    minAmount: cents.nonnegative().optional(),
    maxAmount: cents.nonnegative().optional(),
    direction: z.enum(['in', 'out']).optional(),
    includeTransfers: z.boolean().optional(),
    onlyTransfers: z.boolean().optional(),
    status: z.enum(['BOOK', 'pending']).optional(),
    limit: z.number().int().min(1).max(10_000).optional(),
    offset: z.number().int().min(0).optional(),
  })
  .strict();

const categoryKind = z.enum(['expense', 'income', 'other', 'neutral']);

export const AUTO_SYNC_OPTIONS = [0, 3, 6, 12] as const;
export type Theme = 'system' | 'light' | 'dark';

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i);

/** Changes to the settings; also what a stored setting must look like to be used. */
export const appSettingsPatch = z
  .object({
    autoSyncHours: z.union([z.literal(0), z.literal(3), z.literal(6), z.literal(12)]).optional(),
    checkUpdates: z.boolean().optional(),
    callbackUrl: z.string().refine(isValidCallbackUrl, 'Invalid callback URL').nullable().optional(),
    aiChat: z.enum(AI_CHATS).nullable().optional(),
    aiIntroSeen: z.boolean().optional(),
    theme: z.enum(['system', 'light', 'dark']).optional(),
    language: z.enum(['system', ...LANGUAGES]).optional(),
  })
  .strict();

/** Argument schemas, one tuple per channel. */
export const channels = {
  // App and settings
  'app:info': z.tuple([]),
  'settings:get': z.tuple([]),
  'settings:update': z.tuple([appSettingsPatch]),

  // Enable Banking credentials (onboarding)
  'secrets:status': z.tuple([]),
  /** Opens a file dialog in main, reads and validates the PEM, tests the API, stores it encrypted. */
  'secrets:setup': z.tuple([z.object({ applicationId: z.string().uuid() }).strict()]),
  'secrets:test': z.tuple([]),
  'secrets:clear': z.tuple([]),

  // Banks, linking and sync
  'banks:list': z.tuple([]),
  'connections:list': z.tuple([]),
  'link:start': z.tuple([z.object({ aspspName: z.string().min(1).max(200), country: z.string().length(2) }).strict()]),
  /** Paste fallback: the redirect URL (or code) the browser ended on. */
  'link:complete': z.tuple([z.string().min(1).max(4000)]),
  'link:cancel': z.tuple([]),
  'link:pending': z.tuple([]),
  'sync:now': z.tuple([z.object({ connectionIds: z.array(z.string()).optional() }).strict().optional()]),
  'sync:state': z.tuple([]),
  'updates:state': z.tuple([]),
  'updates:check': z.tuple([]),
  'updates:download': z.tuple([]),
  'updates:cancel': z.tuple([]),
  'updates:restart': z.tuple([]),
  'updates:cancelRestart': z.tuple([]),
  'updates:skip': z.tuple([]),
  'syncLog:list': z.tuple([z.number().int().min(1).max(1000).optional()]),
  'accounts:update': z.tuple([
    z.string(),
    z.object({ displayName: z.string().max(100).nullable().optional(), includeInTotals: z.boolean().optional(), hidden: z.boolean().optional() }).strict(),
  ]),

  // Reports
  overview: z.tuple([month]),
  'summary:monthly': z.tuple([month, month]),
  'categories:totals': z.tuple([z.object({ from: date.optional(), to: date.optional(), side: z.enum(['spending', 'income', 'neutral']).optional() }).strict()]),
  'categories:byMonth': z.tuple([month, month]),
  'networth:series': z.tuple([month, month]),

  // Transactions
  'transactions:list': z.tuple([transactionFilter]),
  'transactions:setCategory': z.tuple([id, id.nullable()]),
  'transactions:suggestRule': z.tuple([id]),
  /** Set the category and create a rule ("always categorize like this"). */
  'transactions:categorizeAlways': z.tuple([id, id, ruleSpec.optional()]),
  'transactions:setTransfer': z.tuple([id, z.boolean().nullable()]),
  'transactions:setNotes': z.tuple([id, z.string().max(1000).nullable()]),

  // Rules and categories
  'rules:list': z.tuple([]),
  'rules:create': z.tuple([ruleSpec.extend({ categoryId: id, position: z.enum(['top', 'bottom']).optional() }).strict()]),
  'rules:update': z.tuple([id, ruleSpec.partial().extend({ categoryId: id.optional(), enabled: z.boolean().optional() }).strict()]),
  'rules:delete': z.tuple([id]),
  'rules:reorder': z.tuple([z.array(id)]),
  'rules:preview': z.tuple([ruleSpec, id.optional()]),
  'rules:reapply': z.tuple([]),
  'categories:list': z.tuple([]),
  'categories:create': z.tuple([z.object({ name: z.string().min(1).max(60), kind: categoryKind.optional(), color: hexColor.optional(), icon: z.string().max(40).optional() }).strict()]),
  'categories:update': z.tuple([id, z.object({ name: z.string().min(1).max(60), kind: categoryKind, color: hexColor, icon: z.string().max(40), sortOrder: z.number().int() }).partial().strict()]),
  'categories:delete': z.tuple([id]),

  // Transfer detection settings
  'ownIbans:list': z.tuple([]),
  'ownIbans:add': z.tuple([z.string().min(10).max(40), z.string().max(60).optional()]),
  'ownIbans:remove': z.tuple([z.string()]),
  'ownerNames:get': z.tuple([]),
  'ownerNames:set': z.tuple([z.array(z.string().max(100)).max(20)]),

  // Manual assets
  'assets:list': z.tuple([]),
  'assets:create': z.tuple([z.object({ name: z.string().min(1).max(100) }).strict()]),
  'assets:update': z.tuple([id, z.object({ name: z.string().min(1).max(100), includeInTotals: z.boolean(), archived: z.boolean() }).partial().strict()]),
  'assets:delete': z.tuple([id]),
  'assets:setValue': z.tuple([id, date, cents]),

  // Investments: units × price
  /** Finds an ISIN at the price source (spends one of the user's daily requests). */
  'assets:lookup': z.tuple([z.string().max(40)]),
  'assets:createInvestment': z.tuple([
    z
      .object({
        name: z.string().min(1).max(100),
        isin: z.string().max(40),
        symbol: z.string().max(60).nullable().optional(),
        currency: currency.optional(),
        date,
        unitsMicro: cents.positive(),
        price: z.object({ date, price: z.number().positive() }).strict().nullable().optional(),
      })
      .strict(),
  ]),
  'assets:trades': z.tuple([id]),
  /** Millionths of a unit; negative for a sale. */
  'assets:addTrade': z.tuple([id, date, cents]),
  'assets:deleteTrade': z.tuple([id]),
  'assets:setPrice': z.tuple([id, date, z.number().positive(), currency.optional()]),
  /** Daily prices in euros and trades of every investment, for the graphs. */
  'assets:history': z.tuple([]),
  'prices:status': z.tuple([]),
  /** Checks the key and stores it encrypted; it never comes back to the renderer. */
  'prices:setKey': z.tuple([z.string().trim().min(5).max(200)]),
  'prices:clearKey': z.tuple([]),
  'prices:refresh': z.tuple([id.optional()]),

  // Data
  /** Pick a Finanzas database file (e.g. from another computer), confirm, replace, restart. */
  'data:import': z.tuple([]),
  'data:openFolder': z.tuple([]),
  'backup:status': z.tuple([]),
  /** Save dialog + consistent copy of the live database. */
  'backup:export': z.tuple([]),
  /** Save dialog + CSV of the transactions matching the filter (paging ignored). */
  'transactions:exportCsv': z.tuple([transactionFilter]),
  /** Save dialog + Markdown summary and transactions to paste into an AI chat. */
  'data:exportForAi': z.tuple([]),
  /** Same report copied to the clipboard, then that chat opened in the browser (null: copy only). */
  'data:askAi': z.tuple([z.enum(AI_CHATS).nullable()]),
} as const;

export type Channel = keyof typeof channels;
export type ChannelArgs<C extends Channel> = z.infer<(typeof channels)[C]>;

export interface AppInfo {
  version: string;
  platform: NodeJS.Platform;
  dataPath: string;
  dev: boolean;
  /** OS preferred languages, most preferred first (e.g. ["fr-BE", "en-US"]). */
  systemLanguages: string[];
  /** OS regional format (e.g. "fr-BE"), for numbers and dates. */
  systemLocale: string;
}

export interface AppSettings {
  autoSyncHours: (typeof AUTO_SYNC_OPTIONS)[number];
  theme: Theme;
  language: LanguageSetting;
  /** Ask GitHub for new versions (on start and every 12 h). */
  checkUpdates: boolean;
  /** A self-hosted bank callback page; null uses DEFAULT_CALLBACK_URL. */
  callbackUrl: string | null;
  /** The chat "Ask …" opens, remembered from the last choice; null until the user picks one. */
  aiChat: AiChat | null;
  /** The one-time "copy, then paste in the chat" explanation has been shown. */
  aiIntroSeen: boolean;
}

/** New versions (see main/updates.ts). */
export interface UpdateState {
  status: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'installing' | 'opened' | 'error';
  /** From "Check now" in Settings (shows "up to date" and errors); background checks stay quiet. */
  manual?: boolean;
  version?: string;
  notesUrl?: string;
  /** How the update installs: the app does it all (installer, appimage) or opens the file (open). */
  kind?: 'installer' | 'appimage' | 'open';
  /** 0–1 while downloading. */
  progress?: number;
  /** Size of the download, for "12.3 of 96.2 MB". */
  totalBytes?: number;
  /** "installing" held until the running sync ends. */
  waiting?: boolean;
  /** The user chose "Not now" for this version. */
  skipped?: boolean;
  error?: string;
  checkedAt?: string;
}

export interface SecretsStatus {
  configured: boolean;
  /** Masked, e.g. "1234…00ef". */
  applicationId: string | null;
  /** False on Linux without a keyring: secrets would only be obfuscated. */
  strongEncryption: boolean;
}

export interface BankOption {
  name: string;
  country: string;
  logo: string | null;
  maxConsentDays: number | null;
  beta: boolean;
}

export interface AccountView {
  id: string;
  name: string | null;
  displayName: string | null;
  ibanMasked: string | null;
  currency: string;
  balanceCents: number | null;
  balanceType: string | null;
  balanceAt: string | null;
  includeInTotals: boolean;
  hidden: boolean;
  linked: boolean;
}

export interface ConnectionView {
  id: string;
  aspspName: string;
  aspspCountry: string;
  status: string;
  validUntil: string | null;
  daysLeft: number | null;
  lastSyncAt: string | null;
  lastSuccessfulSyncAt: string | null;
  backoffUntil: string | null;
  lastError: string | null;
  accounts: AccountView[];
}

export interface PendingLinkView {
  aspspName: string;
  startedAt: string;
}

export interface LinkResult {
  connectionId: string;
  aspspName: string;
  reconnected: boolean;
  accounts: { name: string | null; ibanMasked: string | null }[];
  /** Result of the immediate full-history sync. */
  sync: ConnectionSyncResult | null;
}

export interface SyncState {
  running: boolean;
  startedAt: string | null;
  lastFinishedAt: string | null;
  lastResults: ConnectionSyncResult[];
  nextAutoSyncAt: string | null;
}

export interface RulePreview {
  /** How many non-manual transactions the rule would match. */
  matches: number;
  /** Of those, how many would change category if it were first. */
  wouldChange: number;
  sample: { id: number; date: string; description: string; amountCents: number }[];
}

/** Result type of each channel. */
export interface ChannelResults {
  'app:info': AppInfo;
  'settings:get': AppSettings;
  'settings:update': AppSettings;
  'secrets:status': SecretsStatus;
  'secrets:setup': SecretsStatus | null;
  'secrets:test': { ok: boolean; error?: string };
  'secrets:clear': void;
  'banks:list': BankOption[];
  'connections:list': ConnectionView[];
  'link:start': PendingLinkView;
  'link:complete': LinkResult;
  'link:cancel': void;
  'link:pending': PendingLinkView | null;
  'sync:now': SyncState;
  'sync:state': SyncState;
  /** null when this build has no update source configured. */
  'updates:state': UpdateState | null;
  'updates:check': UpdateState | null;
  'updates:download': UpdateState | null;
  'updates:cancel': void;
  'updates:restart': UpdateState | null;
  'updates:cancelRestart': void;
  'updates:skip': void;
  'syncLog:list': (SyncLogEntry & { aspspName: string | null; accountName: string | null })[];
  'accounts:update': void;
  overview: Overview;
  'summary:monthly': MonthSummary[];
  'categories:totals': CategoryTotal[];
  'categories:byMonth': CategoryMonthCell[];
  'networth:series': NetWorthPoint[];
  'transactions:list': { rows: TransactionRow[]; total: number; sumCents: number };
  'transactions:setCategory': void;
  'transactions:suggestRule': RuleSpec;
  'transactions:categorizeAlways': { ruleId: number; affected: number };
  'transactions:setTransfer': void;
  'transactions:setNotes': void;
  'rules:list': RuleWithCategory[];
  'rules:create': RuleWithCategory[];
  'rules:update': RuleWithCategory[];
  'rules:delete': RuleWithCategory[];
  'rules:reorder': RuleWithCategory[];
  'rules:preview': RulePreview;
  'rules:reapply': { changed: number };
  'categories:list': Category[];
  'categories:create': Category[];
  'categories:update': Category[];
  'categories:delete': Category[];
  'ownIbans:list': { iban: string; label: string | null }[];
  'ownIbans:add': { iban: string; label: string | null }[];
  'ownIbans:remove': { iban: string; label: string | null }[];
  'ownerNames:get': { detected: string[]; configured: string[] };
  'ownerNames:set': { detected: string[]; configured: string[] };
  'assets:list': AssetWithValue[];
  'assets:create': AssetWithValue[];
  'assets:update': AssetWithValue[];
  'assets:delete': AssetWithValue[];
  'assets:setValue': AssetWithValue[];
  /** `priceEur`: the same price in euros; null if it couldn't be converted. */
  'assets:lookup': Listing & { priceEur: number | null };
  'assets:createInvestment': AssetWithValue[];
  'assets:trades': AssetTrade[];
  'assets:addTrade': AssetWithValue[];
  'assets:deleteTrade': AssetWithValue[];
  'assets:setPrice': AssetWithValue[];
  'assets:history': InvestmentHistory[];
  /** `maskedKey`: "1234…cdef". `fromEnv`: set by EODHD_API_KEY, so it can't be changed in the app. */
  'prices:status': { configured: boolean; maskedKey: string | null; fromEnv: boolean; strongEncryption: boolean };
  'prices:setKey': void;
  'prices:clearKey': void;
  'prices:refresh': AssetWithValue[];
  /** null when cancelled; otherwise the app restarts right after returning. */
  'data:import': { transactions: number; accounts: number } | null;
  'data:openFolder': void;
  'backup:status': BackupStatus;
  /** null when cancelled. */
  'backup:export': BackupStatus | null;
  'transactions:exportCsv': { count: number; path: string } | null;
  'data:exportForAi': { count: number; path: string } | null;
  'data:askAi': { count: number };
}

// Compile-time check: every channel has a result type and vice versa.
type _Exhaustive = [Exclude<Channel, keyof ChannelResults>, Exclude<keyof ChannelResults, Channel>] extends [never, never] ? true : never;
export const _exhaustive: _Exhaustive = true;

/** What the renderer sees on `window.api`. */
export type Api = {
  [C in Channel]: (...args: ChannelArgs<C>) => Promise<ChannelResults[C]>;
} & {
  /** Subscribe to main-process events; returns an unsubscribe function. */
  on<E extends keyof Events>(event: E, listener: (payload: Events[E]) => void): () => void;
};

/** Events pushed from main to the renderer. */
export interface Events {
  'sync:state': SyncState;
  /** A deep link or paste completed a bank link. */
  'link:completed': LinkResult;
  'link:failed': { message: string };
  /** Data changed outside the renderer's own calls (sync, link): refetch queries. */
  'data:changed': { reason: 'sync' | 'link' | 'prices' };
  'updates:state': UpdateState;
}

// The name lists live in channel-names.ts (no zod) for the sandboxed preload. Keep them in sync:
type _SameChannels = [Exclude<Channel, ChannelName>, Exclude<ChannelName, Channel>] extends [never, never] ? true : never;
type _SameEvents = [Exclude<keyof Events, EventName>, Exclude<EventName, keyof Events>] extends [never, never] ? true : never;
export const _namesInSync: [_SameChannels, _SameEvents] = [true, true];

/** Wire format: handlers never throw across IPC (Electron mangles error messages). */
export type IpcResponse<T> = { ok: true; data: T } | { ok: false; error: string };
