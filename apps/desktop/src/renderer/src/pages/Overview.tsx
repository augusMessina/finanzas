import type { CategoryTotal, MonthSummary, TransactionRow } from '@finanzas/core';
import { ArrowDown, ArrowUp, CalendarX, ChevronLeft, ChevronRight, Landmark } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { TipBox } from '../components/charts.tsx';
import { InvestmentsSummary } from '../components/InvestmentsSummary.tsx';
import { Plot } from '../components/Plot.tsx';
import { AskAiButton } from '../components/AskAi.tsx';
import { StatusBanners } from '../components/StatusBanners.tsx';
import { TxRow } from '../components/TxRow.tsx';
import { Odometer } from '../components/Odometer.tsx';
import { BigMoney, Button, Empty, ErrorBox, IconButton, Skel } from '../components/ui.tsx';
import { useApi } from '../lib/api.ts';
import { CatIcon } from '../lib/categories.tsx';
import { addMonths, currentMonth, money, moneyShort, monthBounds, monthLabel, monthName, monthNameCap, monthShort, percent, percentNumberParts, signed } from '../lib/format.ts';
import { useHistoryStart, useHoldings } from '../lib/hooks.ts';
import { domain, monthTime } from '../lib/plot.ts';
import { useSyncState } from '../lib/sync.ts';

export function Overview() {
  const { t } = useTranslation();
  const [month, setMonth] = useState(currentMonth());
  // Changing month keeps the last month on screen until the new one arrives, so the cards stay
  // put and their numbers roll to the new values instead of flashing through a skeleton.
  const o = useApi('overview', [month], { placeholderData: (p) => p });
  const nw = useApi('networth:series', [addMonths(month, -11), month], { placeholderData: (p) => p });
  const year = useApi('summary:monthly', [addMonths(month, -11), month], { placeholderData: (p) => p });
  const recent = useApi('transactions:list', [{ to: monthBounds(month).to, limit: 24 }], { placeholderData: (p) => p });
  const connections = useApi('connections:list', []);
  const assets = useApi('assets:list', []);
  const history = useHistoryStart();

  const picker = (
    <div className="picker">
      <IconButton label={t('common.prevMonth')} onClick={() => setMonth(addMonths(month, -1))}>
        <ChevronLeft size={18} />
      </IconButton>
      <span className="min-w-[136px] text-center font-bold">{monthLabel(month)}</span>
      <IconButton label={t('common.nextMonth')} disabled={month >= currentMonth()} onClick={() => setMonth(addMonths(month, 1))}>
        <ChevronRight size={18} />
      </IconButton>
    </div>
  );
  const header = (
    <header className="flex flex-wrap items-center justify-between gap-4">
      <h1 className="h1">{t('nav.overview')}</h1>
      <div className="flex flex-wrap items-center gap-3">
        <AskAiButton />
        {picker}
      </div>
    </header>
  );

  if (connections.data?.length === 0 && assets.data?.filter((a) => !a.archived).length === 0) return <NoBanks />;
  if (o.error) return (<>{header}<ErrorBox error={o.error} onRetry={() => void o.refetch()} /></>);
  if (!o.data || !nw.data || !year.data || history.loading) return (<>{header}<OverviewSkeleton /></>);

  const d = o.data;
  const beforeHistory = history.month != null && month < history.month;
  const empty = d.current.income === 0 && d.current.spending === 0 && d.spendingByCategory.length === 0;

  return (
    <>
      <StatusBanners warnings={d.consentWarnings} />
      {header}
      {beforeHistory ? (
        <section className="card empty" style={{ padding: '40px 20px', gap: 6 }}>
          <span className="empty-ic"><CalendarX size={24} /></span>
          <p style={{ fontWeight: 700, fontSize: 16 }}>{t('overview.beforeHistory', { month: monthName(month), year: month.slice(0, 4) })}</p>
          <p className="text-[13px] text-muted">{t('overview.historyStarts', { month: monthName(history.month!), year: history.month!.slice(0, 4) })}</p>
          <Button size="sm" className="mt-2" onClick={() => setMonth(history.month!)}>
            {t('overview.goTo', { month: monthName(history.month!), year: history.month!.slice(0, 4) })}
          </Button>
        </section>
      ) : (
        <>
          <div className="grid gap-4" style={{ gridTemplateColumns: 'minmax(0, 1.75fr) minmax(0, 1fr)' }}>
            <NetWorthCard series={nw.data} month={month} />
            <Kpis cur={d.current} prev={d.previous} prevMonth={addMonths(month, -1)} year={year.data} empty={empty} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="flex min-w-0 flex-col gap-4">
              <section className="card flex flex-col only:flex-1" aria-labelledby="cat-t">
                <div className="mb-2.5 flex items-baseline justify-between">
                  <h2 id="cat-t" className="h2">{t('overview.spendingByCategory')}</h2>
                  {!empty && <Link className="link" to="/categorias">{t('overview.seeCategories')}</Link>}
                </div>
                {empty ? (
                  <div className="flex flex-1 flex-col justify-center">
                    <Empty
                      icon={<CalendarX size={24} />}
                      title={t('overview.emptyMonth', { month: monthName(month) })}
                      actions={<Button onClick={() => setMonth(addMonths(month, -1))}>{t('overview.see', { month: monthName(addMonths(month, -1)) })}</Button>}
                    >
                      {month === currentMonth() ? t('overview.emptyCurrent') : t('overview.emptyPast')}
                    </Empty>
                  </div>
                ) : (
                  <CategoryBars cats={d.spendingByCategory} total={d.current.spending} month={month} />
                )}
              </section>
              <InvestmentsSummary month={month} />
            </div>
            <section className="card flex flex-col" aria-labelledby="tx-t">
              <div className="mb-1.5 flex items-baseline justify-between">
                <h2 id="tx-t" className="h2">{t('overview.recent')}</h2>
                <Link className="link" to="/movimientos">{t('overview.seeAll')}</Link>
              </div>
              {recent.data?.rows.length === 0 && <p className="text-muted">{t('overview.noTransactions')}</p>}
              <RecentRows rows={recent.data?.rows ?? []} />
            </section>
          </div>
        </>
      )}
    </>
  );
}

const ROW = 50;
const MIN_ROWS = 6;

/** As many transactions as fit beside the column to the left, so neither side ends in a gap. */
function RecentRows({ rows }: { rows: TransactionRow[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(MIN_ROWS);
  useLayoutEffect(() => {
    const measure = () => setFit(Math.max(MIN_ROWS, Math.floor(ref.current!.clientHeight / ROW)));
    const observer = new ResizeObserver(measure);
    observer.observe(ref.current!);
    measure();
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="h-0 grow" style={{ minHeight: Math.min(rows.length, MIN_ROWS) * ROW }}>
      {rows.slice(0, fit).map((t) => <TxRow key={t.id} t={t} />)}
    </div>
  );
}

function NetWorthCard({ series, month }: { series: { month: string; total: number; accounts: Record<string, number>; assets: Record<number, number> }[]; month: string }) {
  const { t } = useTranslation();
  const { holdings, byKey } = useHoldings();
  const last = series.at(-1);
  const prev = series.at(-2);
  const first = series.find((p) => p.total !== 0) ?? series[0];
  if (!last) return null;
  const change = prev ? last.total - prev.total : 0;
  const growth = first && first.total > 0 && first !== last ? (last.total - first.total) / first.total : null;
  const isCurrent = month === currentMonth();

  const parts = [
    ...Object.entries(last.accounts).map(([k, v]) => ({ key: k, v })),
    ...Object.entries(last.assets).map(([k, v]) => ({ key: `asset:${k}`, v })),
  ]
    .map((p) => ({ ...p, h: byKey.get(p.key) }))
    .filter((p) => p.h)
    .sort((a, b) => holdings.indexOf(a.h!) - holdings.indexOf(b.h!));

  const values = series.map((p) => p.total);

  return (
    <section className="card flex flex-col" aria-labelledby="nw-t" style={{ padding: '22px 24px 20px' }}>
      <div className="flex items-center justify-between">
        <h2 id="nw-t" className="label">{t('overview.netWorth')}</h2>
        <Link className="link" to="/evolucion">{t('overview.seeEvolution')}</Link>
      </div>
      <BigMoney cents={last.total} className="big mt-1.5" />
      <p className="m-0 mt-1.5 font-semibold">
        {change === 0 ? (
          <span className="text-muted">{isCurrent ? t('overview.noChangeThisMonth') : t('overview.noChangeIn', { month: monthName(month) })}</span>
        ) : (
          <span className={change > 0 ? 'text-in' : ''}>
            {isCurrent ? t('overview.changeThisMonth', { amount: signed(change) }) : t('overview.changeIn', { amount: signed(change), month: monthName(month) })}
          </span>
        )}
        {growth != null && (
          <span className="text-muted">
            {' · '}
            {t('overview.growth', { pct: `${growth > 0 ? '+' : ''}${percent(growth, 1)}`, count: series.length })}
          </span>
        )}
      </p>
      <Plot
        className="mx-1.5 mt-5 mb-7 h-[120px]"
        xs={series.map((_, i) => (series.length > 1 ? i / (series.length - 1) : 1))}
        times={series.map((p) => monthTime(p.month))}
        labels={series.map((p) => monthShort(p.month))}
        values={values}
        domain={domain(values)}
        smooth
        area
        lastDot
        label={t('overview.netWorth')}
        tip={(i) => <TipBox title={monthLabel(series[i]!.month)} rows={[{ label: t('overview.netWorth'), value: money(series[i]!.total) }]} />}
      />
      {parts.length > 0 && (
        <>
          <div className="mt-5 flex h-1.5 gap-0.5 overflow-hidden rounded-full">
            {parts.map((p) => <span key={p.key} className="bar-ease" style={{ flex: `${Math.max(p.v, 1)} 1 0`, background: p.h!.color }} />)}
          </div>
          <div className="mt-3 grid gap-4" style={{ gridTemplateColumns: `repeat(${Math.min(parts.length, 4)}, minmax(0, 1fr))` }}>
            {parts.map((p) => (
              <div key={p.key} className="min-w-0">
                <div className="flex items-center gap-1.5 truncate text-xs font-semibold text-muted">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: p.h!.color }} />
                  <span className="truncate">{p.h!.name}</span>
                </div>
                <div className="num mt-0.5 font-bold">{money(p.v)}</div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function Delta({ cur, prev, prevMonth }: { cur: number; prev: number; prevMonth: string }) {
  const { t } = useTranslation();
  if (!prev) return <p className="delta">{t('overview.noDataIn', { month: monthNameCap(prevMonth) })}</p>;
  const pct = Math.round(((cur - prev) / Math.abs(prev)) * 100);
  const Icon = pct < 0 ? ArrowDown : ArrowUp;
  return (
    <p className="delta">
      {pct !== 0 && <Icon size={14} aria-hidden="true" />}
      {pct === 0 ? t('overview.sameAs', { month: monthName(prevMonth) }) : t('overview.vs', { pct: Math.abs(pct), month: monthName(prevMonth) })}
    </p>
  );
}

function Kpis({ cur, prev, prevMonth, year, empty }: { cur: MonthSummary; prev: MonthSummary; prevMonth: string; year: MonthSummary[]; empty: boolean }) {
  const { t } = useTranslation();
  const withIncome = year.filter((m) => m.income > 0);
  const avgRate = withIncome.length ? withIncome.reduce((s, m) => s + m.savings, 0) / withIncome.reduce((s, m) => s + m.income, 0) : null;
  const rate = cur.savingsRate;
  const prevName = monthNameCap(prevMonth);
  const savingsDiff = cur.savings - prev.savings;
  const clamp = (r: number) => `${Math.max(0, Math.min(100, r * 100))}%`;
  return (
    <div className="grid grid-cols-2 grid-rows-2 gap-4">
      <section className="card kpi">
        <h2 className="label">{t('kpi.spending')}</h2>
        <BigMoney cents={cur.spending} className="kpi-n" />
        {empty ? <p className="delta">{t('overview.prevValue', { month: prevName, amount: money(prev.spending) })}</p> : <Delta cur={cur.spending} prev={prev.spending} prevMonth={prevMonth} />}
      </section>
      <section className="card kpi">
        <h2 className="label">{t('kpi.income')}</h2>
        <BigMoney cents={cur.income} className={`kpi-n ${cur.income > 0 ? 'text-in' : ''}`} />
        {empty ? <p className="delta">{t('overview.prevValue', { month: prevName, amount: money(prev.income) })}</p> : <Delta cur={cur.income} prev={prev.income} prevMonth={prevMonth} />}
      </section>
      <section className="card kpi">
        <h2 className="label">{t('kpi.savings')}</h2>
        <BigMoney cents={cur.savings} className="kpi-n" />
        {empty ? (
          <p className="delta">{t('overview.prevValue', { month: prevName, amount: money(prev.savings) })}</p>
        ) : (
          <p className="delta">
            {savingsDiff !== 0 && (savingsDiff > 0 ? <ArrowUp size={14} aria-hidden="true" /> : <ArrowDown size={14} aria-hidden="true" />)}
            {savingsDiff === 0
              ? t('overview.sameAs', { month: monthName(prevMonth) })
              : t(savingsDiff > 0 ? 'overview.moreThan' : 'overview.lessThan', { amount: moneyShort(Math.abs(savingsDiff)), month: monthName(prevMonth) })}
          </p>
        )}
      </section>
      <section className="card kpi">
        <h2 className="label">{t('kpi.savingsRate')}</h2>
        {rate == null ? (
          <>
            <div className="kpi-n text-muted">—</div>
            <p className="delta">{t('overview.rateNoIncome')}</p>
          </>
        ) : (
          <>
            <div className="kpi-n">
              <Odometer parts={percentNumberParts(rate)} small />
            </div>
            <div className="relative mt-2 h-1.5 rounded-full bg-track" role="img" aria-label={avgRate != null ? t('overview.rateAriaAvg', { rate: percent(rate), avg: percent(avgRate) }) : t('overview.rateAria', { rate: percent(rate) })}>
              <span className="bar-ease absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: clamp(rate) }} />
              {avgRate != null && <span className="bar-ease absolute -top-1 -bottom-1 w-0.5 rounded-sm bg-text" style={{ left: clamp(avgRate) }} />}
            </div>
            {avgRate != null && <p className="delta mt-1">{t('overview.avg12', { avg: percent(avgRate) })}</p>}
          </>
        )}
      </section>
    </div>
  );
}

function CategoryBars({ cats, total, month }: { cats: CategoryTotal[]; total: number; month: string }) {
  const { t } = useTranslation();
  const max = Math.max(...cats.map((c) => c.amount), 1);
  return (
    <div>
      {cats.map((c) => {
        const neg = c.amount < 0;
        return (
          <Link key={c.categoryId ?? 'none'} className="catrow" to={`/movimientos?cat=${c.categoryId ?? 'none'}&mes=${month}`}>
            <CatIcon cat={c.categoryId ? c : null} size="sm" />
            <span className="truncate font-semibold">{c.categoryId ? c.name : t('categories.uncategorized')}</span>
            <span className={`track ${neg ? 'neg' : ''}`}>
              {neg ? <span>{t('overview.refundsExceed')}</span> : <span className="fill" style={{ width: `${Math.max(2, (c.amount / max) * 100)}%`, background: c.color }} />}
            </span>
            <span className={`amt ${neg ? 'text-in' : ''}`}>{neg ? signed(-c.amount) : money(c.amount)}</span>
            <span className="pct">{neg || total <= 0 ? '—' : percent(c.amount / total)}</span>
          </Link>
        );
      })}
    </div>
  );
}

function NoBanks() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <>
      <header className="flex min-h-11 items-center justify-between gap-4">
        <h1 className="h1">{t('nav.overview')}</h1>
      </header>
      <section className="card" style={{ padding: '8px 24px 32px' }}>
        <div style={{ paddingTop: 8 }}>
          <Empty
            big
            icon={<Landmark size={26} />}
            title={t('overview.firstBank')}
            actions={
              <>
                <Button size="lg" variant="primary" onClick={() => navigate('/cuentas?conectar=1')}>{t('overview.connectBank')}</Button>
                <Button size="lg" variant="quiet" onClick={() => navigate('/cuentas?activo=1')}>{t('overview.addAsset')}</Button>
              </>
            }
          >
            {t('overview.firstBankBody')}
          </Empty>
        </div>
      </section>
      <div className="ghost grid grid-cols-4 gap-4" aria-hidden="true">
        {KPI_LABELS.map((l) => (
          <section key={l} className="card kpi">
            <span className="label">{t(l)}</span>
            <div className="kpi-n text-muted">—</div>
          </section>
        ))}
      </div>
    </>
  );
}

const KPI_LABELS = ['kpi.spending', 'kpi.income', 'kpi.savings', 'kpi.savingsRate'] as const;

function OverviewSkeleton() {
  const { t } = useTranslation();
  const sync = useSyncState();
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <div className="grid gap-4" style={{ gridTemplateColumns: 'minmax(0, 1.75fr) minmax(0, 1fr)' }}>
        <section className="card flex flex-col gap-2.5" style={{ padding: '22px 24px 20px' }}>
          <span className="label">{t('overview.netWorth')}</span>
          <Skel w={280} h={52} r={12} />
          <Skel w={220} h={14} />
          <Skel h={132} r={14} style={{ marginTop: 12 }} />
        </section>
        <div className="grid grid-cols-2 grid-rows-2 gap-4">
          {KPI_LABELS.map((l) => (
            <section key={l} className="card kpi">
              <span className="label">{t(l)}</span>
              <Skel w="70%" h={30} style={{ marginTop: 'auto' }} />
              <Skel w="50%" h={12} />
            </section>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <section className="card flex flex-col gap-3.5">
          <span className="h2">{t('overview.spendingByCategory')}</span>
          {['92%', '40%', '22%', '18%', '14%', '10%'].map((w) => (
            <div key={w} className="grid items-center gap-3" style={{ gridTemplateColumns: '28px 120px minmax(0, 1fr) 80px' }}>
              <Skel w={28} h={28} r="50%" />
              <Skel />
              <span className="h-2 rounded-full bg-track"><Skel w={w} h={8} r={8} /></span>
              <Skel />
            </div>
          ))}
        </section>
        <section className="card flex flex-col gap-4">
          <span className="h2">{t('overview.recent')}</span>
          {['55%', '70%', '45%', '62%', '50%'].map((w) => (
            <div key={w} className="grid items-center gap-3" style={{ gridTemplateColumns: '36px minmax(0, 1fr) 90px' }}>
              <Skel w={36} h={36} r="50%" />
              <span className="flex flex-col gap-1.5"><Skel w={w} /><Skel w="30%" h={10} /></span>
              <Skel />
            </div>
          ))}
        </section>
      </div>
      {sync?.running && <p role="status" className="m-0 text-center text-[13px] font-semibold text-muted">{t('overview.downloading')}</p>}
    </div>
  );
}
