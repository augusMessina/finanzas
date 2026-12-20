import type { InvestmentHistory } from '@finanzas/core';
import { describe, expect, it } from 'vitest';
import { monthsBefore, priceSeries, startsLate, totalSeries, tradeSummary, unitsAt } from '../src/renderer/src/lib/investments.ts';
import { axis, curve, dateXs, nearest, niceTicks } from '../src/renderer/src/lib/plot.ts';

const U = 1_000_000;
const history = (prices: [string, number][], trades: [string, number][]): InvestmentHistory => ({
  assetId: 1,
  prices: prices.map(([date, eur]) => ({ date, eur })),
  trades: trades.map(([date, units], i) => ({ id: i + 1, date, unitsMicro: units * U })),
});
const fund = history([['2026-01-05', 10], ['2026-02-02', 12], ['2026-03-02', 15]], [['2026-01-10', 10], ['2026-02-10', 5], ['2026-02-20', -3]]);

describe('totalSeries', () => {
  it('splits the change into what was put in and what prices did', () => {
    const s = totalSeries([fund], '2026-01-31', '2026-03-31');
    expect(s.dates).toEqual(['2026-01-31', '2026-02-02', '2026-02-10', '2026-02-20', '2026-03-02']);
    expect(s.value).toEqual([100, 120, 180, 144, 180]);
    expect(s.flat).toEqual([100, 100, 160, 124, 124]);
    expect(s.contributed).toBe(24);
    // 10 units rise by 2, then 12 units rise by 3.
    expect(s.gain).toBe(56);
  });
  it('starts at the first purchase, which counts as put in', () => {
    const s = totalSeries([fund], '2025-12-01', '2026-01-31');
    expect(s).toMatchObject({ dates: ['2026-01-10'], value: [100], contributed: 100, gain: 0 });
  });
  it('units held since before the first known price are not a gain', () => {
    const old = history([['2026-02-01', 20], ['2026-02-03', 21]], [['2020-01-01', 2]]);
    expect(totalSeries([fund, old], '2026-01-31', '2026-02-05')).toMatchObject({ value: [100, 140, 160, 162], contributed: 40, gain: 22 });
  });
  it('is empty without prices', () => {
    expect(totalSeries([history([], [['2026-01-01', 1]])], '2026-01-01', '2026-02-01')).toMatchObject({ dates: [], contributed: 0, gain: 0 });
    expect(totalSeries([], '2026-01-01', '2026-02-01').dates).toEqual([]);
  });
});

describe('one investment', () => {
  it('price over a period, carrying in the last price before it', () => {
    const s = priceSeries(fund, '2026-01-31', '2026-02-28');
    expect(s.points).toEqual([{ date: '2026-01-31', value: 10 }, { date: '2026-02-02', value: 12 }]);
    expect(s.change).toBeCloseTo(0.2);
    expect(priceSeries(fund, '2025-01-01', '2026-01-06')).toEqual({ points: [{ date: '2026-01-05', value: 10 }], change: null });
  });
  it('trades at the price of their day', () => {
    const s = tradeSummary(fund);
    expect(s.rows.map((r) => r.price)).toEqual([10, 12, 12]);
    expect(s.averagePrice).toBeCloseTo(160 / 15);
    expect(s.gain).toBeCloseTo(10 * 5 + 5 * 3 - 3 * 3);
    expect(unitsAt(fund, '2026-02-15')).toBe(15);
  });
  it("makes no average up when a purchase's price isn't known", () => {
    const s = tradeSummary(history([['2026-02-01', 20]], [['2020-01-01', 2], ['2026-02-03', 1]]));
    expect(s).toMatchObject({ averagePrice: null, gain: null });
    expect(s.rows.map((r) => r.price)).toEqual([null, 20]);
  });
});

it('monthsBefore keeps the day, or the last of a shorter month', () => {
  expect(monthsBefore('2026-12-15', 12)).toBe('2025-12-15');
  expect(monthsBefore('2026-03-31', 1)).toBe('2026-02-28');
  expect(monthsBefore('2026-01-31', 3)).toBe('2025-10-31');
  expect(startsLate('2026-01-05', '2026-01-01')).toBe(false);
  expect(startsLate('2026-01-15', '2026-01-01')).toBe(true);
});

describe('plot', () => {
  it('round ticks inside the domain', () => {
    expect(niceTicks([68, 81])).toEqual({ values: [70, 75, 80], step: 5 });
    expect(niceTicks([71.2, 80.9])).toEqual({ values: [72.5, 75, 77.5, 80], step: 2.5 });
  });
  it.each([false, true])('the curve passes through its points and never leaves their range (smooth: %s)', (smooth) => {
    const xs = dateXs(['2026-01-01', '2026-01-02', '2026-01-05', '2026-01-11']);
    const ys = [0.1, 0.9, 0.85, 0.2];
    const c = curve(xs, ys, smooth);
    xs.forEach((x, i) => expect(c.at(x)).toBeCloseTo(ys[i]!));
    for (let x = 0; x <= 1; x += 0.01) {
      expect(c.at(x)).toBeGreaterThanOrEqual(0.1 - 1e-9);
      expect(c.at(x)).toBeLessThanOrEqual(0.9 + 1e-9);
      expect(Math.abs(c.at(x + 0.001) - c.at(x))).toBeLessThan(0.03); // continuous: no jumps
    }
    expect(nearest(xs, 0.24)).toBe(1);
  });
});

describe('axis', () => {
  it('has four equal, round steps that hold every value', () => {
    expect(axis(0, 7750)).toEqual({ domain: [0, 8000], ticks: [0, 2000, 4000, 6000, 8000] });
    expect(axis(-11_000, 19_300)).toEqual({ domain: [-20_000, 20_000], ticks: [-20_000, -10_000, 0, 10_000, 20_000] });
    for (const [lo, hi] of [[0, 0], [0, 1], [0, 8000], [-50, 0], [-999, 12], [0, 123_456_789]] as const) {
      const { domain: [a, b], ticks } = axis(lo, hi);
      expect(ticks).toHaveLength(5);
      expect(a).toBeLessThanOrEqual(lo);
      expect(b).toBeGreaterThanOrEqual(hi);
      expect(b).toBeGreaterThan(a);
    }
  });
});
