import { and, desc, eq, gte, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { accounts, categories, transactions } from '../db/schema.ts';
import { normalizeText } from '../sync/normalize.ts';
import { plainColor } from '../util/color.ts';

export interface TransactionFilter {
  from?: string;
  to?: string;
  accountIds?: string[];
  /** Category ids; `null` in the list means "uncategorized". */
  categoryIds?: (number | null)[];
  /** Free text over description and counterparty (accent/case-insensitive). */
  search?: string;
  /** Absolute amount bounds in cents. */
  minAmount?: number;
  maxAmount?: number;
  direction?: 'in' | 'out';
  /** Default true. */
  includeTransfers?: boolean;
  onlyTransfers?: boolean;
  status?: 'BOOK' | 'pending';
  limit?: number;
  offset?: number;
}

export interface TransactionRow {
  id: number;
  accountId: string;
  accountName: string | null;
  date: string;
  status: string;
  amountCents: number;
  currency: string;
  description: string;
  counterpartyName: string | null;
  categoryId: number | null;
  categoryName: string | null;
  categoryColor: string | null;
  categoryIcon: string | null;
  categorySource: string | null;
  isTransfer: boolean;
  transferSource: string | null;
  transferPairId: number | null;
  notes: string | null;
}

/** Filterable, paginated list for "Movimientos" (newest first) with the match count and net sum. */
export function listTransactions(db: Db, f: TransactionFilter = {}): { rows: TransactionRow[]; total: number; sumCents: number } {
  const conds: SQL[] = [];
  if (f.from) conds.push(gte(transactions.date, f.from));
  if (f.to) conds.push(lte(transactions.date, f.to));
  if (f.accountIds?.length) conds.push(sql`${transactions.accountId} in ${f.accountIds}`);
  if (f.categoryIds?.length) {
    const ids = f.categoryIds.filter((c): c is number => c != null);
    const parts: SQL[] = [];
    if (ids.length) parts.push(sql`${transactions.categoryId} in ${ids}`);
    if (f.categoryIds.includes(null)) parts.push(isNull(transactions.categoryId));
    conds.push(or(...parts)!);
  }
  if (f.search?.trim()) {
    const q = `%${normalizeText(f.search).replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    conds.push(
      sql`(${transactions.normalizedDescription} like ${q} escape '\\' or lower(coalesce(${transactions.counterpartyName}, '')) like ${q} escape '\\' or lower(coalesce(${transactions.notes}, '')) like ${q} escape '\\')`,
    );
  }
  if (f.minAmount != null) conds.push(sql`abs(${transactions.amountCents}) >= ${f.minAmount}`);
  if (f.maxAmount != null) conds.push(sql`abs(${transactions.amountCents}) <= ${f.maxAmount}`);
  if (f.direction === 'in') conds.push(sql`${transactions.amountCents} > 0`);
  if (f.direction === 'out') conds.push(sql`${transactions.amountCents} < 0`);
  if (f.includeTransfers === false) conds.push(eq(transactions.isTransfer, false));
  if (f.onlyTransfers) conds.push(eq(transactions.isTransfer, true));
  if (f.status === 'BOOK') conds.push(eq(transactions.status, 'BOOK'));
  if (f.status === 'pending') conds.push(sql`${transactions.status} <> 'BOOK'`);
  const where = conds.length ? and(...conds) : undefined;

  const rows = db
    .select({
      id: transactions.id,
      accountId: transactions.accountId,
      accountName: sql<string | null>`coalesce(${accounts.displayName}, ${accounts.name})`,
      date: transactions.date,
      status: transactions.status,
      amountCents: transactions.amountCents,
      currency: transactions.currency,
      description: transactions.description,
      counterpartyName: transactions.counterpartyName,
      categoryId: transactions.categoryId,
      categoryName: categories.name,
      categoryColor: categories.color,
      categoryIcon: categories.icon,
      categorySource: transactions.categorySource,
      isTransfer: transactions.isTransfer,
      transferSource: transactions.transferSource,
      transferPairId: transactions.transferPairId,
      notes: transactions.notes,
    })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(where)
    .orderBy(desc(transactions.date), desc(transactions.id))
    .limit(f.limit ?? 100)
    .offset(f.offset ?? 0)
    .all();
  for (const r of rows) r.categoryColor = plainColor(r.categoryColor);

  const agg = db
    .select({ n: sql<number>`count(*)`, sum: sql<number>`coalesce(sum(${transactions.amountCents}), 0)` })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(where)
    .get()!;

  return { rows, total: agg.n, sumCents: agg.sum };
}

export function setTransactionNotes(db: Db, id: number, notes: string | null): void {
  db.update(transactions).set({ notes: notes?.trim() || null }).where(eq(transactions.id, id)).run();
}
