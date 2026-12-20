import { useMemo, type ReactNode } from 'react';
import { axisEuros } from '../lib/format.ts';
import { domain, niceTicks } from '../lib/plot.ts';
import { dateTicks } from '../lib/useInvestments.ts';
import { inside, Plot, plotTarget, useGlide, type PlotMark } from './Plot.tsx';

/** A large graph with its axes. Another period zooms it in time, axes included. */
export function AxisPlot({ dates, xs, values, compare, level, marks, height, label, tip }: { dates: string[]; xs: number[]; values: number[]; compare?: number[]; level?: number | null; marks?: PlotMark[]; height: number; label: string; tip: (i: number) => ReactNode }) {
  const d = useMemo(() => domain([...values, ...(compare ?? []), ...(level != null ? [level] : [])]), [values, compare, level]);
  const ticks = useMemo(() => niceTicks(d), [d]);
  const target = useMemo(() => {
    const times = dates.map(Date.parse);
    const [start, end] = [times[0]!, times.at(-1)!];
    return plotTarget({
      times, values, compare, marks, domain: d,
      ticks: ticks.values.map((v) => ({ at: v, text: axisEuros(v, ticks.step) })),
      dates: dateTicks(dates).map((m) => ({ at: Math.round(start + m.x * (end - start)), text: m.label })),
    });
  }, [dates, values, compare, marks, d, ticks]);
  const motion = useGlide(target);
  const [lo, hi] = motion?.domain ?? d;
  const [start, end] = motion?.window ?? [target.times[0]!, target.times.at(-1)!];
  const still = (k: string) => target.items![k]!.map((i) => ({ ...i, opacity: 1 }));
  const y = (v: number) => (hi - v) / (hi - lo);
  const x = (t: number) => (t - start) / (end - start);
  return (
    <div className="mt-5 grid gap-x-2.5" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}>
      <Plot style={{ height }} xs={xs} values={values} compare={compare} motion={motion} level={level} marks={marks} domain={d} ticks={ticks.values} label={label} tip={tip} />
      {/* The invisible copies give the column its width. */}
      <div className="num relative text-right text-xs font-semibold text-muted" aria-hidden="true">
        {target.items!.ticks!.map((i) => <span key={i.at} className="block h-0 overflow-hidden">{i.text}</span>)}
        {(motion?.items.ticks ?? still('ticks')).map((i) => <span key={`${i.at} ${i.text}`} className="absolute right-0 -translate-y-1/2 whitespace-nowrap" style={{ top: `${y(i.at) * 100}%`, opacity: motion ? i.opacity * inside(y(i.at)) : 1 }}>{i.text}</span>)}
      </div>
      <div className="relative mt-2.5 h-[18px] text-xs font-semibold text-muted" aria-hidden="true">
        {(motion?.items.dates ?? still('dates')).map((i) => <span key={`${i.at} ${i.text}`} className="absolute whitespace-nowrap" style={{ left: `${x(i.at) * 100}%`, opacity: motion ? i.opacity * inside(x(i.at)) : 1 }}>{i.text}</span>)}
      </div>
    </div>
  );
}
