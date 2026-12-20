import type { AssetWithValue, InvestmentHistory } from '@finanzas/core';
import { Plus, RefreshCw, TrendingUp } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { i18n, localize } from '../../../shared/i18n/i18n.ts';
import { TipBox } from '../components/charts.tsx';
import { AxisPlot } from '../components/InvestmentGraph.tsx';
import { AddInvestmentDialog, isStale, units } from '../components/Investments.tsx';
import { Plot } from '../components/Plot.tsx';
import { Banner, BannerGroup, BigMoney, Button, Empty, ErrorBox, PageHeader, Seg, Skel } from '../components/ui.tsx';
import { useApi, useApiMutation } from '../lib/api.ts';
import { date, euroPrice, localDate, money, percent, signed, signedPercent, unitPrice } from '../lib/format.ts';
import { monthsBefore, priceSeries, totalSeries } from '../lib/investments.ts';
import { dateXs, domain } from '../lib/plot.ts';
import { PERIODS, useInvestments, usePeriodText, type Months } from '../lib/useInvestments.ts';

const cents = (eur: number) => Math.round(eur * 100);

export function Investments() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { list, ready, error, retry } = useInvestments();
  const key = useApi('prices:status', []);
  const refresh = useApiMutation('prices:refresh');
  const [months, setMonths] = useState<Months>(12);
  const [adding, setAdding] = useState(false);
  const to = localDate();
  const from = monthsBefore(to, months);
  const automatic = !!key.data?.configured;
  const lastPrice = list.reduce<string | null>((d, { a }) => (a.latestValueDate && a.latestValueDate > (d ?? '') ? a.latestValueDate : d), null);
  const add = <Button variant="primary" onClick={() => setAdding(true)}><Plus size={18} />{t('investments.add')}</Button>;
  const dialog = adding && key.data && <AddInvestmentDialog automatic={automatic} onClose={() => setAdding(false)} />;

  if (error) return (<><PageHeader title={t('nav.investments')} /><ErrorBox error={error} onRetry={retry} /></>);
  if (!ready || !key.data) {
    return (
      <>
        <PageHeader title={t('nav.investments')} />
        <section className="card"><Skel h={340} r={14} /></section>
        <div className="grid grid-cols-2 gap-4">{[0, 1].map((i) => <section key={i} className="card"><Skel h={180} r={14} /></section>)}</div>
      </>
    );
  }
  if (!list.length) {
    return (
      <>
        <PageHeader title={t('nav.investments')} />
        <section className="card" style={{ paddingBlock: 40 }}>
          <Empty icon={<TrendingUp size={24} />} title={t('investments.empty')} actions={<Button variant="primary" size="lg" onClick={() => setAdding(true)}><Plus size={18} />{t('investments.add')}</Button>}>
            {t('investments.emptyBody')}
          </Empty>
        </section>
        {!automatic && (
          <section className="card">
            <div className="setrow">
              <div className="grow"><h2 className="t m-0 text-sm">{t('investments.autoTitle')}</h2><p className="d">{t('investments.autoBody')}</p></div>
              <Button onClick={() => navigate('/ajustes/datos')}>{t('investments.setUpPrices')}</Button>
            </div>
          </section>
        )}
        {dialog}
      </>
    );
  }
  return (
    <>
      <PageHeader title={t('nav.investments')} sub={lastPrice && t(automatic ? 'investments.pricesOf' : 'investments.lastPrice', { date: date(lastPrice) })}>
        <PeriodSeg value={months} onChange={setMonths} />
        {automatic && (
          <Button disabled={refresh.isPending} onClick={() => refresh.mutate([])}>
            {refresh.isPending ? <span className="spin" aria-hidden="true" /> : <RefreshCw size={18} />}{t('investments.updatePrices')}
          </Button>
        )}
        {add}
      </PageHeader>
      <BannerGroup>
        {!automatic && (
          <Banner title={t('investments.noAutoTitle')} actions={<Button size="sm" variant="primary" onClick={() => navigate('/ajustes/datos')}>{t('investments.addKey')}</Button>}>
            {t('investments.noAutoBody')}
          </Banner>
        )}
        {refresh.error && <ErrorBox error={refresh.error} />}
      </BannerGroup>
      <TotalCard list={list} from={from} to={to} months={months} />
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(420px, 100%), 1fr))' }}>
        {list.map(({ a, h }) => <AssetCard key={a.id} a={a} h={h} from={from} to={to} months={months} automatic={automatic} />)}
      </div>
      <div className="flex flex-wrap items-center gap-[18px]">
        <TradeKey />
        <span className="text-xs font-semibold text-muted">{t('investments.ownScale')}</span>
      </div>
      {dialog}
    </>
  );
}

export function PeriodSeg({ value, onChange }: { value: Months; onChange: (m: Months) => void }) {
  const { t } = useTranslation();
  return <Seg label={t('categoriesPage.period')} value={value} onChange={onChange} options={PERIODS.map((m) => ({ value: m, label: t('evolution.monthsShort', { count: m }) }))} />;
}

/** What the dots on the graphs are. */
export function TradeKey() {
  const { t } = useTranslation();
  return (
    <>
      <span className="key"><span className="mark still" />{t('investments.buy')}</span>
      <span className="key"><span className="mark still sell" />{t('investments.sell')}</span>
    </>
  );
}

function TotalCard({ list, from, to, months }: { list: { a: AssetWithValue; h: InvestmentHistory }[]; from: string; to: string; months: number }) {
  const { t } = useTranslation();
  const periodText = usePeriodText();
  const s = useMemo(() => totalSeries(list.map((x) => x.h), from, to), [list, from, to]);
  const xs = useMemo(() => dateXs(s.dates), [s]);
  const total = list.reduce((v, { a }) => v + (a.latestValueCents ?? 0), 0);
  const drawn = s.dates.length > 1;
  const gain = cents(s.gain);
  const shares = [...list].filter(({ a }) => a.latestValueCents).sort((x, y) => y.a.latestValueCents! - x.a.latestValueCents!);
  return (
    <section className="card" aria-labelledby="tot-t" style={{ padding: '22px 24px 20px' }}>
      <div className="grid gap-7" style={{ gridTemplateColumns: 'minmax(0, 1fr) 272px' }}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 id="tot-t" className="label">{t('investments.total')}</h2>
            {drawn && (
              <div className="flex gap-[18px]">
                <span className="key"><i />{t('investments.value')}</span>
                <span className="key"><i className="base" />{t('investments.flat')}</span>
              </div>
            )}
          </div>
          <BigMoney cents={total} className="big mt-1.5" />
          {drawn ? (
            <>
              <p className="m-0 mt-1.5 font-semibold">
                <span className={gain > 0 ? 'text-in' : ''}>{signed(gain)} {periodText(s.dates[0], from, months)}</span> <span className="text-muted">{t('investments.exceptPut')}</span>
              </p>
              <AxisPlot
                height={200}
                dates={s.dates}
                xs={xs}
                values={s.value}
                compare={s.flat}
                label={t('investments.chartAria', { name: t('investments.total'), from: money(cents(s.value[0]!)), to: money(cents(s.value.at(-1)!)) })}
                tip={(i) => (
                  <TipBox
                    title={date(s.dates[i])}
                    rows={[
                      { label: t('investments.value'), value: money(cents(s.value[i]!)), color: 'var(--accent)' },
                      { label: t('investments.flat'), value: money(cents(s.flat[i]!)), color: 'var(--muted)' },
                    ]}
                  />
                )}
              />
            </>
          ) : (
            <p className="text-muted">{t('investments.noGraph')}</p>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4 border-l border-line pl-6">
          {drawn && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div><p className="label">{t('investments.contributed')}</p><div className="num mt-0.5 text-[17px] font-extrabold">{money(cents(s.contributed))}</div></div>
                <div><p className="label">{t('investments.gain')}</p><div className={`num mt-0.5 text-[17px] font-extrabold ${gain > 0 ? 'text-in' : ''}`}>{signed(gain)}</div></div>
              </div>
              <hr className="hr" />
            </>
          )}
          <h3 className="label">{t('investments.split')}</h3>
          <div className="scroll-list -mr-4 flex max-h-[200px] flex-col gap-4 pr-1.5">
            {shares.map(({ a }) => (
              <div key={a.id} className="grid gap-x-3 gap-y-1 text-[13px] font-semibold" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}>
                <span className="truncate" title={a.name}>{a.name}</span>
                <span className="num">{percent(a.latestValueCents! / total)}</span>
                <span className="track col-span-2" style={{ height: 6 }}><span className="fill" style={{ width: `${(a.latestValueCents! / total) * 100}%`, background: 'var(--accent)' }} /></span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function AssetCard({ a, h, from, to, months, automatic }: { a: AssetWithValue; h: InvestmentHistory; from: string; to: string; months: number; automatic: boolean }) {
  const { t } = useTranslation();
  const periodText = usePeriodText();
  const g = usePriceGraph(h, from, to);
  const held = (a.unitsMicro ?? 0) / 1_000_000;
  const problem = priceProblem(a, automatic);
  return (
    <Link className="card inv-card" to={`/inversiones/${a.id}`}>
      <div className="flex justify-between gap-4">
        <div className="min-w-0">
          <h2 className="h2 truncate" title={a.name}>{a.name}</h2>
          <p className="num m-0 mt-[3px] truncate text-[13px] font-semibold text-muted">
            {a.latestPrice == null ? (
              t('investments.units', { units: units(a.unitsMicro ?? 0) })
            ) : (
              <>
                {t('investments.times', { count: held, units: units(a.unitsMicro ?? 0), price: a.latestPriceEur == null ? unitPrice(a.latestPrice, a.latestPriceCurrency!) : euroPrice(a.latestPriceEur) })}
                {a.latestPriceEur != null && a.latestPriceCurrency !== 'EUR' && ` (${unitPrice(a.latestPrice, a.latestPriceCurrency!)})`}
              </>
            )}
            {!a.includeInTotals && ` · ${t('accounts.outOfTotals')}`}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <div className="num text-base leading-[1.3] font-extrabold">{money(a.latestValueCents)}</div>
          {g.change != null && <p className={`num m-0 mt-[3px] text-[13px] font-bold ${g.change > 0 ? 'text-in' : 'text-muted'}`}>{signedPercent(g.change)} {periodText(g.dates[0], from, months)}</p>}
        </div>
      </div>
      {g.drawn ? (
        <>
          <Plot
            className="h-[92px]"
            xs={g.xs}
            times={g.times}
            values={g.values}
            domain={g.domain}
            marks={g.marks}
            label={t('investments.chartAria', { name: a.name, from: euroPrice(g.values[0]!), to: euroPrice(g.values.at(-1)!) })}
            tip={(i) => <TipBox title={date(g.dates[i])} rows={[{ label: t('investments.priceShort'), value: euroPrice(g.values[i]!) }]} />}
          />
          <div className="num flex justify-between text-xs font-semibold text-muted"><span>{date(g.dates[0])} · {euroPrice(g.values[0]!)}</span><span>{date(g.dates.at(-1))}</span></div>
        </>
      ) : (
        <p className="m-0 flex min-h-[92px] items-center text-[13px] text-muted">{t(a.latestPrice == null ? 'investments.noPrice' : 'investments.noGraph')}</p>
      )}
      {problem && <p className="m-0 text-xs font-semibold text-warn">{problem}</p>}
    </Link>
  );
}

/** What's wrong with its price, if anything. */
export function priceProblem(a: AssetWithValue, automatic: boolean): string | null {
  if (a.latestPrice != null && a.latestPriceEur == null) return i18n.t('investments.noRate');
  if (automatic && a.priceError) return localize(a.priceError);
  return a.latestValueDate && isStale(a.latestValueDate) ? i18n.t('investments.lastPrice', { date: date(a.latestValueDate) }) : null;
}

/** An investment's price graph over a period, with its purchases and sales. */
export function usePriceGraph(h: InvestmentHistory, from: string, to: string) {
  return useMemo(() => {
    const { points, change } = priceSeries(h, from, to);
    const dates = points.map((p) => p.date);
    const values = points.map((p) => p.value);
    if (points.length < 2) return { drawn: false as const, dates, values, change, xs: [], times: [], domain: [0, 1] as [number, number], marks: [] };
    const start = Date.parse(dates[0]!);
    const span = Date.parse(dates.at(-1)!) - start;
    const marks = h.trades
      .filter((x) => x.date >= dates[0]!)
      .map((x) => ({ x: Math.min(1, (Date.parse(x.date) - start) / span), value: points.findLast((p) => p.date <= x.date)!.value, kind: x.unitsMicro > 0 ? ('buy' as const) : ('sell' as const) }));
    return { drawn: true as const, dates, values, change, xs: dateXs(dates), times: dates.map(Date.parse), domain: domain(values, 0.1), marks };
  }, [h, from, to]);
}
