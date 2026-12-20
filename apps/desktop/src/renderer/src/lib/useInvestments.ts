import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from './api.ts';
import { date, shortDate, monthShort } from './format.ts';
import { startsLate } from './investments.ts';
import { dateXs } from './plot.ts';

/** The investments in use, each with its prices and trades. */
export function useInvestments() {
  const assets = useApi('assets:list', []);
  const history = useApi('assets:history', []);
  const list = useMemo(() => {
    const byId = new Map(history.data?.map((h) => [h.assetId, h]));
    return (assets.data ?? []).filter((a) => a.isin != null && !a.archived).flatMap((a) => (byId.has(a.id) ? [{ a, h: byId.get(a.id)! }] : []));
  }, [assets.data, history.data]);
  return {
    list,
    ready: !!assets.data && !!history.data,
    error: assets.error ?? history.error,
    retry: () => (void assets.refetch(), void history.refetch()),
  };
}

/** "in 12 months", or "since 3 Mar 2026" when the prices (or the first purchase) start later than that. */
export function usePeriodText() {
  const { t } = useTranslation();
  return (first: string | undefined, from: string, months: number) => (startsLate(first, from) ? t('investments.since', { date: date(first) }) : t('investments.inMonths', { count: months }));
}

/** Labels under a graph: the months, or a day a week on short periods. */
export function dateTicks(dates: string[]): { x: number; label: string }[] {
  if (dates.length < 2) return [];
  const first = dates[0]!;
  const last = dates.at(-1)!;
  const days = (Date.parse(last) - Date.parse(first)) / 86_400_000;
  const at: string[] = [];
  if (days <= 45) {
    const step = Math.max(1, Math.round(days / 4));
    for (let d = 0; d < days; d += step) at.push(new Date(Date.parse(first) + d * 86_400_000).toISOString().slice(0, 10));
  } else {
    for (let d = new Date(`${first.slice(0, 7)}-01T00:00:00Z`); ; ) {
      d.setUTCMonth(d.getUTCMonth() + 1);
      const day = d.toISOString().slice(0, 10);
      if (day > last) break;
      at.push(day);
    }
  }
  const xs = dateXs([first, ...at, last]).slice(1, -1);
  return at.map((d, i) => ({ x: xs[i]!, label: days <= 45 ? shortDate(d) : monthShort(d.slice(0, 7)) })).filter((x) => x.x < 0.96);
}

/** The periods the graphs can show, in months. */
export const PERIODS = [1, 3, 6, 12] as const;
export type Months = (typeof PERIODS)[number];
