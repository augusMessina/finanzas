import { describe, expect, it } from 'vitest';
import { frame, retarget, settle, tick, type Glide, type Target } from '../src/renderer/src/lib/glide.ts';

const VALUES = [10, 12, 11, 15, 14, 18, 17, 21, 20, 24];
const months = (first: number, n = 5): Target => {
  const times = Array.from({ length: n }, (_, i) => first + i);
  const values = times.map((t) => VALUES[t]!);
  return { times, lines: [values], labels: times.map(String), domain: [Math.min(...values) - 1, Math.max(...values) + 1], smooth: true };
};
const run = (g: Glide, seconds: number) => {
  for (let t = 0; t < seconds && g.moving; t += 1 / 60) tick(g, 1 / 60);
  return g;
};

describe('glide', () => {
  it('starts exactly where it was', () => {
    const f = frame(retarget(settle(months(2)), months(3)));
    expect(f.window).toEqual([2, 6]);
    expect(f.domain).toEqual(months(2).domain);
    expect(f.times).toEqual([2, 3, 4, 5, 6, 7]);
    const before = frame(settle(months(2)));
    expect(f.slopes![0]!.slice(0, 5)).toEqual(before.slopes![0]);
  });

  it('keeps every month at its own value while the window moves', () => {
    const g = run(retarget(settle(months(3)), months(2)), 0.1);
    const f = frame(g);
    expect(g.moving).toBe(true);
    f.times.forEach((t, i) => expect(f.lines[0]![i]).toBe(VALUES[t]));
    expect(f.window[0]).toBeGreaterThan(2);
    expect(f.window[0]).toBeLessThan(3);
  });

  it('ends on the new period, without overshooting', () => {
    const g = retarget(settle(months(2)), months(3));
    while (g.moving) {
      tick(g, 1 / 60);
      expect(g.end.x).toBeLessThanOrEqual(7);
    }
    expect(frame(g)).toEqual(frame(settle(months(3))));
    expect(g.moving).toBe(false);
  });

  it('settles in well under a second', () => {
    expect(run(retarget(settle(months(2)), months(3)), 0.8).moving).toBe(false);
  });

  it('carries on from where it is when the month changes again', () => {
    const a = run(retarget(settle(months(2)), months(3)), 0.08);
    const at = a.end.x;
    const speed = a.end.v;
    const b = retarget(a, months(4));
    expect(b.end.x).toBe(at);
    expect(b.end.v).toBe(speed);
    expect(frame(run(b, 1))).toEqual(frame(settle(months(4))));
  });

  it('mixes values that differ for the same date, and dates only one period has', () => {
    const a: Target = { times: [0, 2, 4], lines: [[0, 2, 4], [0, 0, 0]], domain: [0, 4], smooth: false };
    const b: Target = { times: [1, 2, 5], lines: [[5, 2, 5], [3, 3, 3]], domain: [0, 5], smooth: false };
    const f = frame(retarget(settle(a), b));
    expect(f.times).toEqual([0, 1, 2, 4, 5]);
    expect(f.lines[0]).toEqual([0, 1, 2, 4, 5]); // 1 sits on the old line, not at its new value yet
    expect(f.lines[1]).toEqual([0, 0, 0, 0, 0]); // carries on level with the old line, instead of stepping to 3
  });

  it('swaps periods that have nothing in common', () => {
    expect(retarget(settle(months(0, 3)), months(6, 3)).moving).toBe(false);
  });

  it('zooms to a longer period, keeping every month at its own value', () => {
    const g = run(retarget(settle(months(6, 4)), months(0, 10)), 0.1);
    const f = frame(g);
    expect(g.moving).toBe(true);
    expect(f.window[1]).toBe(9);
    expect(f.window[0]).toBeGreaterThan(0);
    expect(f.window[0]).toBeLessThan(6);
    f.times.forEach((t, i) => expect(f.lines[0]![i]).toBe(VALUES[t]));
    expect(frame(run(g, 1))).toEqual(frame(settle(months(0, 10))));
  });

  it('leaves months without a value empty', () => {
    const line = (times: number[], ys: (number | null)[]): Target => ({ times, lines: [ys], domain: [0, 4], smooth: true });
    const f = frame(retarget(settle(line([2, 3, 4], [null, 1, 2])), line([0, 1, 2, 3, 4], [3, null, null, 1, 2])));
    expect(f.lines[0]).toEqual([3, null, null, 1, 2]);
    expect(f.slopes![0]![1]).toBeNull();
  });

  it('keeps shared labels, and swaps the others without showing both', () => {
    const at = (t: Target, ...ticks: number[]): Target => ({ ...t, items: { ticks: ticks.map((v) => ({ at: v, text: `${v}` })) } });
    const g = retarget(settle(at(months(2), 10, 12)), at(months(3), 12, 15));
    const opacity = (v: number) => frame(g).items.ticks!.find((i) => i.at === v)?.opacity;
    expect([opacity(10), opacity(12), opacity(15)]).toEqual([1, 1, 0]);
    while (g.moving) {
      tick(g, 1 / 60);
      expect(opacity(12)).toBe(1);
      expect(Math.min(opacity(10) ?? 0, opacity(15)!)).toBe(0);
    }
    expect([opacity(10), opacity(15)]).toEqual([undefined, 1]);
  });
});
