import type { AssetWithValue, InvestmentHistory } from '@finanzas/core';
import { majorCurrency } from '@finanzas/core/currencies';
import { ChevronLeft, Plus, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { TipBox } from '../components/charts.tsx';
import { AxisPlot } from '../components/InvestmentGraph.tsx';
import { AddTradeDialog, PriceDialog, RenameDialog, units } from '../components/Investments.tsx';
import { BigMoney, Button, Confirm, ErrorBox, IconButton, InlineError, Menu, PageHeader, Skel } from '../components/ui.tsx';
import { useApi, useApiMutation } from '../lib/api.ts';
import { date, decimal, euroPrice, localDate, money, signed, signedPercent, unitPrice } from '../lib/format.ts';
import { monthsBefore, tradeSummary, unitsAt } from '../lib/investments.ts';
import { useInvestments, usePeriodText, type Months } from '../lib/useInvestments.ts';
import { PeriodSeg, priceProblem, TradeKey, usePriceGraph } from './Investments.tsx';

const cents = (eur: number) => Math.round(eur * 100);

export function InvestmentDetail() {
  const { t } = useTranslation();
  const id = Number(useParams().id);
  const { list, ready, error, retry } = useInvestments();
  const found = list.find((x) => x.a.id === id);
  if (error) return <ErrorBox error={error} onRetry={retry} />;
  if (!ready) return (<><PageHeader title={t('nav.investments')} /><section className="card"><Skel h={400} r={14} /></section></>);
  // Deleted or archived.
  return found ? <Detail key={id} {...found} /> : <Navigate to="/inversiones" replace />;
}

function Detail({ a, h }: { a: AssetWithValue; h: InvestmentHistory }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const periodText = usePeriodText();
  const key = useApi('prices:status', []);
  const automatic = !!key.data?.configured;
  const [months, setMonths] = useState<Months>(12);
  const [dialog, setDialog] = useState<'trade' | 'price' | 'rename' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const update = useApiMutation('assets:update');
  const del = useApiMutation('assets:delete');
  const refresh = useApiMutation('prices:refresh');
  const to = localDate();
  const from = monthsBefore(to, months);
  const g = usePriceGraph(h, from, to);
  const trades = useMemo(() => tradeSummary(h), [h]);
  const price = a.latestPriceEur;
  const foreign = a.latestPriceCurrency !== null && a.latestPriceCurrency !== 'EUR';
  const problem = priceProblem(a, automatic);
  const gain = trades.gain == null ? null : cents(trades.gain);
  const close = () => setDialog(null);
  const back = () => void navigate('/inversiones');

  return (
    <>
      <Link className="link inline-flex items-center gap-1 self-start" to="/inversiones"><ChevronLeft size={14} aria-hidden="true" />{t('nav.investments')}</Link>
      <div className="-mt-2">
        <PageHeader title={a.name} sub={<span className="num">{a.isin}{!a.includeInTotals && ` · ${t('accounts.outOfTotals')}`}</span>}>
          <PeriodSeg value={months} onChange={setMonths} />
          <Button variant="primary" onClick={() => setDialog('trade')}><Plus size={18} />{t('investments.addBuyOrSell')}</Button>
          <Menu
            label={t('accounts.moreOf', { name: a.name })}
            items={[
              ...(automatic ? [{ label: t('investments.refresh'), disabled: refresh.isPending, onSelect: () => refresh.mutate([a.id]) }] : []),
              { label: t('investments.setPrice'), onSelect: () => setDialog('price') },
              { label: t('accounts.rename'), onSelect: () => setDialog('rename') },
              { label: a.includeInTotals ? t('accounts.excludeFromTotals') : t('accounts.includeInTheTotals'), onSelect: () => update.mutate([a.id, { includeInTotals: !a.includeInTotals }]) },
              { label: t('accounts.archive'), onSelect: () => update.mutate([a.id, { archived: true }], { onSuccess: back }) },
              { label: t('common.delete'), danger: true, onSelect: () => setDeleting(true) },
            ]}
          />
        </PageHeader>
      </div>
      <InlineError error={del.error ?? update.error ?? refresh.error} />

      <section className="card" aria-labelledby="pr-t" style={{ padding: '22px 24px 20px' }}>
        <div className="grid gap-7" style={{ gridTemplateColumns: 'minmax(0, 1fr) 272px' }}>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h2 id="pr-t" className="label">{t('investments.priceLabel')}</h2>
              {g.drawn && (
                <div className="flex flex-wrap gap-[18px]">
                  <TradeKey />
                  {trades.averagePrice != null && <span className="key"><i className="base" />{t('investments.average')}</span>}
                </div>
              )}
            </div>
            {price == null ? <div className="big mt-1.5 text-muted">—</div> : <BigMoney cents={cents(price)} className="big mt-1.5" />}
            <p className="m-0 mt-1.5 font-semibold">
              {refresh.isPending ? (
                <span role="status" className="inline-flex items-center gap-1.5 text-muted"><span className="spin" style={{ width: 12, height: 12 }} aria-hidden="true" />{t('investments.updating')}</span>
              ) : (
                g.change != null && <span className={g.change > 0 ? 'text-in' : 'text-muted'}>{signedPercent(g.change)} {periodText(g.dates[0], from, months)}</span>
              )}
            </p>
            {problem && !refresh.isPending && <p className="m-0 mt-1 text-[13px] font-semibold text-warn">{problem}</p>}
            {g.drawn ? (
              <AxisPlot
                height={260}
                dates={g.dates}
                xs={g.xs}
                values={g.values}
                level={trades.averagePrice}
                marks={g.marks}
                label={t('investments.chartAria', { name: a.name, from: euroPrice(g.values[0]!), to: euroPrice(g.values.at(-1)!) })}
                tip={(i) => <TipBox title={date(g.dates[i])} rows={[{ label: t('investments.priceShort'), value: euroPrice(g.values[i]!) }, { label: t('investments.youHeld'), value: decimal(unitsAt(h, g.dates[i]!), 6) }]} />}
              />
            ) : (
              <p className="text-muted">{t(a.latestPrice == null ? 'investments.noPrice' : 'investments.noGraph')}</p>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-3.5 border-l border-line pl-6">
            <div>
              <p className="label">{t('investments.valueToday')}</p>
              {a.latestValueCents == null ? <div className="kpi-n mt-0.5 text-muted">—</div> : <BigMoney cents={a.latestValueCents} className="kpi-n mt-0.5" />}
              {gain != null && <p className={`num m-0 mt-0.5 text-[13px] font-bold ${gain > 0 ? 'text-in' : 'text-muted'}`}>{t('investments.sinceBought', { amount: signed(gain) })}</p>}
            </div>
            <hr className="hr" />
            <Fact label={t('investments.unitsLabel')}>{units(a.unitsMicro ?? 0)}</Fact>
            <Fact label={t('investments.averageShort')} title={trades.averagePrice == null ? t('investments.averageUnknown') : undefined}>{trades.averagePrice == null ? '—' : euroPrice(trades.averagePrice)}</Fact>
            {foreign && <Fact label={t('investments.lastPriceLabel')}>{unitPrice(a.latestPrice!, a.latestPriceCurrency!)}</Fact>}
            {foreign && price != null && <Fact label={t('investments.rate')}><Rate a={a} eur={price} /></Fact>}
            {a.latestValueDate && <Fact label={t('investments.priceDate')}>{date(a.latestValueDate)}</Fact>}
          </div>
        </div>
      </section>

      <TradesCard rows={trades.rows} />

      <Confirm open={deleting} onOpenChange={setDeleting} title={t('common.deleteTitle', { name: a.name })} action={t('common.delete')} onConfirm={() => del.mutate([a.id], { onSuccess: back })}>
        {t('investments.deleteBody')}
      </Confirm>
      {dialog === 'trade' && <AddTradeDialog a={a} onClose={close} />}
      {dialog === 'price' && <PriceDialog a={a} onClose={close} />}
      {dialog === 'rename' && <RenameDialog a={a} onClose={close} />}
    </>
  );
}

function Fact({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  return (
    <div className="num flex items-baseline justify-between gap-3 text-[13px] font-semibold text-muted" title={title}>
      <span>{label}</span><b className="text-sm font-bold whitespace-nowrap text-text">{children}</b>
    </div>
  );
}

/** "1 € = 1,0734 US$" */
function Rate({ a, eur }: { a: AssetWithValue; eur: number }) {
  const { currency, divisor } = majorCurrency(a.latestPriceCurrency!);
  return <>{unitPrice(1).replace(/[.,]00/, '')} = {unitPrice(a.latestPrice! / divisor / eur, currency)}</>;
}

function TradesCard({ rows }: { rows: ReturnType<typeof tradeSummary>['rows'] }) {
  const { t } = useTranslation();
  const del = useApiMutation('assets:deleteTrade');
  // Only rows added while the page is open fade in.
  const initial = useRef(new Set(rows.map((r) => r.id)));
  return (
    <section className="card" aria-labelledby="tr-t" style={{ paddingBottom: 8 }}>
      <h2 id="tr-t" className="h2">{t('investments.trades')}</h2>
      <InlineError error={del.error} />
      <table className="trades mt-1.5" aria-labelledby="tr-t">
        <thead>
          <tr>
            <th scope="col" style={{ width: '17%' }}>{t('investments.date')}</th>
            <th scope="col" style={{ width: '14%' }}>{t('investments.type')}</th>
            <th scope="col">{t('investments.unitsLabel')}</th>
            <th scope="col">{t('investments.priceThatDay')}</th>
            <th scope="col">{t('investments.amount')}</th>
            <th scope="col">{t('investments.changeSince')}</th>
            <th style={{ width: 56 }} />
          </tr>
        </thead>
        <tbody>
          {[...rows].reverse().map((r) => {
            const buy = r.units > 0;
            const unknown = r.price == null ? t('investments.unknownPrice') : undefined;
            return (
              <tr key={r.id} data-enter={!initial.current.has(r.id) || undefined} data-closing={(del.isPending && del.variables[0] === r.id) || undefined}>
                <th scope="row">{date(r.date)}</th>
                <td><span className="key" style={{ fontSize: 14, color: 'var(--text)' }}><span className={`mark still ${buy ? '' : 'sell'}`} />{t(buy ? 'investments.buy' : 'investments.sell')}</span></td>
                <td>{buy ? '+' : '−'}{decimal(Math.abs(r.units), 6)}</td>
                <td title={unknown}>{r.price == null ? '—' : euroPrice(r.price)}</td>
                <td title={unknown} style={{ fontWeight: 700 }}>{r.price == null ? '—' : money(cents(Math.abs(r.units) * r.price))}</td>
                {/* A rise after selling isn't good news, so it isn't green. */}
                <td title={unknown} className={buy && (r.change ?? 0) > 0 ? 'text-in' : ''} style={{ fontWeight: 700 }}>{r.change == null ? '—' : signedPercent(r.change)}</td>
                <td><IconButton label={t('investments.deleteTrade', { date: date(r.date) })} disabled={del.isPending} onClick={() => del.mutate([r.id])}><Trash2 size={16} /></IconButton></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
