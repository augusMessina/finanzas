import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { decimal, euroPrice, localDate, money, monthBounds, signed, signedPercent } from '../lib/format.ts';
import { monthsBefore, priceAt, priceSeries, totalSeries, unitsAt } from '../lib/investments.ts';
import { dateXs, domain } from '../lib/plot.ts';
import { useInvestments, usePeriodText } from '../lib/useInvestments.ts';
import { Plot } from './Plot.tsx';
import { BigMoney } from './ui.tsx';

const MONTHS = 12;
/** The largest ones; the rest are a click away. */
const MAX_ROWS = 4;

/** Overview: the investments at the end of the month shown, and the year up to then. Nothing without investments. */
export function InvestmentsSummary({ month }: { month: string }) {
  const { t } = useTranslation();
  const { list } = useInvestments();
  const periodText = usePeriodText();
  const end = monthBounds(month).to;
  const to = end < localDate() ? end : localDate();
  const from = monthsBefore(to, MONTHS);
  const held = useMemo(() => list.filter(({ h }) => unitsAt(h, to) > 0 && priceAt(h, to) != null).sort((x, y) => unitsAt(y.h, to) * priceAt(y.h, to)! - unitsAt(x.h, to) * priceAt(x.h, to)!), [list, to]);
  const total = useMemo(() => totalSeries(list.map((x) => x.h), from, to), [list, from, to]);
  const xs = useMemo(() => dateXs(total.dates), [total]);
  const times = useMemo(() => total.dates.map(Date.parse), [total]);
  if (!held.length) return null;
  const gain = Math.round(total.gain * 100);
  return (
    <section className="card @container flex flex-1 flex-col" aria-labelledby="inv-t">
      <div className="mb-2.5 flex items-baseline justify-between">
        <h2 id="inv-t" className="h2">{t('nav.investments')}</h2>
        <Link className="link" to="/inversiones">{t('investments.see')}</Link>
      </div>
      <div className="flex flex-1 flex-col gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-baseline gap-3">
            <BigMoney cents={Math.round(total.value.at(-1)! * 100)} className="kpi-n" style={{ margin: 0 }} />
            {total.dates.length > 1 && <p className={`num m-0 text-[13px] font-bold ${gain > 0 ? 'text-in' : ''}`}>{signed(gain)} {periodText(total.dates[0], from, MONTHS)}</p>}
          </div>
          {total.dates.length > 1 ? (
            <>
              <Plot
                className="mt-3 min-h-[104px] flex-1"
                xs={xs}
                times={times}
                values={total.value}
                compare={total.flat}
                domain={domain([...total.value, ...total.flat], 0.06)}
                label={t('investments.total')}
              />
              <div className="mt-3 flex flex-wrap gap-[18px]">
                <span className="key"><i />{t('investments.value')}</span>
                <span className="key"><i className="base" />{t('investments.flat')}</span>
              </div>
            </>
          ) : (
            <p className="text-[13px] text-muted">{t('investments.noGraph')}</p>
          )}
        </div>
        <div className="min-w-0">
          {held.slice(0, MAX_ROWS).map(({ a, h }) => {
            const s = priceSeries(h, from, to);
            const price = priceAt(h, to)!;
            const units = unitsAt(h, to);
            return (
              <Link key={a.id} className="invrow" to={`/inversiones/${a.id}`}>
                <span className="flex min-w-0 flex-col">
                  <span className="txd" title={a.name}>{a.name}</span>
                  <span className="txs num">{decimal(units, 6)} × {euroPrice(price)}</span>
                </span>
                <span className="spark">{s.points.length > 1 && <Plot thin className="h-7" xs={dateXs(s.points.map((p) => p.date))} times={s.points.map((p) => Date.parse(p.date))} values={s.points.map((p) => p.value)} domain={domain(s.points.map((p) => p.value), 0.1)} />}</span>
                <span className="amt">{money(Math.round(units * price * 100))}</span>
                <span className={`pct ${(s.change ?? 0) > 0 ? 'text-in' : ''}`} style={{ fontSize: 13, color: (s.change ?? 0) > 0 ? 'var(--in)' : undefined }}>{s.change == null ? '' : signedPercent(s.change)}</span>
              </Link>
            );
          })}
        </div>
      </div>
    </section>
  );
}
