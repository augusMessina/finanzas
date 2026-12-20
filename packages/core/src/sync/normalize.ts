import { createHash } from 'node:crypto';
import type { AccountIdentification, EbTransaction } from '../enablebanking/types.ts';
import { isCalendarDate } from '../util/dates.ts';

/** Parses a decimal amount string ("1234.5", "-12.34", "1,234.56") into integer cents without floats. */
export function parseAmountToCents(amount: string | number): number {
  let s = String(amount).trim().replace(/\s/g, '');
  // Tolerate thousands separators: if both , and . appear, the last one is the decimal separator.
  if (s.includes(',') && s.includes('.')) {
    s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }
  const m = /^([+-])?(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (m[2] === '' && (m[3] ?? '') === '')) throw new Error(`Invalid amount: ${JSON.stringify(amount)}`);
  const sign = m[1] === '-' ? -1 : 1;
  const whole = m[2] || '0';
  const frac = (m[3] ?? '').padEnd(3, '0');
  let cents = Number(whole) * 100 + Number(frac.slice(0, 2));
  // Round half away from zero on the third decimal.
  if (Number(frac[2]) >= 5) cents += 1;
  if (!Number.isSafeInteger(cents)) throw new Error(`Amount out of range: ${amount}`);
  return sign * cents === 0 ? 0 : sign * cents;
}

/** Lowercase, strip accents, collapse whitespace. Used for rules and hashing. */
export function normalizeText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeIban(iban: string | null | undefined): string | null {
  if (!iban) return null;
  const s = iban.replace(/\s/g, '').toUpperCase();
  return s || null;
}

function ibanOf(acc: AccountIdentification | null | undefined): string | null {
  return normalizeIban(acc?.iban ?? null);
}

export interface MappedTransaction {
  status: string;
  amountCents: number;
  currency: string;
  date: string;
  bookingDate: string | null;
  valueDate: string | null;
  transactionDate: string | null;
  entryReference: string | null;
  transactionId: string | null;
  description: string;
  normalizedDescription: string;
  counterpartyName: string | null;
  counterpartyIban: string | null;
  mcc: string | null;
  bankTransactionCode: string | null;
  balanceAfterCents: number | null;
  raw: EbTransaction;
}

/** The day of a bank date or timestamp; null when it's missing or isn't a real date. */
function calendarDay(value: string | null | undefined): string | null {
  const day = value?.slice(0, 10);
  return isCalendarDate(day) ? day : null;
}

/** Maps an Enable Banking transaction to our shape (signed cents, best date, counterparty). */
export function mapTransaction(tx: EbTransaction): MappedTransaction {
  const abs = Math.abs(parseAmountToCents(tx.transaction_amount.amount));
  const isDebit = tx.credit_debit_indicator === 'DBIT';
  const amountCents = isDebit ? -abs : abs;

  const bookingDate = calendarDay(tx.booking_date);
  const valueDate = calendarDay(tx.value_date);
  const transactionDate = calendarDay(tx.transaction_date);
  const date = bookingDate ?? valueDate ?? transactionDate;
  if (!date) throw new Error('Transaction has no date');

  const parts = (tx.remittance_information ?? []).map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0 && tx.note) parts.push(tx.note.trim());
  const description = parts.join(' ').replace(/\s+/g, ' ');

  // The other party: who we paid (creditor) for debits, who paid us (debtor) for credits.
  const party = isDebit ? tx.creditor : tx.debtor;
  const partyAccount = isDebit ? tx.creditor_account : tx.debtor_account;

  const btc = tx.bank_transaction_code;
  const bankTransactionCode =
    [btc?.code, btc?.sub_code].filter(Boolean).join('-') || btc?.description || null;

  const bal = tx.balance_after_transaction;

  return {
    status: tx.status,
    amountCents,
    currency: tx.transaction_amount.currency,
    date,
    bookingDate,
    valueDate,
    transactionDate,
    entryReference: tx.entry_reference?.trim() || null,
    transactionId: tx.transaction_id?.trim() || null,
    description,
    normalizedDescription: normalizeText(description),
    counterpartyName: party?.name?.trim() || null,
    counterpartyIban: ibanOf(partyAccount),
    mcc: tx.merchant_category_code?.trim() || null,
    bankTransactionCode,
    balanceAfterCents: bal?.amount != null ? parseAmountToCents(bal.amount) : null,
    raw: tx,
  };
}

export interface KeyedTransaction extends MappedTransaction {
  dedupeKey: string;
}

/**
 * Assigns per-account dedupe keys.
 *
 * - `er:<entry_reference>` when present (Enable Banking: unique + immutable per account).
 * - Otherwise `h:<hash>:<n>`: hash of (account, date, amount, normalized description, status class)
 *   plus an occurrence counter, so two identical same-day purchases stay distinct. The counter is
 *   stable across overlapping fetches because the bank returns the same day's items in the same set.
 *
 * `transaction_id` is deliberately not used: Enable Banking documents it as unstable.
 */
export function assignDedupeKeys(accountId: string, txs: MappedTransaction[]): KeyedTransaction[] {
  const occurrences = new Map<string, number>();
  const usedEr = new Set<string>();
  return txs.map((t) => {
    const pending = t.status !== 'BOOK';
    if (t.entryReference && !pending) {
      const key = `er:${t.entryReference}`;
      if (!usedEr.has(key)) {
        usedEr.add(key);
        return { ...t, dedupeKey: key };
      }
      // Duplicate entry_reference in one batch: fall through to hashing to avoid losing data.
    }
    const base = hashParts([
      accountId,
      pending ? 'P' : 'B',
      t.date,
      String(t.amountCents),
      t.normalizedDescription,
      t.counterpartyName ? normalizeText(t.counterpartyName) : '',
    ]);
    const n = occurrences.get(base) ?? 0;
    occurrences.set(base, n + 1);
    return { ...t, dedupeKey: `${pending ? 'p' : 'h'}:${base}:${n}` };
  });
}

function hashParts(parts: string[]): string {
  return createHash('sha256').update(parts.join('\u001f')).digest('hex').slice(0, 32);
}
