import { and, eq, gte, inArray, isNull, like, lt, ne, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import {
  accounts,
  balanceSnapshots,
  connections,
  syncLog,
  transactions,
  type Account,
  type Connection,
  type Transaction,
} from '../db/schema.ts';
import type { AccountDataApi } from '../enablebanking/client.ts';
import { EnableBankingError } from '../enablebanking/errors.ts';
import type { FetchStrategy, PsuHeaders, TransactionsQuery } from '../enablebanking/types.ts';
import { applyRules } from '../categorize/service.ts';
import { detectTransfers } from '../transfers/detect.ts';
import { addDays, daysBetween, localDate, utcDate } from '../util/dates.ts';
import { pickBalance } from './balances.ts';
import { assignDedupeKeys, mapTransaction, type KeyedTransaction, type MappedTransaction } from './normalize.ts';
import { coded } from '../util/coded.ts';

/** Re-fetch this many days before the last successful sync to catch late bookings. */
export const OVERLAP_DAYS = 7;
/** Many banks allow ~4 unattended fetches per day; stay under it. */
export const BACKGROUND_FETCHES_PER_DAY = 3;
/** Enable Banking's recommendation after ASPSP_RATE_LIMIT_EXCEEDED. */
export const RATE_LIMIT_BACKOFF_HOURS = 6;
/** Backoff schedule for repeated bank errors (Enable Banking FAQ). */
export const ERROR_BACKOFF_MINUTES = [1, 60, 120, 240];
/** Pending items older than this are dropped even if outside the fetch window. */
const STALE_PENDING_DAYS = 30;
/** How far apart a pending and its booked version may be dated. */
const PENDING_MATCH_DAYS = 5;

const BOOKED_STATUSES = new Set(['BOOK']);
const PENDING_STATUSES = new Set(['PDNG', 'HOLD', 'OTHR']);

export type SyncMode = 'present' | 'background';

export interface SyncOptions {
  /** `present`: user-initiated (app start, "Sync now"); `background`: scheduled. */
  mode: SyncMode;
  /** Sent only in `present` mode and only if they cover the bank's required headers. */
  psuHeaders?: PsuHeaders;
  now?: Date;
  /** Restrict to these connections. */
  connectionIds?: string[];
  /** Ignore backoff and the background daily limit. */
  force?: boolean;
  /** Categorize new transactions and re-detect transfers afterwards. Default true. */
  postProcess?: boolean;
}

export interface AccountSyncResult {
  accountId: string;
  accountName: string | null;
  status: 'ok' | 'error' | 'skipped';
  newCount: number;
  updatedCount: number;
  pendingCount: number;
  dateFrom?: string;
  dateTo?: string;
  strategy?: FetchStrategy;
  message?: string;
  errorCode?: string;
}

export interface ConnectionSyncResult {
  connectionId: string;
  aspspName: string;
  status: 'ok' | 'error' | 'skipped' | 'expired';
  message?: string;
  accounts: AccountSyncResult[];
}

/** Syncs every active connection. Connections run in parallel and fail independently. */
export async function syncAll(db: Db, api: AccountDataApi, opts: SyncOptions): Promise<ConnectionSyncResult[]> {
  const now = opts.now ?? new Date();
  let conns = db.select().from(connections).all();
  if (opts.connectionIds) conns = conns.filter((c) => opts.connectionIds!.includes(c.id));
  const results = await Promise.all(conns.map((c) => syncConnection(db, api, c, { ...opts, now })));
  if (opts.postProcess !== false) postSync(db);
  return results;
}

/** Runs after every sync: rules on never-categorized rows, then transfer detection over everything. */
export function postSync(db: Db): { categorized: number; transfers: number } {
  mergeReferencelessDuplicates(db);
  const categorized = applyRules(db, { scope: 'uncategorized' });
  const t = detectTransfers(db);
  return { categorized, transfers: t.pairs.length * 2 + t.singles.length };
}

export async function syncConnection(
  db: Db,
  api: AccountDataApi,
  conn: Connection,
  opts: SyncOptions & { now: Date },
): Promise<ConnectionSyncResult> {
  const { now } = opts;
  const base = { connectionId: conn.id, aspspName: conn.aspspName };

  if (conn.status !== 'active' || !conn.sessionId) {
    return { ...base, status: 'skipped', message: coded('syncMsg.connectionExpired'), accounts: [] };
  }
  if (conn.validUntil && new Date(conn.validUntil) <= now) {
    markConnection(db, conn.id, { status: 'expired' });
    return { ...base, status: 'expired', message: coded('syncMsg.consentExpired'), accounts: [] };
  }
  if (!opts.force && conn.backoffUntil && new Date(conn.backoffUntil) > now) {
    return { ...base, status: 'skipped', message: coded('syncMsg.paused', { until: conn.backoffUntil }), accounts: [] };
  }

  const psuHeaders = opts.mode === 'present' ? usablePsuHeaders(opts.psuHeaders, conn.requiredPsuHeaders ?? []) : undefined;
  const accs = db
    .select()
    .from(accounts)
    .where(and(eq(accounts.connectionId, conn.id), sql`${accounts.uid} is not null`))
    .all();

  const results: AccountSyncResult[] = [];
  let failure: EnableBankingError | Error | undefined;

  for (const acc of accs) {
    const startedAt = now.toISOString();
    // Without PSU headers the request counts against the bank's unattended limit.
    if (!psuHeaders && !opts.force && backgroundFetchesLast24h(db, acc.id, now) >= BACKGROUND_FETCHES_PER_DAY) {
      const r: AccountSyncResult = {
        accountId: acc.id,
        accountName: acc.displayName ?? acc.name,
        status: 'skipped',
        newCount: 0,
        updatedCount: 0,
        pendingCount: 0,
        message: coded('syncMsg.dailyLimit'),
      };
      results.push(r);
      writeLog(db, conn.id, r, psuHeaders ? 'present' : 'background', startedAt);
      continue;
    }

    try {
      const r = await syncAccount(db, api, acc, psuHeaders, now);
      results.push(r);
      writeLog(db, conn.id, r, psuHeaders ? 'present' : 'background', startedAt);
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      const ebErr = err instanceof EnableBankingError ? err : undefined;
      const r: AccountSyncResult = {
        accountId: acc.id,
        accountName: acc.displayName ?? acc.name,
        status: 'error',
        newCount: 0,
        updatedCount: 0,
        pendingCount: 0,
        message: err.message,
        errorCode: ebErr?.code,
      };
      results.push(r);
      writeLog(db, conn.id, r, psuHeaders ? 'present' : 'background', startedAt);
      failure = err;
      // Bank-wide problems: stop hammering this bank; other banks continue independently.
      if (ebErr && (ebErr.isSessionDead || ebErr.isRateLimit)) break;
    }
  }

  const nowIso = now.toISOString();
  if (!failure) {
    markConnection(db, conn.id, {
      lastSyncAt: nowIso,
      lastSuccessfulSyncAt: accs.length ? nowIso : conn.lastSuccessfulSyncAt,
      consecutiveFailures: 0,
      backoffUntil: null,
    });
    return { ...base, status: 'ok', accounts: results };
  }

  const ebErr = failure instanceof EnableBankingError ? failure : undefined;
  if (ebErr?.isSessionDead) {
    markConnection(db, conn.id, { status: 'expired', lastSyncAt: nowIso });
    return { ...base, status: 'expired', message: coded('syncMsg.sessionInvalid'), accounts: results };
  }
  const failures = conn.consecutiveFailures + 1;
  const backoffMs = ebErr?.isRateLimit
    ? RATE_LIMIT_BACKOFF_HOURS * 3_600_000
    : ERROR_BACKOFF_MINUTES[Math.min(failures - 1, ERROR_BACKOFF_MINUTES.length - 1)]! * 60_000;
  markConnection(db, conn.id, {
    lastSyncAt: nowIso,
    consecutiveFailures: failures,
    backoffUntil: new Date(now.getTime() + backoffMs).toISOString(),
  });
  return { ...base, status: 'error', message: failure.message, accounts: results };
}

/** Fetches transactions and balance for one account and stores them. */
export async function syncAccount(
  db: Db,
  api: AccountDataApi,
  acc: Account,
  psuHeaders: PsuHeaders | undefined,
  now: Date,
): Promise<AccountSyncResult> {
  if (!acc.uid) throw new Error('Account has no active uid');
  const today = utcDate(now);

  let query: TransactionsQuery;
  const fullHistory = acc.needsFullHistory || !acc.lastSuccessfulSyncAt;
  if (fullHistory) {
    // No date_from: some banks (CaixaBank) reject a start date before the account existed with
    // ASPSP_ERROR. Without it, "longest" returns everything the bank offers.
    query = { strategy: 'longest' };
  } else {
    const from = addDays(new Date(acc.lastSuccessfulSyncAt!), -OVERLAP_DAYS);
    query = { strategy: 'default', date_from: utcDate(from), date_to: today };
  }

  let raw;
  try {
    raw = await api.getAllTransactions(acc.uid, query, psuHeaders);
  } catch (e) {
    // Last sync too long ago for the bank (often 90 days without fresh SCA): take what we can.
    if (e instanceof EnableBankingError && e.isWrongPeriod && query.strategy === 'default') {
      query = { strategy: 'default', date_from: utcDate(addDays(now, -89)), date_to: today };
      raw = await api.getAllTransactions(acc.uid, query, psuHeaders);
    } else {
      throw e;
    }
  }

  const mapped: MappedTransaction[] = [];
  let skipped = 0;
  for (const t of raw) {
    if (!BOOKED_STATUSES.has(t.status) && !PENDING_STATUSES.has(t.status)) continue;
    try {
      mapped.push(mapTransaction(t));
    } catch {
      skipped++;
    }
  }
  const keyed = assignDedupeKeys(acc.id, mapped);

  // Window start for replacing pending items: the earliest date we asked for (or got).
  const earliest = keyed.reduce((m, t) => (t.date < m ? t.date : m), query.date_from ?? today);
  const counts = applyTransactions(db, acc.id, keyed, earliest, now);

  const balances = await api.getBalances(acc.uid, psuHeaders);
  const picked = pickBalance(balances, acc.currency);
  db.transaction((tx) => {
    if (picked) {
      tx.update(accounts)
        .set({ balanceCents: picked.amountCents, balanceType: picked.balanceType, balanceAt: now.toISOString() })
        .where(eq(accounts.id, acc.id))
        .run();
      tx.insert(balanceSnapshots)
        .values({ accountId: acc.id, date: localDate(now), amountCents: picked.amountCents, balanceType: picked.balanceType, source: 'bank' })
        .onConflictDoUpdate({
          target: [balanceSnapshots.accountId, balanceSnapshots.date],
          set: { amountCents: picked.amountCents, balanceType: picked.balanceType, source: 'bank' },
        })
        .run();
    }
    tx.update(accounts)
      .set({ lastSuccessfulSyncAt: now.toISOString(), needsFullHistory: false })
      .where(eq(accounts.id, acc.id))
      .run();
  });

  return {
    accountId: acc.id,
    accountName: acc.displayName ?? acc.name,
    status: 'ok',
    ...counts,
    dateFrom: query.date_from,
    dateTo: query.date_to ?? today,
    strategy: query.strategy,
    message: skipped ? coded('syncMsg.unreadableSkipped', { count: skipped }) : undefined,
  };
}

/**
 * Stores fetched transactions for one account atomically.
 *
 * Booked items are upserted by dedupe key (bank fields refreshed, user fields kept).
 * Pending items are replaced wholesale within the fetched window, because banks rarely give
 * them a stable id. User edits on a pending item carry over to its replacement (same key) or to
 * the booked item it turned into (same amount, close date).
 */
export function applyTransactions(
  db: Db,
  accountId: string,
  keyed: KeyedTransaction[],
  windowFrom: string,
  now: Date,
): { newCount: number; updatedCount: number; pendingCount: number } {
  const booked = keyed.filter((t) => BOOKED_STATUSES.has(t.status));
  const pending = keyed.filter((t) => !BOOKED_STATUSES.has(t.status));
  const staleBefore = utcDate(addDays(now, -STALE_PENDING_DAYS));
  const nowIso = now.toISOString();

  return db.transaction((tx) => {
    const pendingWhere = and(
      eq(transactions.accountId, accountId),
      ne(transactions.status, 'BOOK'),
      or(gte(transactions.date, windowFrom), lt(transactions.date, staleBefore)),
    );
    const oldPending = tx.select().from(transactions).where(pendingWhere).all();
    tx.delete(transactions).where(pendingWhere).run();
    const oldPendingByKey = new Map(oldPending.map((p) => [p.dedupeKey, p]));
    const userEdited = oldPending.filter(hasUserEdits);
    const usedEdits = new Set<number>();

    const existingKeys = new Set<string>();
    const keys = booked.map((t) => t.dedupeKey);
    for (let i = 0; i < keys.length; i += 500) {
      const chunk = keys.slice(i, i + 500);
      for (const r of tx
        .select({ k: transactions.dedupeKey })
        .from(transactions)
        .where(and(eq(transactions.accountId, accountId), inArray(transactions.dedupeKey, chunk)))
        .all()) {
        existingKeys.add(r.k);
      }
    }

    // Some banks (Openbank) send same-day bookings without entry_reference and the same item with
    // one from the next day on. Such a row is adopted by its referenced version instead of
    // duplicated, unless the bank still sends the reference-less copy in this batch.
    const batchKeys = new Set(keyed.map((t) => t.dedupeKey));
    const newErDates = [
      ...new Set(booked.filter((t) => t.dedupeKey.startsWith('er:') && !existingKeys.has(t.dedupeKey)).map((t) => t.date)),
    ];
    const refless = newErDates.length
      ? tx
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.accountId, accountId),
              eq(transactions.status, 'BOOK'),
              isNull(transactions.entryReference),
              like(transactions.dedupeKey, 'h:%'),
              inArray(transactions.date, newErDates),
            ),
          )
          .all()
          .filter((r) => !batchKeys.has(r.dedupeKey))
      : [];
    const adopted = new Set<number>();

    let newCount = 0;
    let updatedCount = 0;
    for (const t of booked) {
      const bankFields = bankFieldsOf(t, nowIso);
      const orphan =
        !existingKeys.has(t.dedupeKey) && t.dedupeKey.startsWith('er:')
          ? refless.find((r) => !adopted.has(r.id) && sameMovement(r, t))
          : undefined;
      if (orphan) {
        adopted.add(orphan.id);
        tx.update(transactions)
          .set({ dedupeKey: t.dedupeKey, ...bankFields })
          .where(eq(transactions.id, orphan.id))
          .run();
        existingKeys.add(t.dedupeKey);
        updatedCount++;
      } else if (existingKeys.has(t.dedupeKey)) {
        tx.update(transactions)
          .set(bankFields)
          .where(and(eq(transactions.accountId, accountId), eq(transactions.dedupeKey, t.dedupeKey)))
          .run();
        updatedCount++;
      } else {
        const source = userEdited.find(
          (p) =>
            !usedEdits.has(p.id) &&
            p.amountCents === t.amountCents &&
            Math.abs(daysBetween(new Date(p.date), new Date(t.date))) <= PENDING_MATCH_DAYS,
        );
        if (source) usedEdits.add(source.id);
        tx.insert(transactions)
          .values({ accountId, dedupeKey: t.dedupeKey, ...bankFields, ...(source ? userFieldsOf(source) : {}) })
          .run();
        existingKeys.add(t.dedupeKey);
        newCount++;
      }
    }

    let pendingCount = 0;
    for (const t of pending) {
      const prev = oldPendingByKey.get(t.dedupeKey);
      const userFields = prev && !usedEdits.has(prev.id) ? userFieldsOf(prev) : {};
      tx.insert(transactions)
        .values({ accountId, dedupeKey: t.dedupeKey, ...bankFieldsOf(t, nowIso), ...userFields })
        .onConflictDoUpdate({
          target: [transactions.accountId, transactions.dedupeKey],
          set: bankFieldsOf(t, nowIso),
        })
        .run();
      pendingCount++;
    }

    return { newCount, updatedCount, pendingCount };
  });
}

function sameMovement(a: Pick<Transaction, 'amountCents' | 'date' | 'normalizedDescription'>, b: Pick<Transaction, 'amountCents' | 'date' | 'normalizedDescription'>): boolean {
  return a.amountCents === b.amountCents && a.date === b.date && a.normalizedDescription === b.normalizedDescription;
}

/**
 * Repairs duplicates stored before reference-less rows were adopted on sync: a booked row without
 * entry_reference that has a referenced twin (same account, date, amount, description) is merged
 * into the twin, if the bank has stopped refreshing it since the twin appeared (a genuine twin
 * still sent without a reference keeps being refreshed). Manual category, transfer decision and notes carry over when the twin has none.
 */
export function mergeReferencelessDuplicates(db: Db): number {
  return db.transaction((tx) => {
    const candidates = tx.all<{ hid: number; eid: number }>(sql`
      select h.id as hid, e.id as eid
      from transactions h
      join transactions e
        on e.account_id = h.account_id and e.amount_cents = h.amount_cents and e.date = h.date
       and e.normalized_description = h.normalized_description
       and e.status = 'BOOK' and e.dedupe_key like 'er:%'
       -- The bank stopped sending the reference-less copy once the referenced one appeared.
       and h.updated_at < e.updated_at
      where h.status = 'BOOK' and h.entry_reference is null and h.dedupe_key like 'h:%'
      order by h.id, e.id`);
    const usedH = new Set<number>();
    const usedE = new Set<number>();
    let merged = 0;
    for (const { hid, eid } of candidates) {
      if (usedH.has(hid) || usedE.has(eid)) continue;
      usedH.add(hid);
      usedE.add(eid);
      const h = tx.select().from(transactions).where(eq(transactions.id, hid)).get()!;
      const e = tx.select().from(transactions).where(eq(transactions.id, eid)).get()!;
      const carry: Partial<typeof transactions.$inferInsert> = {};
      if (h.categorySource === 'manual' && e.categorySource !== 'manual') {
        Object.assign(carry, { categoryId: h.categoryId, categorySource: 'manual' });
      }
      if (h.transferSource === 'manual' && e.transferSource !== 'manual') {
        Object.assign(carry, { isTransfer: h.isTransfer, transferSource: 'manual', transferPairId: h.transferPairId });
      }
      if (h.notes && !e.notes) carry.notes = h.notes;
      tx.delete(transactions).where(eq(transactions.id, hid)).run();
      if (Object.keys(carry).length) tx.update(transactions).set(carry).where(eq(transactions.id, eid)).run();
      tx.update(transactions).set({ transferPairId: eid }).where(eq(transactions.transferPairId, hid)).run();
      merged++;
    }
    return merged;
  });
}

function bankFieldsOf(t: KeyedTransaction, nowIso: string) {
  return {
    entryReference: t.entryReference,
    transactionId: t.transactionId,
    status: t.status,
    amountCents: t.amountCents,
    currency: t.currency,
    date: t.date,
    bookingDate: t.bookingDate,
    valueDate: t.valueDate,
    transactionDate: t.transactionDate,
    description: t.description,
    normalizedDescription: t.normalizedDescription,
    counterpartyName: t.counterpartyName,
    counterpartyIban: t.counterpartyIban,
    mcc: t.mcc,
    bankTransactionCode: t.bankTransactionCode,
    balanceAfterCents: t.balanceAfterCents,
    raw: t.raw,
    updatedAt: nowIso,
  };
}

function hasUserEdits(t: Transaction): boolean {
  return t.categorySource === 'manual' || t.transferSource === 'manual' || !!t.notes;
}

function userFieldsOf(t: Transaction) {
  if (!hasUserEdits(t)) return {};
  return {
    ...(t.categorySource === 'manual' ? { categoryId: t.categoryId, categorySource: 'manual' } : {}),
    ...(t.transferSource === 'manual' ? { isTransfer: t.isTransfer, transferSource: 'manual' } : {}),
    notes: t.notes,
  };
}

/** PSU headers are all-or-nothing per bank: only send them if they include every required one. */
export function usablePsuHeaders(headers: PsuHeaders | undefined, required: string[]): PsuHeaders | undefined {
  if (!headers || Object.keys(headers).length === 0) return undefined;
  const have = new Set(Object.keys(headers).map((h) => h.toLowerCase()));
  return required.every((r) => have.has(r.toLowerCase())) ? headers : undefined;
}

function backgroundFetchesLast24h(db: Db, accountId: string, now: Date): number {
  const since = new Date(now.getTime() - 86_400_000).toISOString();
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(syncLog)
    .where(
      and(
        eq(syncLog.accountId, accountId),
        eq(syncLog.mode, 'background'),
        ne(syncLog.status, 'skipped'),
        gte(syncLog.startedAt, since),
      ),
    )
    .get();
  return row?.n ?? 0;
}

function markConnection(db: Db, id: string, fields: Partial<typeof connections.$inferInsert>): void {
  db.update(connections).set(fields).where(eq(connections.id, id)).run();
}

function writeLog(db: Db, connectionId: string, r: AccountSyncResult, mode: SyncMode, startedAt: string): void {
  db.insert(syncLog)
    .values({
      startedAt,
      finishedAt: new Date().toISOString(),
      connectionId,
      accountId: r.accountId,
      mode,
      status: r.status,
      newCount: r.newCount,
      updatedCount: r.updatedCount,
      pendingCount: r.pendingCount,
      dateFrom: r.dateFrom,
      dateTo: r.dateTo,
      errorCode: r.errorCode,
      message: r.message,
    })
    .run();
}
