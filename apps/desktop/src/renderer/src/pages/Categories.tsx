import type { CategoryTotal } from '@finanzas/core';
import { useQueries } from '@tanstack/react-query';
import { ChartPie } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { BigMoney, Empty, ErrorBox, PageHeader, Seg, Skel } from '../components/ui.tsx';
import { api, useApi } from '../lib/api.ts';
import { CatIcon } from '../lib/categories.tsx';
import { addMonths, currentMonth, euros0, money, monthBounds, monthName, monthsBetween, monthShort, shortDate, signed } from '../lib/format.ts';

type Side = 'spending' | 'income' | 'neutral';
// Keys under `categoriesPage.side.<side>`.
const SIDES = ['spending', 'income', 'neutral'] as const satisfies readonly Side[];
interface Row {
  key: string;
  categoryId: number | null;
  name: string;
  color: string;
  icon: string | null;
  values: number[];
  total: number;
  /** Neutral side: all-time balance up to today (money still held). */
  balance: number;
}

export function Categories() {
  const { t } = useTranslation();
  const [side, setSide] = useState<Side>('spending');
  const [span, setSpan] = useState<6 | 12>(6);
  const last = currentMonth();
  const all12 = monthsBetween(addMonths(last, -11), last);

  const queries = useQueries({
    queries: all12.map((m) => ({
      queryKey: ['categories:totals', { ...monthBounds(m), side }],
      queryFn: () => api['categories:totals']({ ...monthBounds(m), side }),
    })),
  });
  const neutral = side === 'neutral';
  // Neutral categories: the all-time net is what's still held for someone else.
  const balances = useApi('categories:totals', [{ to: monthBounds(last).to, side: 'neutral' }], { enabled: neutral });
  const balanceOf = (id: number | null) => (balances.data ?? []).find((c) => c.categoryId === id)?.amount ?? 0;
  const error = queries.find((q) => q.error)?.error ?? (neutral ? balances.error : null);
  const loading = queries.some((q) => q.isLoading) || (neutral && balances.isLoading);

  const map = new Map<string, Row>();
  queries.forEach((q, i) => {
    for (const c of (q.data ?? []) as CategoryTotal[]) {
      const key = String(c.categoryId ?? 'none');
      let r = map.get(key);
      if (!r) map.set(key, (r = { key, categoryId: c.categoryId, name: c.name, color: c.color, icon: c.icon, values: all12.map(() => 0), total: 0, balance: balanceOf(c.categoryId) }));
      r.values[i] = c.amount;
    }
  });
  // A neutral category still holding money shows even without movements in the last 12 months.
  if (neutral) {
    for (const c of balances.data ?? []) {
      const key = String(c.categoryId ?? 'none');
      if (!map.has(key)) map.set(key, { key, categoryId: c.categoryId, name: c.name, color: c.color, icon: c.icon, values: all12.map(() => 0), total: 0, balance: c.amount });
    }
  }
  const rows12 = [...map.values()];

  const months = all12.slice(12 - span);
  const rows = rows12
    .map((r) => {
      const values = r.values.slice(12 - span);
      return { ...r, values, total: values.reduce((s, v) => s + v, 0) };
    })
    .filter((r) => r.values.some((v) => v !== 0) || (neutral && r.balance !== 0))
    .sort((a, b) => (neutral ? b.balance - a.balance : b.total - a.total));
  const colTotals = months.map((_, i) => rows.reduce((s, r) => s + r.values[i]!, 0));
  const grand = colTotals.reduce((s, v) => s + v, 0);
  const grandBalance = rows.reduce((s, r) => s + r.balance, 0);
  const fmt = (v: number) => (neutral ? (v > 0 ? `+${euros0(v)}` : v < 0 ? `−${euros0(-v)}` : euros0(0)) : euros0(v));

  const [selKey, setSelKey] = useState<string | null>(null);
  const [selMonth, setSelMonth] = useState(last);
  const sel = rows12.find((r) => r.key === selKey) ?? rows12.find((r) => r.key === rows[0]?.key) ?? null;
  const rowName = (r: Row) => (r.categoryId ? r.name : t('categories.uncategorized'));

  return (
    <>
      <PageHeader title={t('nav.categories')}>
        <Seg label={t('categoriesPage.type')} value={side} onChange={setSide} options={SIDES.map((s) => ({ value: s, label: t(`categoriesPage.side.${s}.tab`) }))} />
        <Seg
          label={t('categoriesPage.period')}
          value={span}
          onChange={setSpan}
          options={[
            { value: 6, label: t('categoriesPage.months', { count: 6 }) },
            { value: 12, label: t('categoriesPage.months', { count: 12 }) },
          ]}
        />
      </PageHeader>
      {error ? (
        <ErrorBox error={error} onRetry={() => queries.forEach((q) => void q.refetch())} />
      ) : loading ? (
        <section className="card flex flex-col gap-2" aria-busy="true">
          {Array.from({ length: 10 }, (_, i) => <Skel key={i} h={34} r={8} />)}
        </section>
      ) : rows.length === 0 ? (
        <section className="card">
          <Empty icon={<ChartPie size={24} />} title={t(`categoriesPage.side.${side}.empty`)}>
            {neutral ? t('categoriesPage.emptyNeutralBody') : t('categoriesPage.emptyBody')}
          </Empty>
        </section>
      ) : (
        <div className="grid items-start gap-4" style={{ gridTemplateColumns: 'minmax(0, 1fr) 360px' }}>
          <section className="card" aria-labelledby="hm-t" style={{ padding: '20px 18px 18px' }}>
            <div className="mb-3.5 flex items-baseline justify-between px-1">
              <h2 id="hm-t" className="h2">{t(`categoriesPage.side.${side}.title`)}</h2>
              <p className="m-0 text-xs font-semibold text-muted">{neutral ? t('categoriesPage.neutralNote') : t('categoriesPage.note')}</p>
            </div>
            <div className="hm" role="table" aria-label={t(`categoriesPage.side.${side}.aria`)} style={{ gridTemplateColumns: `184px repeat(${months.length}, minmax(0, 1fr)) minmax(0, 1fr) minmax(0, 1.1fr)` }}>
              <span className="h" style={{ textAlign: 'left', paddingLeft: 6 }}>{t('categoriesPage.category')}</span>
              {months.map((m) => <span key={m} className="h">{monthShort(m)}</span>)}
              <span className="h">{neutral ? t('categoriesPage.net') : t('categoriesPage.average')}</span>
              <span className="h">{neutral ? t('categoriesPage.balance') : t('categoriesPage.total')}</span>
              {rows.map((r) => {
                const max = Math.max(...r.values.map((v) => (neutral ? Math.abs(v) : v)), 1);
                return (
                  <div key={r.key} role="row" style={{ display: 'contents' }}>
                    <button type="button" className={`rowname ${sel?.key === r.key ? 'sel' : ''}`} onClick={() => setSelKey(r.key)}>
                      <CatIcon cat={r.categoryId ? r : null} size="sm" />
                      <span className="truncate">{rowName(r)}</span>
                    </button>
                    {r.values.map((v, i) => (
                      <button
                        key={months[i]}
                        type="button"
                        className={`cell ${v === 0 ? 'zero' : v < 0 && !neutral ? 'neg' : ''}`}
                        style={{ background: v > 0 || (neutral && v < 0) ? `color-mix(in srgb, ${r.color} ${Math.round((0.1 + (0.5 * Math.abs(v)) / max) * 100)}%, transparent)` : 'transparent' }}
                        onClick={() => (setSelKey(r.key), setSelMonth(months[i]!))}
                        aria-label={`${rowName(r)}, ${monthName(months[i]!)}: ${neutral ? signed(v) : money(v)}`}
                      >
                        {v === 0 ? '—' : neutral ? fmt(v) : v < 0 ? `+${euros0(-v)}` : euros0(v)}
                      </button>
                    ))}
                    <span className="cell sum">{neutral ? fmt(r.total) : euros0(r.total / months.length)}</span>
                    <span className="cell sum font-extrabold">{neutral ? euros0(r.balance) : euros0(r.total)}</span>
                  </div>
                );
              })}
              <span className="rowname" style={{ fontWeight: 800, cursor: 'default' }}>{t(`categoriesPage.side.${side}.total`)}</span>
              {colTotals.map((v, i) => <span key={months[i]} className="cell font-extrabold">{fmt(v)}</span>)}
              <span className="cell font-extrabold">{neutral ? fmt(grand) : euros0(grand / months.length)}</span>
              <span className="cell font-extrabold">{neutral ? euros0(grandBalance) : euros0(grand)}</span>
            </div>
            <p className="mx-1.5 mt-3.5 mb-0 text-xs text-muted">
              {neutral ? t('categoriesPage.footNeutral') : t('categoriesPage.foot')}
            </p>
          </section>
          {sel && <Detail row={sel} months={all12} month={selMonth} side={side} />}
        </div>
      )}
    </>
  );
}

function Detail({ row, months, month, side }: { row: Row; months: string[]; month: string; side: Side }) {
  const { t } = useTranslation();
  const idx = months.indexOf(month);
  const value = row.values[idx] ?? 0;
  const withData = row.values.filter((v) => v !== 0);
  const avg = withData.length ? row.values.reduce((s, v) => s + v, 0) / months.length : 0;
  const neutral = side === 'neutral';
  // Neutral: bars show the balance held at each month end, working back from today's balance.
  const later = row.values.map((_, i) => row.values.slice(i + 1).reduce((s, v) => s + v, 0));
  const bars = neutral ? row.values.map((_, i) => row.balance - later[i]!) : row.values;
  const max = Math.max(...bars, 1);
  const tx = useApi('transactions:list', [{ ...monthBounds(month), categoryIds: [row.categoryId], includeTransfers: false, limit: 50 }]);
  return (
    <aside className="card flex flex-col gap-3.5" aria-labelledby="dd-t" style={{ padding: '20px 20px 16px' }}>
      <div className="flex items-center gap-2.5">
        <CatIcon cat={row.categoryId ? row : null} />
        <h2 id="dd-t" className="h2 flex-1">{row.categoryId ? row.name : t('categories.uncategorized')}</h2>
      </div>
      <div>
        <BigMoney cents={neutral ? row.balance : value} className="kpi-n" />
        <p className="m-0 mt-0.5 text-[13px] font-semibold text-muted">
          {neutral
            ? t('categoriesPage.detailNeutral', { month: monthName(month), amount: signed(value) })
            : t('categoriesPage.detail', { month: monthName(month), avg: money(Math.round(avg)) })}
        </p>
      </div>
      <div>
        <div className="relative flex h-28 items-end gap-[5px]">
          {bars.map((v, i) => (
            <span
              key={months[i]}
              title={neutral ? t('categoriesPage.barNeutral', { month: monthName(months[i]!), amount: money(v) }) : `${monthName(months[i]!)}: ${money(v)}`}
              className="bar-ease"
              style={{ flex: 1, height: `${Math.max(2, (Math.max(v, 0) / max) * 100)}%`, borderRadius: '5px 5px 2px 2px', background: row.color, opacity: months[i] === month ? 1 : 0.45 }}
            />
          ))}
          {!neutral && avg > 0 && <span aria-hidden="true" className="bar-ease absolute inset-x-0" style={{ bottom: `${(avg / max) * 100}%`, borderTop: '1.5px dashed var(--muted)' }} />}
        </div>
        <div className="num mt-1.5 flex gap-[5px]">
          {months.map((m) => <span key={m} className="flex-1 text-center text-[10px] font-semibold text-muted">{monthShort(m).charAt(0).toUpperCase()}</span>)}
        </div>
      </div>
      <hr className="hr" />
      <div className="flex items-baseline justify-between">
        <h3 className="label" style={{ color: 'var(--text)', fontWeight: 700 }}>{t('categoriesPage.monthTransactions', { month: monthName(month) })}</h3>
        <span className="num text-xs font-semibold text-muted">{tx.data?.total ?? ''}</span>
      </div>
      <div className="scroll-list -mr-2.5 flex max-h-[320px] flex-col px-2">
        {tx.data?.rows.length === 0 && <p className="m-0 text-[13px] text-muted">{t('categoriesPage.noneThisMonth')}</p>}
        {tx.data?.rows.map((r) => (
          <div key={r.id} className="txrow" style={{ gridTemplateColumns: '52px minmax(0, 1fr) auto', minHeight: 38 }}>
            <span className="num text-xs font-semibold text-muted">{shortDate(r.date)}</span>
            <span className="txd text-[13px]">{r.description}</span>
            <span className={`amt text-[13px] ${r.amountCents > 0 ? 'text-in' : ''}`}>{side !== 'spending' || r.amountCents > 0 ? signed(r.amountCents) : money(r.amountCents)}</span>
          </div>
        ))}
      </div>
      {tx.data && tx.data.total > 0 && (
        <Link className="btn w-full" to={`/movimientos?cat=${row.categoryId ?? 'none'}&mes=${month}`}>
          {t('categoriesPage.seeInTransactions', { count: tx.data.total })}
        </Link>
      )}
    </aside>
  );
}

