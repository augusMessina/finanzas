import { ChartLine } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Legend, TipBox } from '../components/charts.tsx';
import { MonthBars, MonthStack } from '../components/MonthCharts.tsx';
import { Odometer } from '../components/Odometer.tsx';
import { BigMoney, Empty, ErrorBox, PageHeader, Seg, Skel } from '../components/ui.tsx';
import { useApi } from '../lib/api.ts';
import { addMonths, currentMonth, money, monthLabel, monthShort, percent, percentNumberParts, signed } from '../lib/format.ts';
import { useHistoryStart, useHoldings } from '../lib/hooks.ts';

type Span = 6 | 12 | 24 | 0;

/** What a holding was worth at the end of a month; nothing if there's no data for it. */
const valueOf = (p: { accounts: Record<string, number | null>; assets: Record<number, number | null> }, key: string) => (key.startsWith('asset:') ? p.assets[Number(key.slice(6))] : p.accounts[key]);

export function Evolution() {
  const { t } = useTranslation();
  const [span, setSpan] = useState<Span>(12);
  const to = currentMonth();
  const history = useHistoryStart();
  const from = span === 0 ? (history.month ?? addMonths(to, -11)) : addMonths(to, -(span - 1));
  // Switching span keeps the last one on screen meanwhile, so the totals roll to the new values.
  const summary = useApi('summary:monthly', [from, to], { enabled: span !== 0 || !history.loading, placeholderData: (p) => p });
  const nw = useApi('networth:series', [from, to], { enabled: span !== 0 || !history.loading, placeholderData: (p) => p });
  const { holdings, byKey } = useHoldings();

  const bars = useMemo(() => (summary.data ?? []).map((m) => ({ ...m, rate: m.savingsRate == null ? null : Math.max(0, m.savingsRate) })), [summary.data]);
  const months = useMemo(() => (nw.data ?? []).map((p) => p.month), [nw.data]);
  // One layer per holding, in the same order as Resumen; the ones without data in the period take no room.
  const stacked = useMemo(
    () => holdings.map((h) => ({ key: h.key, color: h.color, values: (nw.data ?? []).map((p) => valueOf(p, h.key) ?? 0) })),
    [holdings, nw.data],
  );

  const spanLabel = span === 0 ? t('evolution.all') : t('categoriesPage.months', { count: span });
  const totals = (summary.data ?? []).reduce((s, m) => ({ income: s.income + m.income, spending: s.spending + m.spending, savings: s.savings + m.savings }), { income: 0, spending: 0, savings: 0 });
  const rate = totals.income > 0 ? totals.savings / totals.income : null;

  const header = (
    <PageHeader title={t('nav.evolution')}>
      <Seg
        label={t('categoriesPage.period')}
        value={span}
        onChange={setSpan}
        options={[
          { value: 6, label: t('evolution.monthsShort', { count: 6 }) },
          { value: 12, label: t('evolution.monthsShort', { count: 12 }) },
          { value: 24, label: t('evolution.monthsShort', { count: 24 }) },
          { value: 0, label: t('evolution.allTab') },
        ]}
      />
    </PageHeader>
  );
  if (summary.error || nw.error) return (<>{header}<ErrorBox error={summary.error ?? nw.error} onRetry={() => (void summary.refetch(), void nw.refetch())} /></>);
  if (!summary.data || !nw.data) {
    return (
      <>
        {header}
        <div className="grid grid-cols-4 gap-4">{[0, 1, 2, 3].map((i) => <section key={i} className="card kpi"><Skel w="50%" /><Skel w="70%" h={28} /></section>)}</div>
        <section className="card"><Skel h={260} r={14} /></section>
        <section className="card"><Skel h={240} r={14} /></section>
      </>
    );
  }
  if (totals.income === 0 && totals.spending === 0 && nw.data.every((p) => p.total === 0)) {
    return (
      <>
        {header}
        <section className="card">
          <Empty icon={<ChartLine size={24} />} title={t('evolution.emptyTitle')}>
            {t('evolution.emptyBody')}
          </Empty>
        </section>
      </>
    );
  }

  const keys = holdings.map((h) => h.key).filter((k) => nw.data.some((p) => valueOf(p, k) != null));
  const first = nw.data.find((p) => p.total !== 0) ?? nw.data[0]!;
  const last = nw.data.at(-1)!;
  const growth = last.total - first.total;

  return (
    <>
      {header}
      <div className="grid grid-cols-4 gap-4">
        <section className="card kpi"><h2 className="label">{t('kpi.income')} · {spanLabel}</h2><BigMoney cents={totals.income} small={false} className="kpi-n text-in" style={{ fontSize: 24 }} /></section>
        <section className="card kpi"><h2 className="label">{t('kpi.spending')} · {spanLabel}</h2><BigMoney cents={totals.spending} small={false} className="kpi-n" style={{ fontSize: 24 }} /></section>
        <section className="card kpi"><h2 className="label">{t('kpi.savings')} · {spanLabel}</h2><BigMoney cents={totals.savings} small={false} className="kpi-n" style={{ fontSize: 24 }} /></section>
        <section className="card kpi"><h2 className="label">{t('evolution.avgRate')}</h2><div className="kpi-n" style={{ fontSize: 24 }}>{rate == null ? '—' : <Odometer parts={percentNumberParts(rate)} />}</div></section>
      </div>

      <section className="card" aria-labelledby="ie-t" style={{ padding: '20px 22px 16px' }}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
          <h2 id="ie-t" className="h2">{t('evolution.chartTitle')}</h2>
          <Legend
            items={[
              { label: t('kpi.income'), color: 'var(--in)' },
              { label: t('kpi.spending'), color: 'var(--text)', opacity: 0.55 },
              { label: t('kpi.savingsRate'), color: 'var(--accent)', line: true },
            ]}
          />
        </div>
        <MonthBars
          data={bars}
          label={t('evolution.chartTitle')}
          tip={(i) => {
            const m = bars[i]!;
            return (
              <TipBox
                title={monthLabel(m.month)}
                rows={[
                  { label: t('kpi.income'), value: money(m.income), color: 'var(--in)' },
                  { label: t('kpi.spending'), value: money(m.spending), color: 'var(--muted)' },
                  { label: t('kpi.savings'), value: signed(m.savings) },
                  { label: t('kpi.savingsRate'), value: percent(m.savingsRate), color: 'var(--accent)' },
                ]}
              />
            );
          }}
        />
      </section>

      <section className="card" aria-labelledby="pn-t" style={{ padding: '20px 22px 18px' }}>
        <div className="grid gap-7" style={{ gridTemplateColumns: 'minmax(0, 1fr) 248px' }}>
          <div className="min-w-0">
            <h2 id="pn-t" className="h2 mb-4">{t('evolution.nwTitle')}</h2>
            <MonthStack
              months={months}
              series={stacked}
              label={t('evolution.nwAria', { from: money(first.total), to: money(last.total) })}
              tip={(i) => {
                const p = nw.data![i]!;
                return <TipBox title={monthLabel(p.month)} rows={[...keys.map((k) => ({ label: byKey.get(k)?.name ?? k, value: money(valueOf(p, k) ?? 0), color: byKey.get(k)?.color })), { label: t('categoriesPage.total'), value: money(p.total) }]} />;
              }}
            />
          </div>
          <div className="flex flex-col gap-3.5 border-l border-line pl-6">
            <div>
              <p className="label">{t('evolution.totalToday')}</p>
              <BigMoney cents={last.total} className="kpi-n mt-0.5" />
              {first !== last && <p className={`m-0 mt-0.5 text-[13px] font-bold ${growth > 0 ? 'text-in' : 'text-muted'}`}>{t('evolution.since', { amount: signed(growth), month: monthShort(first.month), year: first.month.slice(0, 4) })}</p>}
            </div>
            <hr className="hr" />
            {keys.map((k) => {
              const h = byKey.get(k)!;
              const now = valueOf(last, k) ?? 0;
              const then = valueOf(first, k) ?? 0;
              return (
                <div key={k} className="flex items-start gap-2.5">
                  <span className="mt-1 inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: h.color }} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-semibold">{h.name}</div>
                    <div className="num text-xs font-semibold text-muted">{signed(now - then)}</div>
                  </div>
                  <span className="amt text-[13px]">{money(now)}</span>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </>
  );
}
