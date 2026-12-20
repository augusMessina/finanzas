import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { frame, retarget, sameTarget, settle, tick, type Frame, type Glide, type Item, type Target } from '../lib/glide.ts';
import { curve, nearest } from '../lib/plot.ts';

/** Where the pointer is over a plot: x from 0 to 1, y in pixels; null when it's elsewhere. Continuous: it never jumps between points. */
export function usePointer() {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return {
    at,
    set: setAt,
    handlers: {
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        const b = e.currentTarget.getBoundingClientRect();
        setAt({ x: Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)), y: e.clientY - b.top });
      },
      onPointerLeave: () => setAt(null),
    },
  };
}

const GAP = 14;

/**
 * The readout beside the pointer. It moves with it exactly; only when it runs out of room does it
 * glide to the other side, with some slack so it doesn't go back and forth.
 */
export function PointerTip({ at, children }: { at: { x: number; y: number }; children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const widest = useRef(0);
  const left = useRef<boolean | null>(null);
  useLayoutEffect(() => {
    const box = inner.current!;
    const plot = outer.current!.parentElement!;
    // Figures of different lengths must not make it twitch: it only grows.
    box.style.minWidth = '';
    widest.current = Math.max(widest.current, box.offsetWidth);
    box.style.minWidth = `${widest.current}px`;
    const x = at.x * plot.clientWidth;
    const y = Math.max(0, Math.min(plot.clientHeight - box.offsetHeight, at.y - box.offsetHeight / 2));
    outer.current!.style.transform = `translate(${x}px, ${y}px)`;
    const first = left.current == null;
    const spare = plot.clientWidth - (x + GAP + widest.current);
    if (spare < 0) left.current = x > plot.clientWidth / 2;
    else if (first || spare > 40) left.current = false;
    if (first) box.style.transition = 'none';
    box.style.transform = left.current ? `translateX(calc(-100% - ${GAP}px))` : `translateX(${GAP}px)`;
    if (first) {
      void box.offsetWidth; // Applies it, so it appears on its side instead of sliding there.
      box.style.transition = '';
    }
  });
  return <div ref={outer} className="plot-tip"><div ref={inner}>{children}</div></div>;
}

export interface PlotMark {
  x: number;
  value: number;
  kind: 'buy' | 'sell';
}

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The frame to draw while the graph moves to another period; null when it's still. */
export function useGlide(target: Target | null) {
  const glide = useRef<Glide | null>(null);
  const raf = useRef(0);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  // Here rather than in an effect, so the new period is never painted before it starts moving.
  if (!target) glide.current = null;
  else if (!glide.current || reduced()) glide.current = settle(target);
  else if (!sameTarget(glide.current.target, target)) glide.current = retarget(glide.current, target);

  const moving = glide.current?.moving ?? false;
  useEffect(() => {
    if (!moving) return;
    let last = performance.now();
    const loop = (now: number) => {
      const g = glide.current;
      // A long gap (a busy or hidden window) counts as one slow frame, so it doesn't skip the motion.
      if (g) tick(g, Math.min(Math.max(now - last, 0) / 1000, 1 / 30));
      last = now;
      redraw();
      if (g?.moving) raf.current = requestAnimationFrame(loop);
    };
    raf.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf.current);
  }, [moving]);
  return moving ? frame(glide.current!) : null;
}

/** What a Plot moves between. The points are drawn to scale, so `x` and `times` say the same. */
export function plotTarget({ times, values, compare, labels, marks = [], domain, smooth, ticks, dates }: {
  times: number[];
  values: number[];
  compare?: number[];
  labels?: string[];
  marks?: PlotMark[];
  domain: [number, number];
  smooth?: boolean;
  ticks?: Item[];
  dates?: Item[];
}): Target {
  const [start, end] = [times[0]!, times.at(-1)!];
  return {
    times,
    lines: compare ? [values, compare] : [values],
    labels,
    domain,
    smooth: !!smooth,
    items: { ticks: ticks ?? [], dates: dates ?? [], marks: marks.map((m) => ({ at: start + m.x * (end - start), value: m.value, kind: m.kind })) },
  };
}

/** 1 inside the plot, down to 0 just past either end: for what isn't cut off by the graph itself. */
export const inside = (x: number) => Math.max(0, Math.min(1, 1 + Math.min(x, 1 - x) * 40));

/**
 * A line graph that fills its box: the main line, optionally a dashed one to compare with (the
 * space between them shaded), purchases and sales, and a readout that follows the pointer.
 */
export function Plot({ xs: restXs, values: restValues, compare: restCompare, times, labels, motion, level, domain, ticks = [], marks = [], smooth, area, lastDot, thin, label, tip, className = '', style }: {
  xs: number[];
  values: number[];
  compare?: number[];
  /** When the points are. With it, a change of period slides the graph along in time instead of swapping it. */
  times?: number[];
  /** One per point, under the graph (leave 28px for them); they slide with it. Needs `times`. */
  labels?: string[];
  /** From useGlide(), when whoever draws the axes moves them along; instead of `times`. */
  motion?: Frame | null;
  /** A dashed horizontal line at this value. */
  level?: number | null;
  domain: [number, number];
  ticks?: number[];
  marks?: PlotMark[];
  smooth?: boolean;
  area?: boolean;
  lastDot?: boolean;
  thin?: boolean;
  /** For screen readers; without it the graph is decoration. */
  label?: string;
  /** The readout for the point nearest to the pointer; without it the graph doesn't react. */
  tip?: (i: number) => ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const { at: pointer, handlers } = usePointer();
  const x = pointer?.x;
  const own = useGlide(times && motion === undefined ? plotTarget({ times, values: restValues, compare: restCompare, labels, marks, domain, smooth }) : null);
  const moving = motion ?? own;
  const [lo, hi] = moving?.domain ?? domain;
  const [start, end] = moving?.window ?? [0, 1];
  const place = (t: number) => (t - start) / (end - start);
  const xs = moving ? moving.times.map(place) : restXs;
  const values = (moving?.lines[0] as number[] | undefined) ?? restValues;
  const compare = moving ? (moving.lines[1] as number[] | undefined) : restCompare;
  const bend = moving?.slopes ? moving.slopes[0]!.map((m) => (-m! * (end - start)) / (hi - lo)) : smooth;
  const y = (v: number) => (hi - v) / (hi - lo);
  // Moving the pointer redraws only the readout.
  const main = useMemo(() => curve(xs, values.map(y), bend), [xs, values, lo, hi, bend]); // eslint-disable-line react-hooks/exhaustive-deps
  const base = useMemo(() => compare && curve(xs, compare.map(y)), [xs, compare, lo, hi]); // eslint-disable-line react-hooks/exhaustive-deps
  const gap = useMemo(() => {
    if (compare) return `${main.path}L${compare.map((v, i) => `${(xs[i]! * 1000).toFixed(2)},${(y(v) * 100).toFixed(3)}`).reverse().join('L')}Z`;
    return area ? `${main.path}L${xs.at(-1)! * 1000},100L${xs[0]! * 1000},100Z` : null;
  }, [main, compare, area, xs, lo, hi]); // eslint-disable-line react-hooks/exhaustive-deps
  const at = (px: number, py: number): CSSProperties => ({ left: `${px * 100}%`, top: `${py * 100}%` });
  const months = moving ? moving.labels : labels;
  return (
    <div className={`plot ${className}`} style={style} {...(tip ? handlers : {})}>
      {moving
        ? moving.items.ticks?.map((i) => <span key={`${i.at} ${i.text}`} className="plot-grid" style={{ top: `${y(i.at) * 100}%`, opacity: i.opacity * inside(y(i.at)) }} />)
        : ticks.map((v) => <span key={v} className="plot-grid" style={{ top: `${y(v) * 100}%` }} />)}
      <svg data-moving={moving ? '' : undefined} viewBox="0 0 1000 100" preserveAspectRatio="none" {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
        {gap && <path className="plot-gap" d={gap} />}
        {base && <path className="plot-base" vectorEffect="non-scaling-stroke" d={base.path} />}
        {level != null && <path className="plot-base" vectorEffect="non-scaling-stroke" d={`M0,${y(level) * 100}L1000,${y(level) * 100}`} />}
        <path className="plot-line" vectorEffect="non-scaling-stroke" d={main.path} style={thin ? { strokeWidth: 1.75 } : undefined} />
      </svg>
      {moving
        ? moving.items.marks?.map((m, i) => <span key={i} className={`mark ${m.kind}`} style={{ ...at(place(m.at), y(m.value!)), opacity: m.opacity * inside(place(m.at)) * inside(y(m.value!)) }} />)
        : marks.map((m, i) => <span key={i} className={`mark ${m.kind}`} style={at(m.x, y(m.value))} />)}
      {lastDot && <span className="plot-last" style={at(1, main.at(1))} />}
      {months && (
        <div className="plot-labels" aria-hidden="true">
          {months.map((text, i) => {
            const px = Math.max(0, Math.min(1, xs[i]!));
            // Fades out within half a step past either end.
            const out = Math.abs(xs[i]! - px) * (restXs.length - 1) * 2;
            return out < 1 && <span key={moving ? moving.times[i] : times![i]} style={{ left: `${xs[i]! * 100}%`, transform: `translateX(${-px * 100}%)`, opacity: 1 - out }}>{text}</span>;
          })}
        </div>
      )}
      {tip && pointer && x != null && (
        <>
          <span className="plot-cross" style={{ left: `${x * 100}%` }} />
          <span className="plot-dot" style={at(x, main.at(x))} />
          <PointerTip at={pointer}>{tip(nearest(restXs, x))}</PointerTip>
        </>
      )}
    </div>
  );
}
