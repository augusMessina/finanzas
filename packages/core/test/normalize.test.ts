import { describe, expect, it } from 'vitest';
import { pickBalance } from '../src/sync/balances.ts';
import {
  assignDedupeKeys,
  mapTransaction,
  normalizeIban,
  normalizeText,
  parseAmountToCents,
} from '../src/sync/normalize.ts';
import type { EbTransaction } from '../src/enablebanking/types.ts';
import { fixture } from './helpers.ts';

describe('parseAmountToCents', () => {
  it.each([
    ['54.37', 5437],
    ['2350.00', 235000],
    ['2350', 235000],
    ['0.1', 10],
    ['-12.34', -1234],
    ['+7.5', 750],
    ['1,234.56', 123456],
    ['1.234,56', 123456],
    ['12,5', 1250],
    ['0.005', 1],
    ['0.004', 0],
    ['-0.00', 0],
    ['.99', 99],
    ['19.99', 1999], // classic float trap: 19.99 * 100 = 1998.9999…
  ])('%s → %d', (input, expected) => {
    expect(parseAmountToCents(input)).toBe(expected);
  });

  it.each(['', 'abc', '1.2.3', '-', '12€'])('rejects %j', (input) => {
    expect(() => parseAmountToCents(input)).toThrow();
  });
});

describe('normalizeText / normalizeIban', () => {
  it('lowercases, strips accents and collapses spaces', () => {
    expect(normalizeText('  COMPRA   Tarj.  MERCADONA ÁVILA  ')).toBe('compra tarj. mercadona avila');
  });
  it('normalizes IBANs', () => {
    expect(normalizeIban('es91 2100 0418 4502 0005 1332')).toBe('ES9121000418450200051332');
    expect(normalizeIban('')).toBeNull();
    expect(normalizeIban(undefined)).toBeNull();
  });
});

describe('mapTransaction', () => {
  const page = fixture('transactions-page1.json');

  it('maps a card payment (debit → negative, creditor is counterparty)', () => {
    const m = mapTransaction(page.transactions[0]);
    expect(m).toMatchObject({
      status: 'BOOK',
      amountCents: -5437,
      currency: 'EUR',
      date: '2026-11-25',
      transactionDate: '2026-11-24',
      entryReference: '20261125-0001',
      transactionId: 'tx-volatile-1',
      description: 'COMPRA TARJ. 5540XXXXXXXX1234 MERCADONA PLAZA ÁLAMO',
      normalizedDescription: 'compra tarj. 5540xxxxxxxx1234 mercadona plaza alamo',
      counterpartyName: 'MERCADONA S.A.',
      mcc: '5411',
      bankTransactionCode: 'PMNT-CCRD',
      balanceAfterCents: 214563,
    });
  });

  it('maps a salary credit (debtor is counterparty, IBAN normalized)', () => {
    const m = mapTransaction(page.transactions[1]);
    expect(m.amountCents).toBe(235000);
    expect(m.counterpartyName).toBe('ACME SOFTWARE SL');
    expect(m.counterpartyIban).toBe('ES9121000418450200051332');
  });

  it('uses the sign from credit_debit_indicator even if amount is signed', () => {
    const t: EbTransaction = {
      transaction_amount: { currency: 'EUR', amount: '-10.00' },
      credit_debit_indicator: 'DBIT',
      status: 'BOOK',
      booking_date: '2026-01-01',
    };
    expect(mapTransaction(t).amountCents).toBe(-1000);
    expect(mapTransaction({ ...t, credit_debit_indicator: 'CRDT' }).amountCents).toBe(1000);
  });

  it('falls back to value/transaction date for pending items', () => {
    const page3 = fixture('transactions-page3.json');
    const m = mapTransaction(page3.transactions[0]);
    expect(m.status).toBe('PDNG');
    expect(m.date).toBe('2026-11-28');
    expect(m.bookingDate).toBeNull();
  });

  it('ignores dates that are not real days', () => {
    const tx = { transaction_amount: { currency: 'EUR', amount: '1' }, credit_debit_indicator: 'DBIT', status: 'BOOK' } as const;
    expect(mapTransaction({ ...tx, booking_date: '2026-02-30', value_date: '2026-03-01T00:00:00Z' })).toMatchObject({ date: '2026-03-01', bookingDate: null });
    expect(() => mapTransaction({ ...tx, booking_date: 'soon' })).toThrow(/no date/);
  });

  it('throws when there is no date at all', () => {
    expect(() =>
      mapTransaction({
        transaction_amount: { currency: 'EUR', amount: '1' },
        credit_debit_indicator: 'DBIT',
        status: 'BOOK',
      }),
    ).toThrow(/no date/);
  });
});

describe('assignDedupeKeys', () => {
  const page = fixture('transactions-page1.json');
  const mapped = page.transactions.map(mapTransaction);

  it('uses entry_reference for booked items, never transaction_id', () => {
    const [first] = assignDedupeKeys('acc1', mapped);
    expect(first!.dedupeKey).toBe('er:20261125-0001');
  });

  it('keeps two identical same-day purchases apart with an occurrence counter', () => {
    const keys = assignDedupeKeys('acc1', mapped).map((k) => k.dedupeKey);
    expect(keys[2]).toMatch(/^h:[0-9a-f]{32}:0$/);
    expect(keys[3]).toMatch(/^h:[0-9a-f]{32}:1$/);
    expect(keys[2]!.slice(0, -2)).toBe(keys[3]!.slice(0, -2));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('is stable across fetches (same input → same keys)', () => {
    const a = assignDedupeKeys('acc1', mapped).map((k) => k.dedupeKey);
    const b = assignDedupeKeys('acc1', page.transactions.map(mapTransaction)).map((k) => k.dedupeKey);
    expect(b).toEqual(a);
  });

  it('is stable even if transaction_id changes between fetches', () => {
    const changed = mapped.map((m: any) => ({ ...m, transactionId: 'different' }));
    expect(assignDedupeKeys('acc1', changed).map((k) => k.dedupeKey)).toEqual(
      assignDedupeKeys('acc1', mapped).map((k) => k.dedupeKey),
    );
  });

  it('scopes hashes per account', () => {
    const a = assignDedupeKeys('acc1', mapped)[2]!.dedupeKey;
    const b = assignDedupeKeys('acc2', mapped)[2]!.dedupeKey;
    expect(a).not.toBe(b);
  });

  it('gives pending items a separate key space, ignoring entry_reference', () => {
    const pending = { ...mapped[0], status: 'PDNG' };
    const [k] = assignDedupeKeys('acc1', [pending]);
    expect(k!.dedupeKey).toMatch(/^p:/);
  });

  it('does not drop items that share an entry_reference within one batch', () => {
    const dup = [mapped[0], { ...mapped[0], amountCents: -100 }];
    const keys = assignDedupeKeys('acc1', dup).map((k) => k.dedupeKey);
    expect(keys[0]).toBe('er:20261125-0001');
    expect(keys[1]).toMatch(/^h:/);
  });
});

describe('pickBalance', () => {
  it('prefers booked balances over available ones', () => {
    const b = pickBalance(fixture('balances.json').balances, 'EUR');
    expect(b).toEqual({ amountCents: 214563, currency: 'EUR', balanceType: 'CLBD' });
  });
  it('returns null with no balances', () => {
    expect(pickBalance([])).toBeNull();
  });
});
