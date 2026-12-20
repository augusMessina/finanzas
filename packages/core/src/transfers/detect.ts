import { eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { accounts, ownIbans, settings, transactions } from '../db/schema.ts';
import { normalizeIban, normalizeText } from '../sync/normalize.ts';
import { daysBetween } from '../util/dates.ts';
import { CodedError } from '../util/coded.ts';

/** Both legs of a transfer must be booked within this many days of each other. */
export const TRANSFER_MAX_DAYS = 3;

/** Wording banks use for transfers. Word-bounded so "supahorroma" isn't "ahorro". */
const TRANSFER_WORDS = /\b(?:transf\w*|traspaso\w*|trf|ahorros?|envio|enviada|recibida)\b/;

export interface TransferCandidate {
  id: number;
  accountId: string;
  accountIban: string | null;
  amountCents: number;
  date: string;
  normalizedDescription: string;
  counterpartyName: string | null;
  counterpartyIban: string | null;
  bankTransactionCode: string | null;
  mcc: string | null;
}

export interface TransferContext {
  /** IBANs of linked accounts plus the ones configured in Ajustes. */
  ownIbans: Set<string>;
  /** Token sets of the user's own name(s), e.g. {lucia, romero}. */
  ownerNames: Set<string>[];
}

export interface TransferResult {
  pairs: [number, number][];
  singles: number[];
}

/** Splits a person/holder name into a set of normalized tokens ("ROMERO;LUCIA" → {lucia, romero}). */
export function nameTokens(name: string): Set<string> {
  return new Set(
    normalizeText(name)
      .split(/[\s;,.]+/)
      .filter((t) => t.length > 1),
  );
}

/** True if the counterparty is the user: all owner tokens present, at most one extra (e.g. a middle name). */
export function isOwnerName(counterparty: string | null, owners: Set<string>[]): boolean {
  if (!counterparty) return false;
  const cp = nameTokens(counterparty);
  return owners.some((o) => o.size >= 2 && [...o].every((t) => cp.has(t)) && cp.size - o.size <= 1);
}

function looksLikeCardPayment(t: TransferCandidate): boolean {
  return t.mcc != null || /CCRD|POSD|CWDL/.test(t.bankTransactionCode ?? '');
}

function pointsToOwnAccount(t: TransferCandidate, ctx: TransferContext): boolean {
  const iban = t.counterpartyIban;
  return iban != null && iban !== t.accountIban && ctx.ownIbans.has(iban);
}

/** The movement names someone else as the other party, so it can't be a move between own accounts. */
function namesSomeoneElse(t: TransferCandidate, ctx: TransferContext): boolean {
  return !!t.counterpartyName?.trim() && !isOwnerName(t.counterpartyName, ctx.ownerNames) && !pointsToOwnAccount(t, ctx);
}

function hasTransferEvidence(t: TransferCandidate, ctx: TransferContext): boolean {
  return (
    pointsToOwnAccount(t, ctx) ||
    isOwnerName(t.counterpartyName, ctx.ownerNames) ||
    TRANSFER_WORDS.test(t.normalizedDescription)
  );
}

/**
 * Pure detection.
 *
 * Pairs: an outflow and an inflow of the same amount on two different own accounts, at most
 * 3 days apart, where at least one side looks like a transfer (counterparty is an own IBAN or the
 * user's own name, or transfer wording) and neither side names somebody else as the counterparty.
 * Closest dates pair first; each transaction pairs once.
 *
 * Singles: unpaired movements to/from an own IBAN or the user's own name (e.g. to MyInvestor or an
 * account that isn't linked).
 */
export function findTransfers(cands: TransferCandidate[], ctx: TransferContext): TransferResult {
  const eligible = cands.filter((t) => t.amountCents !== 0 && !looksLikeCardPayment(t));
  const creditsByAmount = new Map<number, TransferCandidate[]>();
  for (const t of eligible) {
    if (t.amountCents > 0) {
      const list = creditsByAmount.get(t.amountCents) ?? [];
      list.push(t);
      creditsByAmount.set(t.amountCents, list);
    }
  }

  const options: { d: TransferCandidate; c: TransferCandidate; gap: number }[] = [];
  for (const d of eligible) {
    if (d.amountCents >= 0) continue;
    for (const c of creditsByAmount.get(-d.amountCents) ?? []) {
      if (c.accountId === d.accountId) continue;
      const gap = Math.abs(daysBetween(new Date(d.date), new Date(c.date)));
      if (gap > TRANSFER_MAX_DAYS) continue;
      if (!hasTransferEvidence(d, ctx) && !hasTransferEvidence(c, ctx)) continue;
      if (namesSomeoneElse(d, ctx) || namesSomeoneElse(c, ctx)) continue;
      options.push({ d, c, gap });
    }
  }
  options.sort((a, b) => a.gap - b.gap || a.d.id - b.d.id || a.c.id - b.c.id);

  const used = new Set<number>();
  const pairs: [number, number][] = [];
  for (const { d, c } of options) {
    if (used.has(d.id) || used.has(c.id)) continue;
    used.add(d.id);
    used.add(c.id);
    pairs.push([d.id, c.id]);
  }

  const singles = eligible
    .filter((t) => !used.has(t.id) && (pointsToOwnAccount(t, ctx) || isOwnerName(t.counterpartyName, ctx.ownerNames)))
    .map((t) => t.id);

  return { pairs, singles };
}

export const OWNER_NAMES_SETTING = 'owner_names';

/** Own IBANs (linked accounts + configured) and the user's names (account holder names + configured). */
export function loadTransferContext(db: Db): TransferContext {
  const accs = db.select({ iban: accounts.iban, name: accounts.name }).from(accounts).all();
  const ibans = new Set<string>();
  for (const a of accs) if (a.iban) ibans.add(a.iban);
  for (const o of db.select().from(ownIbans).all()) {
    const n = normalizeIban(o.iban);
    if (n) ibans.add(n);
  }
  const configured = db.select().from(settings).where(eq(settings.key, OWNER_NAMES_SETTING)).get()?.value;
  const names = [...accs.map((a) => a.name), ...(Array.isArray(configured) ? configured : [])]
    .filter((n): n is string => typeof n === 'string' && n.trim() !== '')
    .map(nameTokens)
    .filter((s) => s.size >= 2);
  const unique = new Map(names.map((s) => [[...s].sort().join(' '), s]));
  return { ownIbans: ibans, ownerNames: [...unique.values()] };
}

/**
 * Re-runs detection over all transactions. Automatic tags are recomputed from scratch;
 * manual decisions (transferSource = 'manual') are never changed.
 */
export function detectTransfers(db: Db): TransferResult {
  const ctx = loadTransferContext(db);
  return db.transaction((tx) => {
    tx.update(transactions)
      .set({ isTransfer: false, transferSource: null, transferPairId: null })
      .where(eq(transactions.transferSource, 'auto'))
      .run();
    const cands = tx
      .select({
        id: transactions.id,
        accountId: transactions.accountId,
        accountIban: accounts.iban,
        amountCents: transactions.amountCents,
        date: transactions.date,
        normalizedDescription: transactions.normalizedDescription,
        counterpartyName: transactions.counterpartyName,
        counterpartyIban: transactions.counterpartyIban,
        bankTransactionCode: transactions.bankTransactionCode,
        mcc: transactions.mcc,
      })
      .from(transactions)
      .innerJoin(accounts, eq(transactions.accountId, accounts.id))
      .where(isNull(transactions.transferSource))
      .all();

    const result = findTransfers(cands, ctx);
    for (const [a, b] of result.pairs) {
      tx.update(transactions).set({ isTransfer: true, transferSource: 'auto', transferPairId: b }).where(eq(transactions.id, a)).run();
      tx.update(transactions).set({ isTransfer: true, transferSource: 'auto', transferPairId: a }).where(eq(transactions.id, b)).run();
    }
    for (const id of result.singles) {
      tx.update(transactions).set({ isTransfer: true, transferSource: 'auto', transferPairId: null }).where(eq(transactions.id, id)).run();
    }
    return result;
  });
}

/**
 * Manual override. Unmarking one leg of a detected pair also unmarks the other leg, since a pair
 * is only a transfer if both sides are.
 */
export function setTransfer(db: Db, transactionId: number, isTransfer: boolean): void {
  db.transaction((tx) => {
    const t = tx.select().from(transactions).where(eq(transactions.id, transactionId)).get();
    if (!t) throw new Error(`Transaction ${transactionId} not found`);
    tx.update(transactions)
      .set({ isTransfer, transferSource: 'manual', transferPairId: isTransfer ? t.transferPairId : null })
      .where(eq(transactions.id, transactionId))
      .run();
    if (!isTransfer && t.transferPairId != null) {
      tx.update(transactions)
        .set({ isTransfer: false, transferSource: 'manual', transferPairId: null })
        .where(eq(transactions.id, t.transferPairId))
        .run();
    }
  });
}

/** Clears a manual decision so automatic detection applies again. */
export function resetTransfer(db: Db, transactionId: number): void {
  db.update(transactions)
    .set({ isTransfer: false, transferSource: null, transferPairId: null })
    .where(eq(transactions.id, transactionId))
    .run();
  detectTransfers(db);
}

export function listOwnIbans(db: Db) {
  return db.select().from(ownIbans).all();
}

export function addOwnIban(db: Db, iban: string, label?: string): void {
  const n = normalizeIban(iban);
  if (!n || !/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(n)) throw new CodedError('errors.badIban');
  db.insert(ownIbans).values({ iban: n, label: label ?? null }).onConflictDoUpdate({ target: ownIbans.iban, set: { label: label ?? null } }).run();
  detectTransfers(db);
}

export function removeOwnIban(db: Db, iban: string): void {
  db.delete(ownIbans).where(eq(ownIbans.iban, normalizeIban(iban) ?? iban)).run();
  detectTransfers(db);
}

export function setOwnerNames(db: Db, names: string[]): void {
  const clean = names.map((n) => n.trim()).filter(Boolean);
  db.insert(settings)
    .values({ key: OWNER_NAMES_SETTING, value: clean })
    .onConflictDoUpdate({ target: settings.key, set: { value: clean } })
    .run();
  detectTransfers(db);
}
