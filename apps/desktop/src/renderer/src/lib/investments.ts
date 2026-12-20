/** What the investment graphs show, worked out from daily prices in euros and the trades. */
import type { InvestmentHistory } from '@finanzas/core';

const UNIT = 1_000_000;

export interface Point {
  date: string;
  value: number;
}

/** The last item on or before a date (items sorted by date). */
function upTo<T extends { date: string }>(items: T[], date: string): T | undefined {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid]!.date <= date) lo = mid + 1;
    else hi = mid;
  }
  return items[lo - 1];
}

/** Euros per unit on a date, or null before the first known price. */
export const priceAt = (h: InvestmentHistory, date: string): number | null => upTo(h.prices, date)?.eur ?? null;

export const unitsAt = (h: InvestmentHistory, date: string): number => h.trades.reduce((u, t) => (t.date <= date ? u + t.unitsMicro : u), 0) / UNIT;

/** An investment's price over a period, which starts later if its prices do. */
export function priceSeries(h: InvestmentHistory, from: string, to: string): { points: Point[]; change: number | null } {
  const start = priceAt(h, from);
  const points = [
    ...(start != null ? [{ date: from, value: start }] : []),
    ...h.prices.filter((p) => p.date > from && p.date <= to).map((p) => ({ date: p.date, value: p.eur })),
  ];
  const first = points[0];
  return { points, change: first && points.length > 1 ? points.at(-1)!.value / first.value - 1 : null };
}

export interface TotalSeries {
  dates: string[];
  /** Units held × price, in euros. */
  value: number[];
  /** What it would be worth if no price had moved: the starting value plus purchases, less sales. */
  flat: number[];
  /** Purchases less sales since the start of the period, at each day's price. */
  contributed: number;
  gain: number;
}

/**
 * All the investments together. Units held from before the first known price count as put in on
 * that day: there's no telling what they were worth earlier.
 */
export function totalSeries(list: InvestmentHistory[], from: string, to: string): TotalSeries {
  const days = new Set([from]);
  for (const h of list) for (const x of [...h.prices, ...h.trades]) if (x.date > from && x.date <= to) days.add(x.date);
  const state = list.map((h) => ({ h, p: 0, t: 0, price: null as number | null, units: 0 }));
  const out: TotalSeries = { dates: [], value: [], flat: [], contributed: 0, gain: 0 };
  let flat = 0;
  for (const date of [...days].sort()) {
    let value = 0;
    let put = 0;
    for (const s of state) {
      const before = s.price == null ? 0 : s.units;
      for (; s.t < s.h.trades.length && s.h.trades[s.t]!.date <= date; s.t++) s.units += s.h.trades[s.t]!.unitsMicro / UNIT;
      for (; s.p < s.h.prices.length && s.h.prices[s.p]!.date <= date; s.p++) s.price = s.h.prices[s.p]!.eur;
      if (s.price == null) continue;
      value += s.units * s.price;
      put += (s.units - before) * s.price;
    }
    flat += put;
    if (date !== from) out.contributed += put;
    // Nothing to draw before the first investment.
    if (!out.dates.length && value === 0) continue;
    out.dates.push(date);
    out.value.push(value);
    out.flat.push(flat);
  }
  out.gain = (out.value.at(-1) ?? 0) - (out.flat.at(-1) ?? 0);
  return out;
}

export interface TradeRow {
  id: number;
  date: string;
  units: number;
  /** The price that day; null before the first known one. */
  price: number | null;
  /** How the price has changed since then. */
  change: number | null;
}

/** Trades at each day's price. The averages are null unless every trade's price is known. */
export function tradeSummary(h: InvestmentHistory): { rows: TradeRow[]; averagePrice: number | null; gain: number | null } {
  const last = h.prices.at(-1)?.eur ?? null;
  const rows = h.trades.map((t) => {
    const price = priceAt(h, t.date);
    return { id: t.id, date: t.date, units: t.unitsMicro / UNIT, price, change: price != null && last != null ? last / price - 1 : null };
  });
  if (last == null || rows.some((r) => r.price == null)) return { rows, averagePrice: null, gain: null };
  const buys = rows.filter((r) => r.units > 0);
  const bought = buys.reduce((s, r) => s + r.units, 0);
  return {
    rows,
    averagePrice: bought ? buys.reduce((s, r) => s + r.units * r.price!, 0) / bought : null,
    gain: rows.reduce((s, r) => s + r.units * (last - r.price!), 0),
  };
}

/** The same day `months` earlier, or that month's last day. */
export function monthsBefore(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(y, m - months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 - months, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

/** Whether a series begins noticeably later than the period asked for. */
export const startsLate = (first: string | undefined, from: string): boolean => !!first && Date.parse(first) - Date.parse(from) > 7 * 86_400_000;
