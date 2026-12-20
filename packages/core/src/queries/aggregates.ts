import { and, asc, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import {
  accounts,
  balanceSnapshots,
  categories,
  connections,
  manualAssets,
  transactions,
} from '../db/schema.ts';
import { assetValues, listAssets } from '../assets.ts';
import { localDate } from '../util/dates.ts';
import { plainColor } from '../util/color.ts';

/**
 * Money semantics (all in cents):
 * - Transfers between own accounts and accounts excluded from totals are ignored.
 * - "expense" categories net into spending (refunds and Bizum paybacks reduce it).
 * - "income" categories net into income.
 * - "other" and uncategorized go by sign: in → income, out → spending.
 * - "neutral" categories count as neither (money held for someone else and paid back).
 */
const kindExpr = sql`coalesce(${categories.kind}, 'other')`;
const incomeExpr = sql<number>`coalesce(sum(case
  when ${kindExpr} = 'income' then ${transactions.amountCents}
  when ${kindExpr} = 'other' then max(${transactions.amountCents}, 0)
  else 0 end), 0)`;
const spendingExpr = sql<number>`coalesce(sum(case
  when ${kindExpr} = 'expense' then -${transactions.amountCents}
  when ${kindExpr} = 'other' then max(-${transactions.amountCents}, 0)
  else 0 end), 0)`;

export interface PeriodFilter {
  /** Inclusive `YYYY-MM-DD`. */
  from?: string;
  /** Inclusive `YYYY-MM-DD`. */
  to?: string;
  /** Count pending transactions (default true: current month looks right before booking). */
  includePending?: boolean;
  accountIds?: string[];
}

function baseConditions(f: PeriodFilter): SQL[] {
  const conds: SQL[] = [eq(transactions.isTransfer, false), eq(accounts.includeInTotals, true)];
  if (f.from) conds.push(gte(transactions.date, f.from));
  if (f.to) conds.push(lte(transactions.date, f.to));
  if (f.includePending === false) conds.push(eq(transactions.status, 'BOOK'));
  if (f.accountIds?.length) conds.push(sql`${transactions.accountId} in ${f.accountIds}`);
  return conds;
}

export interface MonthSummary {
  month: string;
  income: number;
  spending: number;
  savings: number;
  /** savings / income, or null without income. */
  savingsRate: number | null;
}

/** `YYYY-MM` keys from `from` to `to` inclusive. */
export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number) as [number, number];
  const [ty, tm] = to.slice(0, 7).split('-').map(Number) as [number, number];
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

export function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function summarize(month: string, income: number, spending: number): MonthSummary {
  const savings = income - spending;
  return { month, income, spending, savings, savingsRate: income > 0 ? savings / income : null };
}

/** Income, spending and savings per month, including empty months in the range. */
export function monthlySummary(db: Db, fromMonth: string, toMonth: string, f: Omit<PeriodFilter, 'from' | 'to'> = {}): MonthSummary[] {
  const rows = db
    .select({ month: sql<string>`substr(${transactions.date}, 1, 7)`, income: incomeExpr, spending: spendingExpr })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(and(...baseConditions({ ...f, from: monthBounds(fromMonth).from, to: monthBounds(toMonth).to })))
    .groupBy(sql`1`)
    .all();
  const byMonth = new Map(rows.map((r) => [r.month, r]));
  return monthRange(fromMonth, toMonth).map((m) => summarize(m, byMonth.get(m)?.income ?? 0, byMonth.get(m)?.spending ?? 0));
}

export interface CategoryTotal {
  categoryId: number | null;
  name: string;
  color: string;
  icon: string | null;
  kind: string;
  /**
   * Positive = money spent (or earned, for income). Can be negative after refunds.
   * Neutral side: net flow, positive = received (held for someone), negative = handed back.
   */
  amount: number;
  count: number;
}

const UNCATEGORIZED = { name: 'Sin categoría', color: '#8E98AF', icon: 'circle-help' };

export type CategorySide = 'spending' | 'income' | 'neutral';

const SIDES: Record<CategorySide, { amount: SQL<number>; kinds: string[] }> = {
  spending: { amount: spendingExpr, kinds: ['expense', 'other'] },
  income: { amount: incomeExpr, kinds: ['income', 'other'] },
  neutral: { amount: sql<number>`coalesce(sum(${transactions.amountCents}), 0)`, kinds: ['neutral'] },
};

/** Spending, income or neutral net flow per category in a period, largest first. */
export function categoryTotals(db: Db, f: PeriodFilter & { side?: CategorySide } = {}): CategoryTotal[] {
  const { amount, kinds } = SIDES[f.side ?? 'spending'];
  const rows = db
    .select({
      categoryId: transactions.categoryId,
      name: categories.name,
      color: categories.color,
      icon: categories.icon,
      kind: kindExpr,
      amount,
      count: sql<number>`count(*)`,
    })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(and(...baseConditions(f), sql`${kindExpr} in ${kinds}`))
    .groupBy(transactions.categoryId)
    .all();
  return rows
    .filter((r) => r.amount !== 0)
    .map((r) => ({
      categoryId: r.categoryId,
      name: r.name ?? UNCATEGORIZED.name,
      color: plainColor(r.color) ?? UNCATEGORIZED.color,
      icon: r.icon ?? UNCATEGORIZED.icon,
      kind: String(r.kind),
      amount: r.amount,
      count: r.count,
    }))
    .sort((a, b) => b.amount - a.amount);
}

export interface CategoryMonthCell {
  month: string;
  categoryId: number | null;
  amount: number;
}

/** Spending per category per month (sparse: only non-zero cells). */
export function categoryByMonth(db: Db, fromMonth: string, toMonth: string, f: Omit<PeriodFilter, 'from' | 'to'> = {}): CategoryMonthCell[] {
  return db
    .select({ month: sql<string>`substr(${transactions.date}, 1, 7)`, categoryId: transactions.categoryId, amount: spendingExpr })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(and(...baseConditions({ ...f, from: monthBounds(fromMonth).from, to: monthBounds(toMonth).to }), sql`${kindExpr} in ('expense', 'other')`))
    .groupBy(sql`1`, transactions.categoryId)
    .all()
    .filter((r) => r.amount !== 0);
}

export interface NetWorthPoint {
  month: string;
  /** The date the values are for: month end, or today for the current month. */
  date: string;
  total: number;
  accounts: Record<string, number>;
  assets: Record<number, number>;
}

/**
 * Net worth at each month end. Account balances are reconstructed from the nearest known balance
 * (a daily snapshot or the current balance) by undoing the booked transactions in between, so
 * history is available from the first transaction even though snapshots only start when the app
 * did. Accounts contribute from their first transaction; other assets from their first value.
 */
export function netWorthSeries(db: Db, fromMonth: string, toMonth: string, today = localDate(new Date())): NetWorthPoint[] {
  const accs = db.select().from(accounts).where(eq(accounts.includeInTotals, true)).all();
  const points = monthRange(fromMonth, toMonth).map((month) => {
    const end = monthBounds(month).to;
    return { month, date: end < today ? end : today };
  });

  const perAccount = new Map<string, Map<string, number>>();
  for (const acc of accs) {
    const anchors = db
      .select({ date: balanceSnapshots.date, amount: balanceSnapshots.amountCents })
      .from(balanceSnapshots)
      .where(eq(balanceSnapshots.accountId, acc.id))
      .orderBy(asc(balanceSnapshots.date))
      .all();
    if (acc.balanceCents != null && acc.balanceAt) {
      const d = localDate(new Date(acc.balanceAt));
      if (!anchors.some((a) => a.date === d)) anchors.push({ date: d, amount: acc.balanceCents });
      anchors.sort((a, b) => a.date.localeCompare(b.date));
    }
    if (anchors.length === 0) continue;

    const txs = db
      .select({ date: transactions.date, amount: transactions.amountCents })
      .from(transactions)
      .where(and(eq(transactions.accountId, acc.id), eq(transactions.status, 'BOOK')))
      .orderBy(asc(transactions.date))
      .all();
    const firstDate = txs[0]?.date ?? anchors[0]!.date;
    // Prefix sums for "sum of amounts with date <= d".
    const dates = txs.map((t) => t.date);
    const prefix: number[] = [];
    txs.reduce((s, t, i) => (prefix[i] = s + t.amount), 0);
    const sumUpTo = (d: string) => {
      let lo = 0;
      let hi = dates.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (dates[mid]! <= d) lo = mid + 1;
        else hi = mid;
      }
      return lo === 0 ? 0 : prefix[lo - 1]!;
    };

    const values = new Map<string, number>();
    for (const p of points) {
      if (p.date < firstDate.slice(0, 7) + '-01') continue;
      const anchor = anchors.find((a) => a.date >= p.date) ?? anchors[anchors.length - 1]!;
      values.set(p.month, anchor.amount - (sumUpTo(anchor.date) - sumUpTo(p.date)));
    }
    perAccount.set(acc.id, values);
  }

  const assets = db.select().from(manualAssets).where(and(eq(manualAssets.includeInTotals, true), eq(manualAssets.archived, false))).all();
  const perAsset = new Map<number, Map<string, number>>();
  for (const a of assets) {
    const vals = assetValues(db, a);
    const m = new Map<string, number>();
    for (const p of points) {
      const v = vals.findLast((x) => x.date <= p.date);
      if (v) m.set(p.month, v.amountCents);
    }
    perAsset.set(a.id, m);
  }

  return points.map((p) => {
    const accountsOut: Record<string, number> = {};
    const assetsOut: Record<number, number> = {};
    let total = 0;
    for (const [id, vals] of perAccount) {
      const v = vals.get(p.month);
      if (v != null) {
        accountsOut[id] = v;
        total += v;
      }
    }
    for (const [id, vals] of perAsset) {
      const v = vals.get(p.month);
      if (v != null) {
        assetsOut[id] = v;
        total += v;
      }
    }
    return { month: p.month, date: p.date, total, accounts: accountsOut, assets: assetsOut };
  });
}

/** Current net worth: latest balance of each included account plus latest asset valuations. */
export function currentNetWorth(db: Db): { total: number; accounts: number; assets: number } {
  const acc = db
    .select({ s: sql<number>`coalesce(sum(${accounts.balanceCents}), 0)` })
    .from(accounts)
    .where(eq(accounts.includeInTotals, true))
    .get()!.s;
  const latest = listAssets(db)
    .filter((a) => a.includeInTotals && !a.archived)
    .reduce((sum, a) => sum + (a.latestValueCents ?? 0), 0);
  return { total: acc + latest, accounts: acc, assets: latest };
}

export interface ConsentWarning {
  connectionId: string;
  aspspName: string;
  validUntil: string | null;
  daysLeft: number | null;
  status: 'expiring' | 'expired';
}

/** Connections expired or expiring within `days` (default 10). */
export function consentWarnings(db: Db, now = new Date(), days = 10): ConsentWarning[] {
  const out: ConsentWarning[] = [];
  for (const c of db.select().from(connections).all()) {
    const left = c.validUntil ? Math.floor((new Date(c.validUntil).getTime() - now.getTime()) / 86_400_000) : null;
    if (c.status !== 'active' || (left != null && left < 0)) {
      out.push({ connectionId: c.id, aspspName: c.aspspName, validUntil: c.validUntil, daysLeft: left, status: 'expired' });
    } else if (left != null && left <= days) {
      out.push({ connectionId: c.id, aspspName: c.aspspName, validUntil: c.validUntil, daysLeft: left, status: 'expiring' });
    }
  }
  return out;
}

export interface Overview {
  month: string;
  current: MonthSummary;
  previous: MonthSummary;
  netWorth: { total: number; accounts: number; assets: number };
  spendingByCategory: CategoryTotal[];
  consentWarnings: ConsentWarning[];
}

/** Everything the "Resumen" screen needs except recent transactions (see listTransactions). */
export function overview(db: Db, month: string, now = new Date()): Overview {
  const [previous, current] = monthlySummary(db, addMonths(month, -1), month);
  return {
    month,
    current: current!,
    previous: previous!,
    netWorth: currentNetWorth(db),
    spendingByCategory: categoryTotals(db, monthBounds(month)),
    consentWarnings: consentWarnings(db, now),
  };
}
