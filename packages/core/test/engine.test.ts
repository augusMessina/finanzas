import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/client.ts';
import { accounts, balanceSnapshots, categories, connections, syncLog, transactions } from '../src/db/schema.ts';
import { EnableBankingError } from '../src/enablebanking/errors.ts';
import { mergeReferencelessDuplicates, syncAll, usablePsuHeaders } from '../src/sync/engine.ts';
import { FakeBank, fixture, memoryDb, tx } from './helpers.ts';

const NOW = new Date('2026-11-30T09:00:00Z');
const PSU = { 'Psu-Ip-Address': '1.2.3.4', 'Psu-User-Agent': 'test' };

function seedConnection(db: Db, id: string, name: string, uids: string[], extra: Partial<typeof connections.$inferInsert> = {}) {
  db.insert(connections)
    .values({ id, aspspName: name, aspspCountry: 'ES', sessionId: `sess-${id}`, validUntil: '2027-05-01T00:00:00Z', ...extra })
    .run();
  for (const uid of uids) {
    db.insert(accounts).values({ id: `acc-${uid}`, connectionId: id, uid, name: `Cuenta ${uid}` }).run();
  }
}

function txRows(db: Db, accountId: string) {
  return db.select().from(transactions).where(eq(transactions.accountId, accountId)).all();
}

describe('sync engine', () => {
  let db: Db;
  let bank: FakeBank;

  beforeEach(() => {
    db = memoryDb();
    bank = new FakeBank();
    seedConnection(db, 'caixa', 'CaixaBank', ['u1']);
    bank.transactions.set('u1', [
      ...fixture('transactions-page1.json').transactions,
      ...fixture('transactions-page3.json').transactions,
    ]);
    bank.balances.set('u1', fixture('balances.json').balances);
  });

  it('first sync asks for the longest history, stores transactions and a balance snapshot', async () => {
    const [res] = await syncAll(db, bank, { mode: 'present', psuHeaders: PSU, now: NOW });
    expect(res!.status).toBe('ok');
    expect(res!.accounts[0]).toMatchObject({ status: 'ok', newCount: 5, pendingCount: 1, strategy: 'longest' });

    const call = bank.calls.find((c) => c.kind === 'transactions')!;
    expect(call.query).toEqual({ strategy: 'longest' });
    expect(call.psu).toEqual(PSU);

    const rows = txRows(db, 'acc-u1');
    expect(rows).toHaveLength(6); // RJCT dropped
    expect(rows.find((r) => r.status === 'PDNG')?.description).toBe('NETFLIX.COM');

    const acc = db.select().from(accounts).where(eq(accounts.id, 'acc-u1')).get()!;
    expect(acc).toMatchObject({ balanceCents: 214563, balanceType: 'CLBD', needsFullHistory: false });
    expect(acc.lastSuccessfulSyncAt).toBe(NOW.toISOString());
    expect(db.select().from(balanceSnapshots).all()).toEqual([
      { accountId: 'acc-u1', date: '2026-11-30', amountCents: 214563, balanceType: 'CLBD', source: 'bank' },
    ]);
  });

  it('is idempotent: re-syncing the same data creates no duplicates', async () => {
    await syncAll(db, bank, { mode: 'present', now: NOW });
    const later = new Date(NOW.getTime() + 3_600_000);
    const [res] = await syncAll(db, bank, { mode: 'present', now: later });
    expect(res!.accounts[0]).toMatchObject({ newCount: 0, updatedCount: 5, pendingCount: 1 });
    expect(txRows(db, 'acc-u1')).toHaveLength(6);
  });

  it('later syncs use the default strategy with a 7-day overlap', async () => {
    await syncAll(db, bank, { mode: 'present', now: NOW });
    await syncAll(db, bank, { mode: 'present', now: new Date('2026-12-05T09:00:00Z') });
    const q = bank.calls.filter((c) => c.kind === 'transactions')[1]!.query;
    expect(q).toEqual({ strategy: 'default', date_from: '2026-11-23', date_to: '2026-12-05' });
  });

  it('falls back to the last 89 days when the bank rejects an old date range', async () => {
    db.update(accounts).set({ needsFullHistory: false, lastSuccessfulSyncAt: '2026-01-01T00:00:00Z' }).run();
    let first = true;
    const orig = bank.getAllTransactions.bind(bank);
    bank.getAllTransactions = async (uid, q, psu) => {
      if (first) {
        first = false;
        throw new EnableBankingError('period', 422, 'WRONG_TRANSACTIONS_PERIOD');
      }
      return orig(uid, q, psu);
    };
    const [res] = await syncAll(db, bank, { mode: 'present', now: NOW });
    expect(res!.status).toBe('ok');
    expect(res!.accounts[0]!.dateFrom).toBe('2026-09-02');
  });

  it('replaces a pending item with its booked version and keeps the manual category', async () => {
    await syncAll(db, bank, { mode: 'present', now: NOW });
    const cat = db.insert(categories).values({ name: 'Suscripciones' }).returning().get();
    const pendingRow = txRows(db, 'acc-u1').find((r) => r.status === 'PDNG')!;
    db.update(transactions)
      .set({ categoryId: cat.id, categorySource: 'manual', notes: 'cuenta familiar' })
      .where(eq(transactions.id, pendingRow.id))
      .run();

    // Next day the bank books it (new entry_reference, booking date a day later), pending is gone.
    const page3 = fixture('transactions-page3.json').transactions;
    page3[0] = {
      ...page3[0],
      status: 'BOOK',
      entry_reference: '20261129-0002',
      booking_date: '2026-11-29',
    };
    bank.transactions.set('u1', [...fixture('transactions-page1.json').transactions, ...page3]);
    await syncAll(db, bank, { mode: 'present', now: new Date('2026-12-01T09:00:00Z') });

    const rows = txRows(db, 'acc-u1');
    expect(rows.filter((r) => r.status === 'PDNG')).toHaveLength(0);
    const booked = rows.find((r) => r.dedupeKey === 'er:20261129-0002')!;
    expect(booked).toMatchObject({ categoryId: cat.id, categorySource: 'manual', notes: 'cuenta familiar', amountCents: -1299 });
    expect(rows).toHaveLength(6);
  });

  it('keeps manual edits on a pending item that is still pending', async () => {
    await syncAll(db, bank, { mode: 'present', now: NOW });
    const p = txRows(db, 'acc-u1').find((r) => r.status === 'PDNG')!;
    db.update(transactions).set({ notes: 'ojo' }).where(eq(transactions.id, p.id)).run();
    await syncAll(db, bank, { mode: 'present', now: new Date('2026-11-30T12:00:00Z') });
    expect(txRows(db, 'acc-u1').find((r) => r.status === 'PDNG')!.notes).toBe('ojo');
  });

  it('does not overwrite user fields on booked items when re-syncing', async () => {
    await syncAll(db, bank, { mode: 'present', now: NOW });
    const cat = db.insert(categories).values({ name: 'Supermercado' }).returning().get();
    db.update(transactions)
      .set({ categoryId: cat.id, categorySource: 'manual', isTransfer: true, transferSource: 'manual' })
      .where(eq(transactions.dedupeKey, 'er:20261125-0001'))
      .run();
    await syncAll(db, bank, { mode: 'present', now: new Date('2026-12-01T09:00:00Z') });
    const row = txRows(db, 'acc-u1').find((r) => r.dedupeKey === 'er:20261125-0001')!;
    expect(row).toMatchObject({ categoryId: cat.id, categorySource: 'manual', isTransfer: true, transferSource: 'manual' });
  });

  it('one failing bank does not break the others', async () => {
    seedConnection(db, 'open', 'Openbank', ['u2']);
    bank.transactions.set('u2', [tx({ amount: '-5.00', date: '2026-11-29', entry_reference: 'o1' })]);
    bank.errors.set('u1', new EnableBankingError('bank down', 502, 'ASPSP_ERROR'));

    const res = await syncAll(db, bank, { mode: 'present', now: NOW });
    const caixa = res.find((r) => r.connectionId === 'caixa')!;
    const open = res.find((r) => r.connectionId === 'open')!;
    expect(caixa.status).toBe('error');
    expect(open.status).toBe('ok');
    expect(txRows(db, 'acc-u2')).toHaveLength(1);

    const conn = db.select().from(connections).where(eq(connections.id, 'caixa')).get()!;
    expect(conn.consecutiveFailures).toBe(1);
    expect(conn.backoffUntil).toBe(new Date(NOW.getTime() + 60_000).toISOString());
    expect(db.select().from(syncLog).all().map((l) => l.status).sort()).toEqual(['error', 'ok']);
  });

  it('backs off 6 hours on rate limits and skips while paused', async () => {
    bank.errors.set('u1', new EnableBankingError('429', 429, 'ASPSP_RATE_LIMIT_EXCEEDED'));
    await syncAll(db, bank, { mode: 'present', now: NOW });
    const conn = db.select().from(connections).get()!;
    expect(conn.backoffUntil).toBe('2026-11-30T15:00:00.000Z');

    bank.errors.clear();
    const [res] = await syncAll(db, bank, { mode: 'present', now: new Date('2026-11-30T10:00:00Z') });
    expect(res!.status).toBe('skipped');
    const [forced] = await syncAll(db, bank, { mode: 'present', now: new Date('2026-11-30T10:00:00Z'), force: true });
    expect(forced!.status).toBe('ok');
  });

  it('marks the connection expired when the session is dead', async () => {
    bank.errors.set('u1', new EnableBankingError('expired', 401, 'EXPIRED_SESSION'));
    const [res] = await syncAll(db, bank, { mode: 'present', now: NOW });
    expect(res!.status).toBe('expired');
    expect(db.select().from(connections).get()!.status).toBe('expired');
  });

  it('does not call the bank after the consent expiry date', async () => {
    db.update(connections).set({ validUntil: '2026-11-29T00:00:00Z' }).run();
    const [res] = await syncAll(db, bank, { mode: 'present', now: NOW });
    expect(res!.status).toBe('expired');
    expect(bank.calls).toHaveLength(0);
  });

  it('limits background syncs to 3 per account per 24h and sends no PSU headers', async () => {
    for (let h = 0; h < 4; h++) {
      await syncAll(db, bank, { mode: 'background', psuHeaders: PSU, now: new Date(NOW.getTime() + h * 3_600_000) });
    }
    const txCalls = bank.calls.filter((c) => c.kind === 'transactions');
    expect(txCalls).toHaveLength(3);
    expect(txCalls.every((c) => c.psu === undefined)).toBe(true);
    expect(db.select().from(syncLog).all().map((l) => l.status)).toEqual(['ok', 'ok', 'ok', 'skipped']);

    // User-present syncs are not limited.
    await syncAll(db, bank, { mode: 'present', psuHeaders: PSU, now: new Date(NOW.getTime() + 5 * 3_600_000) });
    expect(bank.calls.filter((c) => c.kind === 'transactions')).toHaveLength(4);
  });

  it('skips accounts without a uid and connections needing reconnect', async () => {
    seedConnection(db, 'old', 'Openbank', [], { status: 'expired' });
    const res = await syncAll(db, bank, { mode: 'present', now: NOW });
    expect(res.find((r) => r.connectionId === 'old')!.status).toBe('skipped');
  });
});

describe('reference-less bookings (Openbank)', () => {
  let db: Db;
  let bank: FakeBank;
  const interest = { amount: '24.69', remittance_information: ['LIQUIDACION DE INTERESES'] };

  beforeEach(() => {
    db = memoryDb();
    bank = new FakeBank();
    seedConnection(db, 'open', 'Openbank', ['u2']);
    bank.balances.set('u2', fixture('balances.json').balances);
  });

  it('adopts a same-day row without entry_reference when it comes back with one', async () => {
    bank.transactions.set('u2', [tx({ ...interest, date: '2026-11-30', entry_reference: null })]);
    await syncAll(db, bank, { mode: 'present', now: NOW });
    const [first] = txRows(db, 'acc-u2');
    expect(first!.dedupeKey).toMatch(/^h:/);
    db.update(transactions).set({ notes: 'intereses' }).where(eq(transactions.id, first!.id)).run();

    bank.transactions.set('u2', [tx({ ...interest, date: '2026-11-30', entry_reference: '2026-11-30.0' })]);
    const [res] = await syncAll(db, bank, { mode: 'present', now: new Date('2026-12-01T09:00:00Z') });
    expect(res!.accounts[0]).toMatchObject({ newCount: 0, updatedCount: 1 });
    const rows = txRows(db, 'acc-u2');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: first!.id, dedupeKey: 'er:2026-11-30.0', entryReference: '2026-11-30.0', notes: 'intereses' });
  });

  it('keeps a genuine twin the bank still sends without a reference', async () => {
    bank.transactions.set('u2', [tx({ ...interest, date: '2026-11-30', entry_reference: null })]);
    await syncAll(db, bank, { mode: 'present', now: NOW });
    bank.transactions.set('u2', [
      tx({ ...interest, date: '2026-11-30', entry_reference: null }),
      tx({ ...interest, date: '2026-11-30', entry_reference: '2026-11-30.0' }),
    ]);
    await syncAll(db, bank, { mode: 'present', now: new Date('2026-11-30T12:00:00Z') });
    expect(txRows(db, 'acc-u2')).toHaveLength(2);
  });

  it('repairs duplicates stored by earlier versions, keeping manual edits', async () => {
    const cat = db.insert(categories).values({ name: 'Intereses' }).returning().get();
    const base = { accountId: 'acc-u2', status: 'BOOK', amountCents: 2500, currency: 'EUR', date: '2026-11-30', description: 'LIQUIDACION DE INTERESES', normalizedDescription: 'liquidacion de intereses', raw: {} };
    const h = db.insert(transactions).values({ ...base, dedupeKey: 'h:abc:0', updatedAt: '2026-11-30T20:00:00Z', categoryId: cat.id, categorySource: 'manual', notes: 'ojo' }).returning().get();
    const e = db.insert(transactions).values({ ...base, dedupeKey: 'er:2026-11-30.0', entryReference: '2026-11-30.0', updatedAt: '2026-12-01T09:00:00Z' }).returning().get();
    // An unrelated movement with a different amount stays.
    db.insert(transactions).values({ ...base, amountCents: 100, dedupeKey: 'h:def:0' }).run();
    // A twin refreshed in the same sync as its referenced copy is still sent by the bank: kept.
    const twin = { ...base, date: '2026-11-29', updatedAt: '2026-12-01T09:00:00Z' };
    db.insert(transactions).values({ ...twin, dedupeKey: 'h:ghi:0' }).run();
    db.insert(transactions).values({ ...twin, dedupeKey: 'er:2026-11-29.0', entryReference: '2026-11-29.0' }).run();

    expect(mergeReferencelessDuplicates(db)).toBe(1);
    const rows = txRows(db, 'acc-u2');
    expect(rows).toHaveLength(4);
    expect(rows.find((r) => r.id === h.id)).toBeUndefined();
    expect(rows.find((r) => r.id === e.id)).toMatchObject({ categoryId: cat.id, categorySource: 'manual', notes: 'ojo' });
    expect(mergeReferencelessDuplicates(db)).toBe(0);
  });
});

describe('post-sync processing', () => {
  it('categorizes new transactions and detects transfers after syncing', async () => {
    const db = memoryDb({ seed: true, seedLanguage: 'es', seedCountry: 'ES' });
    const bank = new FakeBank();
    seedConnection(db, 'caixa', 'CaixaBank', ['u1']);
    seedConnection(db, 'open', 'Openbank', ['u2']);
    db.update(accounts).set({ name: 'Lucia Romero' }).run();
    bank.transactions.set('u1', [
      ...fixture('transactions-page1.json').transactions,
      tx({ amount: '-500.00', date: '2026-11-20', entry_reference: 'x1', remittance_information: ['ahorro'], creditor: { name: 'Lucia Romero' } }),
    ]);
    bank.transactions.set('u2', [tx({ amount: '500.00', date: '2026-11-21', entry_reference: 'y1', remittance_information: ['transferencia recibida'] })]);

    await syncAll(db, bank, { mode: 'present', now: NOW });
    const rows = db.select({ d: transactions.description, c: categories.name, t: transactions.isTransfer })
      .from(transactions).leftJoin(categories, eq(transactions.categoryId, categories.id)).all();
    expect(rows.find((r) => r.d.includes('MERCADONA'))?.c).toBe('Supermercado');
    expect(rows.find((r) => r.d.includes('NOMINA'))?.c).toBe('Nómina');
    expect(rows.filter((r) => r.t).map((r) => r.d).sort()).toEqual(['ahorro', 'transferencia recibida']);
  });
});

describe('usablePsuHeaders', () => {
  it('sends headers only when they cover every required one (case-insensitive)', () => {
    expect(usablePsuHeaders(PSU, ['psu-ip-address'])).toBe(PSU);
    expect(usablePsuHeaders({ 'Psu-User-Agent': 'x' }, ['Psu-Ip-Address'])).toBeUndefined();
    expect(usablePsuHeaders({ 'Psu-User-Agent': 'x' }, [])).toEqual({ 'Psu-User-Agent': 'x' });
    expect(usablePsuHeaders(undefined, [])).toBeUndefined();
  });
});
