import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/**
 * All money is stored as integer cents. Signed amounts: negative = money out (DBIT),
 * positive = money in (CRDT). Dates are ISO `YYYY-MM-DD` strings, timestamps are ISO 8601.
 */

const createdAt = () =>
  text('created_at')
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);

/** A link to one bank (ASPSP). Reconnecting replaces the session on the same row. */
export const connections = sqliteTable(
  'connections',
  {
    id: text('id').primaryKey(),
    aspspName: text('aspsp_name').notNull(),
    aspspCountry: text('aspsp_country').notNull(),
    psuType: text('psu_type').notNull().default('personal'),
    sessionId: text('session_id'),
    /** active | expired | revoked | error */
    status: text('status').notNull().default('active'),
    /** Consent expiry (ISO timestamp). */
    validUntil: text('valid_until'),
    /** JSON array of PSU headers the bank requires when the user is "present". */
    requiredPsuHeaders: text('required_psu_headers', { mode: 'json' }).$type<string[]>(),
    /** Don't contact this bank before this time (rate limit / bank errors). */
    backoffUntil: text('backoff_until'),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    lastSyncAt: text('last_sync_at'),
    lastSuccessfulSyncAt: text('last_successful_sync_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('connections_aspsp_idx').on(t.aspspName, t.aspspCountry, t.psuType)],
);

/**
 * Our own stable account identity. Enable Banking `uid`s are only valid for one session,
 * so we match accounts across reconnects by identification hash or IBAN.
 */
export const accounts = sqliteTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    connectionId: text('connection_id').references(() => connections.id, {
      onDelete: 'set null',
    }),
    /** Current Enable Banking account uid (null when the session is gone). */
    uid: text('uid'),
    identificationHashes: text('identification_hashes', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    iban: text('iban'),
    name: text('name'),
    /** User-chosen label; falls back to `name`. */
    displayName: text('display_name'),
    currency: text('currency').notNull().default('EUR'),
    cashAccountType: text('cash_account_type'),
    product: text('product'),
    includeInTotals: integer('include_in_totals', { mode: 'boolean' }).notNull().default(true),
    hidden: integer('hidden', { mode: 'boolean' }).notNull().default(false),
    balanceCents: integer('balance_cents'),
    balanceType: text('balance_type'),
    balanceAt: text('balance_at'),
    /** Set after (re)linking: the next sync asks for the longest history the bank allows. */
    needsFullHistory: integer('needs_full_history', { mode: 'boolean' }).notNull().default(true),
    lastSuccessfulSyncAt: text('last_successful_sync_at'),
    createdAt: createdAt(),
  },
  (t) => [index('accounts_iban_idx').on(t.iban)],
);

export const categories = sqliteTable('categories', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull().unique(),
  /**
   * expense: amounts net into spending (refunds reduce it).
   * income: amounts net into income.
   * other: by sign (in → income, out → spending).
   * neutral: neither (money held for someone else and paid back).
   */
  kind: text('kind').notNull().default('expense'),
  color: text('color'),
  icon: text('icon'),
  sortOrder: integer('sort_order').notNull().default(0),
  /** Which default category this row was seeded as (see categorize/seed.ts); null for the user's own. */
  seedKey: text('seed_key').unique(),
});

export const transactions = sqliteTable(
  'transactions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    /** Stable per-account dedupe key, see sync/dedupe.ts. */
    dedupeKey: text('dedupe_key').notNull(),
    entryReference: text('entry_reference'),
    /** Informational only: Enable Banking says it may change between fetches. */
    transactionId: text('transaction_id'),
    /** BOOK | PDNG | HOLD | ... */
    status: text('status').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull(),
    /** Best available date (booking → value → transaction date). Used for reporting. */
    date: text('date').notNull(),
    bookingDate: text('booking_date'),
    valueDate: text('value_date'),
    transactionDate: text('transaction_date'),
    description: text('description').notNull().default(''),
    normalizedDescription: text('normalized_description').notNull().default(''),
    counterpartyName: text('counterparty_name'),
    counterpartyIban: text('counterparty_iban'),
    mcc: text('mcc'),
    bankTransactionCode: text('bank_transaction_code'),
    balanceAfterCents: integer('balance_after_cents'),
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    /** rule | manual | null */
    categorySource: text('category_source'),
    isTransfer: integer('is_transfer', { mode: 'boolean' }).notNull().default(false),
    /** auto | manual | null. Manual overrides survive re-detection. */
    transferSource: text('transfer_source'),
    transferPairId: integer('transfer_pair_id'),
    notes: text('notes'),
    raw: text('raw', { mode: 'json' }).notNull(),
    firstSeenAt: createdAt(),
    updatedAt: text('updated_at')
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  },
  (t) => [
    uniqueIndex('transactions_account_dedupe_idx').on(t.accountId, t.dedupeKey),
    index('transactions_date_idx').on(t.date),
    index('transactions_account_date_idx').on(t.accountId, t.date),
    index('transactions_category_idx').on(t.categoryId),
    // Reversal matching and transfer pairing look up "same account, given amount".
    index('transactions_account_amount_idx').on(t.accountId, t.amountCents),
  ],
);

/** One balance per account per day, for net worth over time. */
export const balanceSnapshots = sqliteTable(
  'balance_snapshots',
  {
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    amountCents: integer('amount_cents').notNull(),
    balanceType: text('balance_type'),
    /** bank | derived | manual */
    source: text('source').notNull().default('bank'),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.date] })],
);

export const rules = sqliteTable('rules', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  /** Lower runs first. */
  priority: integer('priority').notNull(),
  /** description | counterparty | mcc | any */
  field: text('field').notNull(),
  /** contains | regex | equals. Matched against normalized text (lowercase, no accents). */
  matchType: text('match_type').notNull(),
  pattern: text('pattern').notNull(),
  /** in | out | null (both). */
  direction: text('direction'),
  categoryId: integer('category_id')
    .notNull()
    .references(() => categories.id, { onDelete: 'cascade' }),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  createdAt: createdAt(),
});

/**
 * Things worth money that no bank reports. Without an ISIN: valued by hand (assetValuations).
 * With one, it's an investment: units held (assetTrades) × price (assetPrices).
 */
export const manualAssets = sqliteTable('manual_assets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  isin: text('isin'),
  /** The price source's id for the listing used, e.g. "IE00B03HD191.EUFUND". Null until looked up. */
  priceSymbol: text('price_symbol'),
  /** Last time the price source answered (ISO), and what went wrong that time (a coded message). */
  priceCheckedAt: text('price_checked_at'),
  priceError: text('price_error'),
  currency: text('currency').notNull().default('EUR'),
  includeInTotals: integer('include_in_totals', { mode: 'boolean' }).notNull().default(true),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  createdAt: createdAt(),
});

export const assetValuations = sqliteTable(
  'asset_valuations',
  {
    assetId: integer('asset_id')
      .notNull()
      .references(() => manualAssets.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    amountCents: integer('amount_cents').notNull(),
  },
  (t) => [primaryKey({ columns: [t.assetId, t.date] })],
);

/** Purchases (positive) and sales (negative) of an investment, in millionths of a unit. */
export const assetTrades = sqliteTable(
  'asset_trades',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    assetId: integer('asset_id')
      .notNull()
      .references(() => manualAssets.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    unitsMicro: integer('units_micro').notNull(),
  },
  (t) => [index('asset_trades_asset_date').on(t.assetId, t.date)],
);

/** Price of one unit of an investment, in the currency it's quoted in (incl. "GBX": pence). */
export const assetPrices = sqliteTable(
  'asset_prices',
  {
    assetId: integer('asset_id')
      .notNull()
      .references(() => manualAssets.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    price: real('price').notNull(),
    currency: text('currency').notNull().default('EUR'),
    /** Typed in by the user: the price source doesn't overwrite it. */
    manual: integer('manual', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.assetId, t.date] })],
);

/** Daily exchange rates (European Central Bank): how much of the currency one euro buys. */
export const fxRates = sqliteTable(
  'fx_rates',
  {
    currency: text('currency').notNull(),
    date: text('date').notNull(),
    rate: real('rate').notNull(),
  },
  (t) => [primaryKey({ columns: [t.currency, t.date] })],
);

/** IBANs that belong to the user but may not be linked (used for transfer detection). */
export const ownIbans = sqliteTable('own_ibans', {
  iban: text('iban').primaryKey(),
  label: text('label'),
});

export const syncLog = sqliteTable(
  'sync_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at'),
    connectionId: text('connection_id'),
    accountId: text('account_id'),
    /** present | background */
    mode: text('mode').notNull(),
    /** ok | error | skipped */
    status: text('status').notNull(),
    newCount: integer('new_count').notNull().default(0),
    updatedCount: integer('updated_count').notNull().default(0),
    pendingCount: integer('pending_count').notNull().default(0),
    dateFrom: text('date_from'),
    dateTo: text('date_to'),
    errorCode: text('error_code'),
    message: text('message'),
  },
  (t) => [index('sync_log_started_idx').on(t.startedAt)],
);

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }),
});

export type Connection = typeof connections.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type Transaction = typeof transactions.$inferSelect;
export type NewTransaction = typeof transactions.$inferInsert;
export type Category = typeof categories.$inferSelect;
export type Rule = typeof rules.$inferSelect;
export type SyncLogEntry = typeof syncLog.$inferSelect;
export type ManualAsset = typeof manualAssets.$inferSelect;
export type AssetTrade = typeof assetTrades.$inferSelect;
