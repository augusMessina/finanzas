import type { TransactionRow } from '@finanzas/core';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { CatIcon } from '../lib/categories.tsx';
import { money, shortDate, signed } from '../lib/format.ts';

export const isPending = (t: TransactionRow) => t.status !== 'BOOK';

/** Amount colour: money in is green, transfers and pending are muted (via row classes). */
export function amountClass(t: TransactionRow) {
  return t.amountCents > 0 && !t.isTransfer ? 'text-in' : '';
}
export const amountText = (t: TransactionRow) => (t.isTransfer ? money(t.amountCents) : signed(t.amountCents));

/** Compact row for Resumen's "Últimos movimientos". */
export function TxRow({ t, isNew }: { t: TransactionRow; isNew?: boolean }) {
  const { t: tr } = useTranslation();
  const pending = isPending(t);
  const sub = `${t.isTransfer ? tr('tx.transfer') : (t.categoryName ?? tr('categories.uncategorized'))} · ${shortDate(t.date)}`;
  const badge = isNew ? (
    <span className="badge new">{tr('tx.new')}</span>
  ) : pending ? (
    <span className="badge pend">{tr('tx.pending')}</span>
  ) : t.isTransfer ? (
    <span className="badge">{tr('tx.transfer')}</span>
  ) : null;
  return (
    <Link className={`txrow ${pending ? 'pending' : ''} ${t.isTransfer ? 'transfer' : ''}`} to={`/movimientos?q=${encodeURIComponent(t.description)}`}>
      <CatIcon cat={t.categoryId ? { color: t.categoryColor, icon: t.categoryIcon } : null} transfer={t.isTransfer} />
      <span className="flex min-w-0 flex-col">
        <span className="txd">{t.description}</span>
        <span className="txs">{sub}</span>
      </span>
      <span>{badge}</span>
      <span className={`amt ${amountClass(t)}`}>{amountText(t)}</span>
    </Link>
  );
}
