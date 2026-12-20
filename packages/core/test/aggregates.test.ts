import { describe, expect, it } from 'vitest';
import { createAsset, listAssets, setAssetValue } from '../src/assets.ts';
import type { Db } from '../src/db/client.ts';
import { accounts, balanceSnapshots, categories, connections, transactions } from '../src/db/schema.ts';
import {
  addMonths,
  categoryByMonth,
  categoryTotals,
  consentWarnings,
  currentNetWorth,
  monthBounds,
  monthlySummary,
  monthRange,
  netWorthSeries,
  overview,
} from '../src/queries/aggregates.ts';
import { listTransactions } from '../src/queries/transactions.ts';
import { normalizeText } from '../src/sync/normalize.ts';
import { memoryDb } from './helpers.ts';

let k = 0;
function setup() {
  const db = memoryDb();
  db.insert(connections).values({ id: 'c', aspspName: 'CaixaBank', aspspCountry: 'ES', validUntil: '2027-05-30T00:00:00Z' }).run();
  db.insert(accounts).values([
    { id: 'main', connectionId: 'c', name: 'Nómina', balanceCents: 100_000, balanceAt: '2026-12-01T10:00:00Z' },
    { id: 'savings', connectionId: 'c', name: 'Ahorro', balanceCents: 500_000, balanceAt: '2026-12-01T10:00:00Z' },
    { id: 'other', connectionId: 'c', name: 'Excluida', balanceCents: 999_999, balanceAt: '2026-12-01T10:00:00Z', includeInTotals: false },
  ]).run();
  const cat = (name: string, kind: string) => db.insert(categories).values({ name, kind, color: '#000' }).returning().get().id;
  const ids = {
    super: cat('Supermercado', 'expense'),
    salary: cat('Nómina', 'income'),
    bizum: cat('Bizum', 'expense'),
    otros: cat('Otros', 'other'),
    held: cat('Dinero de otra persona', 'neutral'),
  };
  const tx = (accountId: string, amountCents: number, date: string, categoryId: number | null = null, extra: Partial<typeof transactions.$inferInsert> = {}) =>
    db
      .insert(transactions)
      .values({ accountId, dedupeKey: `k${k++}`, status: 'BOOK', amountCents, currency: 'EUR', date, description: 'x', normalizedDescription: 'x', categoryId, raw: {}, ...extra })
      .returning()
      .get().id;
  return { db, ids, tx };
}

describe('month helpers', () => {
  it('ranges, bounds and arithmetic', () => {
    expect(monthRange('2025-11', '2026-02')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(monthBounds('2024-02')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-11', 2)).toBe('2027-01');
  });
});

describe('monthlySummary / categoryTotals', () => {
  function scenario() {
    const s = setup();
    const { tx, ids } = s;
    tx('main', 200_000, '2026-11-26', ids.salary); // salary
    tx('main', -10_000, '2026-11-03', ids.super); // groceries
    tx('main', 1_000, '2026-11-04', ids.super); // refund nets against groceries
    tx('main', -3_000, '2026-11-05', ids.bizum); // paid dinner for two
    tx('main', 1_500, '2026-11-06', ids.bizum); // friend paid back
    tx('main', -2_000, '2026-11-07', null); // uncategorized out → spending
    tx('main', 5_000, '2026-11-08', null); // uncategorized in → income
    tx('main', -700, '2026-11-09', ids.otros); // other out → spending
    tx('main', -50_000, '2026-11-10', null, { isTransfer: true }); // to savings: ignored
    tx('savings', 50_000, '2026-11-10', null, { isTransfer: true });
    tx('other', -99_000, '2026-11-11', ids.super); // excluded account
    tx('main', -400, '2026-11-30', ids.super, { status: 'PDNG' }); // pending
    tx('main', -1_000, '2026-10-15', ids.super); // previous month
    tx('main', 4_000, '2026-11-12', ids.held); // received for someone else: ignored
    tx('main', -4_000, '2026-11-20', ids.held); // handed over: ignored
    return s;
  }

  it('nets expenses and income by category kind, excludes transfers and excluded accounts', () => {
    const { db } = scenario();
    const [oct, nov] = monthlySummary(db, '2026-10', '2026-11');
    expect(oct).toEqual({ month: '2026-10', income: 0, spending: 1_000, savings: -1_000, savingsRate: null });
    // spending: groceries 10000-1000+400 pending, bizum 3000-1500, uncategorized 2000, otros 700
    expect(nov).toEqual({ month: '2026-11', income: 205_000, spending: 13_600, savings: 191_400, savingsRate: 191_400 / 205_000 });
    expect(monthlySummary(db, '2026-11', '2026-11', { includePending: false })[0]!.spending).toBe(13_200);
  });

  it('fills empty months', () => {
    const { db } = scenario();
    expect(monthlySummary(db, '2026-08', '2026-09').map((m) => m.spending)).toEqual([0, 0]);
  });

  it('breaks spending and income down by category', () => {
    const { db, ids } = scenario();
    const spending = categoryTotals(db, monthBounds('2026-11'));
    expect(spending.map((c) => [c.categoryId, c.name, c.amount])).toEqual([
      [ids.super, 'Supermercado', 9_400],
      [null, 'Sin categoría', 2_000],
      [ids.bizum, 'Bizum', 1_500],
      [ids.otros, 'Otros', 700],
    ]);
    expect(spending.reduce((s, c) => s + c.amount, 0)).toBe(monthlySummary(db, '2026-11', '2026-11')[0]!.spending);

    const income = categoryTotals(db, { ...monthBounds('2026-11'), side: 'income' });
    expect(income.map((c) => [c.name, c.amount])).toEqual([
      ['Nómina', 200_000],
      ['Sin categoría', 5_000],
    ]);

    expect(categoryTotals(db, { ...monthBounds('2026-11'), side: 'neutral' })).toEqual([]); // received and handed back
    expect(categoryTotals(db, { from: '2026-11-01', to: '2026-11-15', side: 'neutral' }).map((c) => [c.name, c.amount, c.count])).toEqual([
      ['Dinero de otra persona', 4_000, 1],
    ]);

    expect(categoryByMonth(db, '2026-10', '2026-11').filter((c) => c.categoryId === ids.super)).toEqual([
      { month: '2026-10', categoryId: ids.super, amount: 1_000 },
      { month: '2026-11', categoryId: ids.super, amount: 9_400 },
    ]);
  });
});

describe('net worth', () => {
  it('reconstructs month-end balances from the current balance; changes equal savings', () => {
    const { db, tx, ids } = setup();
    tx('main', 200_000, '2026-10-26', ids.salary);
    tx('main', -50_000, '2026-10-30', ids.super);
    tx('main', -20_000, '2026-11-03', ids.super);
    tx('main', -300_000, '2026-11-10', null, { isTransfer: true });
    tx('savings', 300_000, '2026-11-11', null, { isTransfer: true });
    tx('main', -999, '2026-11-30', ids.super, { status: 'PDNG' }); // pending: not in the booked balance
    tx('main', -10_000, '2026-12-01', ids.super);

    const series = netWorthSeries(db, '2026-09', '2026-12', '2026-12-01');
    // main today 100000. End of Nov = 100000 + 10000 = 110000. End of Oct = 110000 + 300000 + 20000 = 430000.
    // savings today 500000. End of Nov = 500000; end of Oct = 200000. Savings account starts in Nov (first tx).
    expect(series.map((p) => [p.month, p.date, p.accounts.main, p.accounts.savings, p.total])).toEqual([
      ['2026-09', '2026-09-30', undefined, undefined, 0],
      ['2026-10', '2026-10-31', 430_000, undefined, 430_000],
      ['2026-11', '2026-11-30', 110_000, 500_000, 610_000],
      ['2026-12', '2026-12-01', 100_000, 500_000, 600_000],
    ]);
    // Excluded account never appears.
    expect(series.every((p) => !('other' in p.accounts))).toBe(true);

    // Once both accounts exist, the month-to-month change equals that month's savings.
    const [dec] = monthlySummary(db, '2026-12', '2026-12', { includePending: false });
    expect(series[3]!.total - series[2]!.total).toBe(dec!.savings);
  });

  it('uses snapshots as anchors when available', () => {
    const { db, tx } = setup();
    tx('main', -1, '2026-10-05');
    tx('main', -5_000, '2026-11-20');
    // The bank reported 120000 on Nov 15, so October's end comes from that snapshot,
    // not from undoing transactions from today's balance (which would give 105001).
    db.insert(balanceSnapshots).values({ accountId: 'main', date: '2026-11-15', amountCents: 120_000 }).run();
    const [oct, nov] = netWorthSeries(db, '2026-10', '2026-11', '2026-12-01');
    expect(oct!.accounts.main).toBe(120_000);
    expect(nov!.accounts.main).toBe(100_000);
  });

  it('includes manual assets from their first valuation', () => {
    const { db, tx } = setup();
    tx('main', -1, '2026-10-01');
    const a = createAsset(db, { name: 'MyInvestor cartera' });
    setAssetValue(db, a.id, '2026-11-15', 1_000_000);
    setAssetValue(db, a.id, '2026-12-01', 1_050_000);
    const s = netWorthSeries(db, '2026-10', '2026-12', '2026-12-01');
    expect(s.map((p) => p.assets[a.id])).toEqual([undefined, 1_000_000, 1_050_000]);
    expect(currentNetWorth(db)).toEqual({ total: 600_000 + 1_050_000, accounts: 600_000, assets: 1_050_000 });
    expect(listAssets(db)[0]).toMatchObject({ name: 'MyInvestor cartera', latestValueCents: 1_050_000, latestValueDate: '2026-12-01' });
  });
});

describe('consent warnings and overview', () => {
  it('warns 10 days before expiry and when expired', () => {
    const { db } = setup();
    expect(consentWarnings(db, new Date('2027-05-01T00:00:00Z'))).toEqual([]);
    expect(consentWarnings(db, new Date('2027-05-21T00:00:00Z'))[0]).toMatchObject({ status: 'expiring', daysLeft: 9 });
    expect(consentWarnings(db, new Date('2027-06-01T00:00:00Z'))[0]).toMatchObject({ status: 'expired' });
  });

  it('builds the overview', () => {
    const { db, tx, ids } = setup();
    tx('main', 200_000, '2026-11-26', ids.salary);
    tx('main', -10_000, '2026-11-03', ids.super);
    tx('main', -5_000, '2026-10-03', ids.super);
    const o = overview(db, '2026-11', new Date('2026-12-01'));
    expect(o.current).toMatchObject({ income: 200_000, spending: 10_000 });
    expect(o.previous).toMatchObject({ month: '2026-10', spending: 5_000 });
    expect(o.netWorth.total).toBe(600_000);
    expect(o.spendingByCategory[0]).toMatchObject({ name: 'Supermercado', amount: 10_000 });
    expect(o.consentWarnings).toEqual([]);
  });
});

describe('listTransactions', () => {
  function data() {
    const s = setup();
    const { tx, ids } = s;
    const t = (acc: string, amt: number, date: string, desc: string, cat: number | null, extra = {}) =>
      tx(acc, amt, date, cat, { description: desc, normalizedDescription: normalizeText(desc), ...extra });
    return {
      ...s,
      a: t('main', -4500, '2026-11-03', 'GRUPO SUPAHORROMA', ids.super),
      b: t('main', 200000, '2026-11-26', 'NOMINA (TRF)', ids.salary, { counterpartyName: 'ACME S.L.' }),
      c: t('savings', 20000, '2026-11-09', 'Transferencia ahorro', null, { isTransfer: true }),
      d: t('main', -1299, '2026-11-28', 'NETFLIX.COM', null, { status: 'PDNG', notes: 'compartida con Ana' }),
    };
  }

  it('lists newest first with joins and total', () => {
    const { db, d, b, c, a } = data();
    const { rows, total, sumCents } = listTransactions(db);
    expect(total).toBe(4);
    expect(sumCents).toBe(-4500 + 200000 + 20000 - 1299);
    expect(rows.map((r) => r.id)).toEqual([d, b, c, a]);
    expect(rows[1]).toMatchObject({ accountName: 'Nómina', categoryName: 'Nómina', counterpartyName: 'ACME S.L.' });
  });

  it('filters', () => {
    const { db, ids, a, b, c, d } = data();
    const ids_ = (f: Parameters<typeof listTransactions>[1]) => listTransactions(db, f).rows.map((r) => r.id).sort();
    expect(ids_({ search: 'Supahórroma' })).toEqual([a]);
    expect(ids_({ search: 'acme' })).toEqual([b]);
    expect(ids_({ search: 'ana' })).toEqual([d]);
    expect(ids_({ search: '100%' })).toEqual([]);
    expect(ids_({ accountIds: ['savings'] })).toEqual([c]);
    expect(ids_({ categoryIds: [ids.super, null] })).toEqual([a, c, d].sort());
    expect(ids_({ minAmount: 2000, maxAmount: 20000 })).toEqual([a, c].sort());
    expect(ids_({ direction: 'in' })).toEqual([b, c].sort());
    expect(ids_({ includeTransfers: false })).toEqual([a, b, d].sort());
    expect(ids_({ onlyTransfers: true })).toEqual([c]);
    expect(ids_({ status: 'pending' })).toEqual([d]);
    expect(ids_({ from: '2026-11-09', to: '2026-11-26' })).toEqual([b, c].sort());
    expect(listTransactions(db, { limit: 2, offset: 2 }).rows.map((r) => r.id)).toEqual([c, a]);
  });
});

describe('connections, accounts and sync log', () => {
  it('lists banks with accounts and the latest error, updates accounts', async () => {
    const { listConnections, updateAccount, listSyncLog, getOwnerNames } = await import('../src/queries/connections.ts');
    const { syncLog } = await import('../src/db/schema.ts');
    const { db } = setup();
    db.insert(syncLog).values([
      { startedAt: '2026-12-01T08:00:00Z', connectionId: 'c', accountId: 'main', mode: 'present', status: 'error', message: 'bank down' },
    ]).run();
    let [c] = listConnections(db);
    expect(c!.accounts.map((a) => a.id)).toEqual(['main', 'savings', 'other']);
    expect(c!.lastError).toBe('bank down');
    db.insert(syncLog).values({ startedAt: '2026-12-01T09:00:00Z', connectionId: 'c', accountId: 'main', mode: 'present', status: 'ok' }).run();
    [c] = listConnections(db);
    expect(c!.lastError).toBeNull();

    updateAccount(db, 'main', { displayName: '  Nómina CaixaBank ', includeInTotals: false });
    expect(listConnections(db)[0]!.accounts[0]).toMatchObject({ displayName: 'Nómina CaixaBank', includeInTotals: false });
    updateAccount(db, 'main', { displayName: '' });
    expect(listConnections(db)[0]!.accounts[0]!.displayName).toBeNull();

    expect(listSyncLog(db)[0]).toMatchObject({ aspspName: 'CaixaBank', accountName: 'Nómina', status: 'ok' });
    expect(getOwnerNames(db).detected).toEqual(['Nómina', 'Ahorro', 'Excluida']);
  });
});
