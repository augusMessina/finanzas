import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '../src/db/client.ts';
import { accounts, connections, transactions } from '../src/db/schema.ts';
import { normalizeText } from '../src/sync/normalize.ts';
import {
  addOwnIban,
  detectTransfers,
  findTransfers,
  isOwnerName,
  loadTransferContext,
  nameTokens,
  resetTransfer,
  setOwnerNames,
  setTransfer,
  type TransferCandidate,
  type TransferContext,
} from '../src/transfers/detect.ts';
import { memoryDb } from './helpers.ts';

const OWNER = [nameTokens('Lucia Romero')];
const ctx: TransferContext = { ownIbans: new Set(['ES1111', 'ES2222', 'ES9999']), ownerNames: OWNER };

let nextId = 1;
function c(accountId: string, amountCents: number, date: string, desc = '', counterpartyName: string | null = null, extra: Partial<TransferCandidate> = {}): TransferCandidate {
  return {
    id: nextId++,
    accountId,
    accountIban: accountId === 'caixa' ? 'ES1111' : accountId === 'savings' ? 'ES2222' : null,
    amountCents,
    date,
    normalizedDescription: normalizeText(desc),
    counterpartyName,
    counterpartyIban: null,
    bankTransactionCode: 'PMNT',
    mcc: null,
    ...extra,
  };
}

describe('owner name matching', () => {
  it('matches the same tokens in any order and separator', () => {
    for (const n of ['ROMERO LUCIA', 'Lucia Romero', 'LUCIA;ROMERO', 'ROMERO  LUCIA', 'Lucia Romero García']) {
      expect(isOwnerName(n, OWNER), n).toBe(true);
    }
  });
  it('does not match relatives or other people', () => {
    for (const n of ['PEDRO LUIS;ROMERO', 'Pablo Romero', 'LUCIA', 'Lucia Romero Lopez Perez', null]) {
      expect(isOwnerName(n, OWNER), String(n)).toBe(false);
    }
  });
});

describe('findTransfers', () => {
  it('pairs own transfers across accounts, including a 1-day booking gap', () => {
    const out = c('caixa', -300_000, '2026-11-03', 'ahorro', 'Lucia Romero');
    const inn = c('savings', 300_000, '2026-11-04', 'transferencia de lucia romero, concepto ahorro', 'LUCIA ROMERO');
    const r = findTransfers([out, inn], ctx);
    expect(r.pairs).toEqual([[out.id, inn.id]]);
    expect(r.singles).toEqual([]);
  });

  it('pairs on transfer wording alone, with no names', () => {
    const out = c('regular', -2000, '2026-11-09', 'transferencia a favor de cuenta ahorro');
    const inn = c('savings', 2000, '2026-11-09', 'abono');
    expect(findTransfers([out, inn], ctx).pairs).toEqual([[out.id, inn.id]]);
  });

  it('does not pair a coincidence without transfer evidence', () => {
    const purchase = c('caixa', -5000, '2026-11-09', 'mercadona');
    const bizumIn = c('savings', 5000, '2026-11-09', 'cena', 'MARIA;PEREZ');
    expect(findTransfers([purchase, bizumIn], ctx)).toEqual({ pairs: [], singles: [] });
  });

  it('never pairs card payments or same-account movements, or beyond 3 days', () => {
    const card = c('caixa', -2000, '2026-11-01', 'ahorro', null, { bankTransactionCode: 'PMNT-CCRD' });
    const inn = c('savings', 2000, '2026-11-01', 'transferencia');
    expect(findTransfers([card, inn], ctx).pairs).toEqual([]);

    const a = c('caixa', -2000, '2026-11-01', 'transferencia');
    const b = c('caixa', 2000, '2026-11-01', 'transferencia');
    expect(findTransfers([a, b], ctx).pairs).toEqual([]);

    const far1 = c('caixa', -2000, '2026-11-01', 'transferencia');
    const far2 = c('savings', 2000, '2026-11-05', 'transferencia');
    expect(findTransfers([far1, far2], ctx).pairs).toEqual([]);
  });

  it('pairs one-to-one, closest dates first', () => {
    const out1 = c('caixa', -2000, '2026-11-01', 'traspaso');
    const out2 = c('caixa', -2000, '2026-11-03', 'traspaso');
    const in1 = c('savings', 2000, '2026-11-03', 'traspaso');
    const r = findTransfers([out1, out2, in1], ctx);
    expect(r.pairs).toEqual([[out2.id, in1.id]]);
  });

  it('flags single-sided transfers to own IBANs or the own name (unlinked accounts)', () => {
    const toMyInvestor = c('caixa', -100_000, '2026-11-10', 'inversion', null, { counterpartyIban: 'ES9999' });
    const fromSelf = c('savings', 1000, '2026-11-03', 'transferencia inmediata', 'Lucia Romero');
    const toOwnIbanOfSameAccount = c('caixa', 1000, '2026-11-03', 'abono', null, { counterpartyIban: 'ES1111' });
    const other = c('caixa', -1000, '2026-11-03', 'transferencia', 'Pablo Romero');
    const r = findTransfers([toMyInvestor, fromSelf, toOwnIbanOfSameAccount, other], ctx);
    // `other` (to a relative) has the same amount and date as `fromSelf` but must not pair with it.
    expect(r.singles.sort((x, y) => x - y)).toEqual([toMyInvestor.id, fromSelf.id]);
    expect(r.pairs).toEqual([]);
  });

  it('pairs when the other side has no counterparty, but not when it names a third party', () => {
    const out = c('caixa', -1000, '2026-11-03', 'ahorros prueba', 'Lucia Romero');
    const inn = c('savings', 1000, '2026-11-03', 'transferencia inmediata', null);
    expect(findTransfers([out, inn], ctx).pairs).toEqual([[out.id, inn.id]]);
    const toFriend = c('caixa', -1000, '2026-11-03', 'transferencia', 'JUAN GARCIA');
    const inn2 = c('savings', 1000, '2026-11-03', 'transferencia', null);
    expect(findTransfers([toFriend, inn2], ctx).pairs).toEqual([]);
  });

  it('does not treat "supahorroma" as the word "ahorro"', () => {
    const out = c('caixa', -4500, '2026-09-03', 'grupo supahorroma');
    const inn = c('savings', 4500, '2026-09-03', 'devolucion');
    expect(findTransfers([out, inn], ctx).pairs).toEqual([]);
  });
});

function setupDb(): Db {
  const db = memoryDb();
  db.insert(connections).values([
    { id: 'cx', aspspName: 'CaixaBank', aspspCountry: 'ES' },
    { id: 'ob', aspspName: 'Openbank', aspspCountry: 'ES' },
  ]).run();
  db.insert(accounts).values([
    { id: 'caixa', connectionId: 'cx', name: 'Lucia Romero', iban: 'ES1111' },
    { id: 'savings', connectionId: 'ob', name: 'ROMERO  LUCIA', iban: 'ES2222' },
  ]).run();
  return db;
}

function insert(db: Db, accountId: string, amountCents: number, date: string, desc: string, counterpartyName: string | null = null) {
  return db
    .insert(transactions)
    .values({ accountId, dedupeKey: `k${nextId++}`, status: 'BOOK', amountCents, currency: 'EUR', date, description: desc, normalizedDescription: normalizeText(desc), counterpartyName, raw: {} })
    .returning()
    .get().id;
}

const get = (db: Db, id: number) => db.select().from(transactions).where(eq(transactions.id, id)).get()!;

describe('detectTransfers (db)', () => {
  it('derives owner names and IBANs from linked accounts and settings', () => {
    const db = setupDb();
    addOwnIban(db, 'es76 0000 0000 0000 0000 0001');
    setOwnerNames(db, ['Lucia M. Romero']);
    const ctx = loadTransferContext(db);
    expect([...ctx.ownIbans].sort()).toEqual(['ES1111', 'ES2222', 'ES7600000000000000000001']);
    expect(ctx.ownerNames.map((s) => [...s].sort().join(' ')).sort()).toEqual(['lucia romero']);
    expect(() => addOwnIban(db, 'not-an-iban')).toThrow();
  });

  it('tags pairs, is idempotent and keeps manual decisions', () => {
    const db = setupDb();
    const out = insert(db, 'caixa', -300_000, '2026-11-03', 'ahorro', 'Lucia Romero');
    const inn = insert(db, 'savings', 300_000, '2026-11-04', 'transferencia de lucia romero', 'LUCIA ROMERO');
    const rent = insert(db, 'caixa', -90000, '2026-11-01', 'alq.mes', 'AGENCIA');

    detectTransfers(db);
    detectTransfers(db);
    expect(get(db, out)).toMatchObject({ isTransfer: true, transferSource: 'auto', transferPairId: inn });
    expect(get(db, inn)).toMatchObject({ isTransfer: true, transferSource: 'auto', transferPairId: out });
    expect(get(db, rent).isTransfer).toBe(false);

    // Unmarking one leg unmarks both and survives re-detection.
    setTransfer(db, out, false);
    detectTransfers(db);
    expect(get(db, out)).toMatchObject({ isTransfer: false, transferSource: 'manual', transferPairId: null });
    expect(get(db, inn)).toMatchObject({ isTransfer: false, transferSource: 'manual', transferPairId: null });

    // Manually marking something as a transfer sticks.
    setTransfer(db, rent, true);
    detectTransfers(db);
    expect(get(db, rent)).toMatchObject({ isTransfer: true, transferSource: 'manual' });

    // Reset hands it back to automatic detection.
    resetTransfer(db, out);
    resetTransfer(db, inn);
    expect(get(db, out)).toMatchObject({ isTransfer: true, transferSource: 'auto', transferPairId: inn });
  });
});
