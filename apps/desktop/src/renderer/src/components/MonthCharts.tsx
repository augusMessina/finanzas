import { useMemo, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { euros0, monthShort, percent } from '../lib/format.ts';
import { frame, settle, type Frame, type Item, type Line, type Target } from '../lib/glide.ts';
import { axis, curve, monthTime } from '../lib/plot.ts';
import { inside, PointerTip, useGlide, usePointer } from './Plot.tsx';

/*
 * Evolution's graphs: a few months to several years, one step per month. Another period zooms
 * them in time, with the same movement as Plot.
 */

/** The frame to draw, moving or still. */
function useFrame(target: Target): Frame {
  const still = useMemo(() => frame(settle(target)), [target]);
  return useGlide(target) ?? still;
}

const scales = (f: Frame) => {
  const [start, end] = f.window;
  return {
    x: (t: number) => (t - start) / (end - start),
    y: (v: number, [lo, hi] = f.domain) => (hi - v) / (hi - lo),
  };
};

/** The months named under a graph: all of them up to a year, then one in two, three… */
const monthItems = (months: string[]): Item[] => {
  const every = Math.ceil(months.length / 12);
  return months.filter((_, i) => i % every === 0).map((m) => ({ at: monthTime(m), text: monthShort(m) }));
};

/** The grid and what the axes say. `pad`: how far the grid goes beyond the months, in px. */
function Axes({ f, pad = 0 }: { f: Frame; pad?: number }) {
  const { x, y } = scales(f);
  const at = (top: number, opacity: number): CSSProperties => ({ top: `${top * 100}%`, opacity: opacity * inside(top) });
  const key = (i: Item) => `${i.at} ${i.text}`;
  return (
    <div aria-hidden="true">
      {f.items.ticks?.map((i) => <span key={key(i)} className="plot-grid" style={{ ...at(y(i.at), i.opacity), left: -pad, right: -pad }} />)}
      {f.items.ticks?.map((i) => <span key={key(i)} className="plot-axis -translate-y-1/2" style={{ ...at(y(i.at), i.opacity), right: `calc(100% + ${pad + 8}px)` }}>{i.text}</span>)}
      {f.items.right?.map((i) => <span key={key(i)} className="plot-axis -translate-y-1/2 text-accent" style={{ ...at(y(i.at, f.right), i.opacity), left: `calc(100% + ${pad + 8}px)` }}>{i.text}</span>)}
      {f.items.dates?.map((i) => <span key={key(i)} className="plot-axis -translate-x-1/2" style={{ top: 'calc(100% + 5px)', left: `${x(i.at) * 100}%`, opacity: i.opacity * inside(x(i.at)) }}>{i.text}</span>)}
    </div>
  );
}

/** A line of the frame as curve() takes it: only the points with a value, as fractions of the plot. */
function lineOf(f: Frame, k: number, range = f.domain) {
  const { x, y } = scales(f);
  const has = f.times.map((_, i) => i).filter((i) => f.lines[k]![i] != null);
  const scale = (f.window[1] - f.window[0]) / (range[1] - range[0]);
  return { xs: has.map((i) => x(f.times[i]!)), ys: has.map((i) => y(f.lines[k]![i]!, range)), m: has.map((i) => -f.slopes![k]![i]! * scale) };
}

export interface MonthBar {
  month: string;
  income: number;
  spending: number;
  /** From 0 to 1; null without income. */
  rate: number | null;
}

/** Income and spending as bars, and the savings rate as a line on its own axis. */
export function MonthBars({ data, label, tip }: { data: MonthBar[]; label: string; tip: (i: number) => ReactNode }) {
  const { at, set, handlers } = usePointer();
  const target = useMemo((): Target => {
    const times = data.map((m) => monthTime(m.month));
    const money = data.flatMap((m) => [m.income, m.spending]);
    const left = axis(Math.min(0, ...money), Math.max(0, ...money));
    const top = Math.min(1, Math.ceil(Math.max(0.4, ...data.map((m) => m.rate ?? 0)) * 10) / 10);
    return {
      times,
      lines: [data.map((m) => m.income), data.map((m) => m.spending), data.map((m) => m.rate)],
      window: [times[0]! - 0.5, times.at(-1)! + 0.5],
      domain: left.domain,
      right: [0, top],
      items: {
        ticks: left.ticks.map((v) => ({ at: v, text: euros0(v) })),
        right: [0, 1, 2, 3, 4].map((i) => ({ at: (top * i) / 4, text: percent((top * i) / 4) })),
        dates: monthItems(data.map((m) => m.month)),
      },
      smooth: true,
    };
  }, [data]);
  const f = useFrame(target);
  const n = data.length;
  const over = at && Math.min(n - 1, Math.floor(at.x * n));
  // Moving the pointer redraws only the readout.
  const drawn = useMemo(() => {
    const { x, y } = scales(f);
    const band = 100 / (f.window[1] - f.window[0]);
    const zero = y(0);
    const bar = (k: number, t: number, i: number, left: string, className: string) => {
      const top = y(f.lines[k]![i] ?? 0);
      return <span key={`${k} ${t}`} className={`month-bar ${className} ${top > zero ? 'below' : ''}`} style={{ left, width: `calc(${band * 0.2}% - 1px)`, top: `${Math.min(top, zero) * 100}%`, height: `${Math.abs(zero - top) * 100}%` }} />;
    };
    const rate = lineOf(f, 2, f.right);
    return (
      <>
        {f.times.map((t, i) => {
          const mid = x(t) * 100;
          if (mid < -band || mid > 100 + band) return null;
          return [bar(0, t, i, `${mid - band * 0.2}%`, 'bg-in'), bar(1, t, i, `calc(${mid}% + 1px)`, 'bg-text opacity-55')];
        })}
        {rate.xs.length > 1 && (
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
            <path className="plot-line" vectorEffect="non-scaling-stroke" style={{ strokeWidth: 2.5 }} d={curve(rate.xs, rate.ys, rate.m).path} />
          </svg>
        )}
      </>
    );
  }, [f]);
  const dots = lineOf(f, 2, f.right);
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (e.key === 'Escape') set(null);
    if (!step) return;
    e.preventDefault();
    const i = over == null ? (step > 0 ? 0 : n - 1) : Math.max(0, Math.min(n - 1, over + step));
    set({ x: (i + 0.5) / n, y: 60 });
  };
  return (
    <div className="relative h-[280px]">
      {/* The arrow keys move the readout too. */}
      <div className="plot-box" style={{ top: 6, right: 40, bottom: 30, left: 56 }} role="application" aria-label={label} tabIndex={0} onKeyDown={onKeyDown} onBlur={() => set(null)} {...handlers}>
        <Axes f={f} />
        {over != null && <span className="absolute inset-y-0 bg-track" style={{ left: `${(over / n) * 100}%`, width: `${100 / n}%` }} />}
        <div className="plot-clip">
          {drawn}
          {dots.xs.map((x, i) => {
            const big = over != null && Math.abs(x - (over + 0.5) / n) < 0.2 / n;
            return <span key={i} className={`month-dot ${big ? 'big' : ''}`} style={{ left: `${x * 100}%`, top: `${dots.ys[i]! * 100}%` }} />;
          })}
        </div>
        {at && over != null && <PointerTip at={at}>{tip(over)}</PointerTip>}
      </div>
    </div>
  );
}

/** Amounts that add up to a total, stacked in order. */
export function MonthStack({ months, series, label, tip }: { months: string[]; series: { key: string; color?: string; values: number[] }[]; label: string; tip: (i: number) => ReactNode }) {
  const { at, handlers } = usePointer();
  const target = useMemo((): Target => {
    const sum = months.map(() => 0);
    const lines: Line[] = series.map((s) => s.values.map((v, i) => (sum[i]! += v)));
    const all = lines.flat() as number[];
    const left = axis(Math.min(0, ...all), Math.max(0, ...all));
    return { times: months.map(monthTime), lines, domain: left.domain, items: { ticks: left.ticks.map((v) => ({ at: v, text: euros0(v) })), dates: monthItems(months) }, smooth: true };
  }, [months, series]);
  const f = useFrame(target);
  const areas = useMemo(() => {
    const zero = scales(f).y(0) * 100;
    return series.map((s, k) => {
      const top = lineOf(f, k);
      const under = k > 0 ? lineOf(f, k - 1) : null;
      const back = under ? curve(under.xs.reverse(), under.ys.reverse(), under.m.reverse()).path.slice(1) : `${top.xs.at(-1)! * 1000},${zero}L${top.xs[0]! * 1000},${zero}`;
      return <path key={s.key} d={`${curve(top.xs, top.ys, top.m).path}L${back}Z`} fill={s.color} fillOpacity={0.9} />;
    });
  }, [f, series]);
  return (
    <div className="relative h-[240px]">
      <div className="plot-box" style={{ top: 6, right: 12, bottom: 30, left: 76 }} {...handlers}>
        <Axes f={f} pad={12} />
        <div className="plot-clip">
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" aria-label={label}>{areas}</svg>
        </div>
        {at && (
          <>
            <span className="plot-cross" style={{ left: `${at.x * 100}%` }} />
            <PointerTip at={at}>{tip(Math.round(at.x * (months.length - 1)))}</PointerTip>
          </>
        )}
      </div>
    </div>
  );
}
