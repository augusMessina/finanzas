import type { BalanceResource } from '../enablebanking/types.ts';
import { parseAmountToCents } from './normalize.ts';

/**
 * Preference order for the single "current balance" we show and snapshot.
 * Booked balances first (what's actually on the account), then available/expected ones.
 */
const PREFERENCE = ['ITBD', 'CLBD', 'XPCD', 'ITAV', 'CLAV', 'OPBD', 'OPAV', 'VALU', 'PRCD', 'FWAV', 'INFO', 'OTHR'];

export interface PickedBalance {
  amountCents: number;
  currency: string;
  balanceType: string;
}

export function pickBalance(balances: BalanceResource[], currency?: string): PickedBalance | null {
  const candidates = balances.filter(
    (b) => b.balance_amount?.amount != null && (!currency || b.balance_amount.currency === currency),
  );
  const pool = candidates.length ? candidates : balances.filter((b) => b.balance_amount?.amount != null);
  if (pool.length === 0) return null;
  const rank = (t: string) => {
    const i = PREFERENCE.indexOf(t);
    return i === -1 ? PREFERENCE.length : i;
  };
  const best = [...pool].sort((a, b) => rank(a.balance_type) - rank(b.balance_type))[0]!;
  return {
    amountCents: parseAmountToCents(best.balance_amount.amount),
    currency: best.balance_amount.currency,
    balanceType: best.balance_type,
  };
}
