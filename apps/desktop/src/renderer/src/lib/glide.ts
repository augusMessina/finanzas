/*
 * A graph of a period that moves in time. Another month slides the window along, and a longer or
 * shorter period zooms it: every point stays with its date, so a month's value never looks as if
 * it had changed. See useGlide in components/Plot.tsx.
 */
import { slopes } from './plot.ts';

type Range = [number, number];
/** One value per time; null where there's none. */
export type Line = (number | null)[];

/** Something at a place in the graph: an axis label, a purchase. Fades in or out if only one of the periods has it. */
export interface Item {
  at: number;
  value?: number;
  text?: string;
  kind?: string;
}

export interface Target {
  /** Where each point is in time, ascending, in any unit. */
  times: number[];
  lines: Line[];
  labels?: string[];
  domain: Range;
  /** The scale of a second axis. */
  right?: Range;
  /** The part of time on show; from the first point to the last if missing. */
  window?: Range;
  items?: Record<string, Item[]>;
  smooth: boolean;
}

export interface Frame extends Target {
  window: Range;
  /** Per line, in value per unit of time; only with `smooth`. */
  slopes?: Line[];
  items: Record<string, (Item & { opacity: number })[]>;
}

interface Spring { x: number; v: number; t: number }
type Pair = [number | null, number | null];
interface Point { time: number; v: Pair[]; m: Pair[]; label?: string }

export interface Glide {
  target: Target;
  moving: boolean;
  points: Point[];
  items: Record<string, (Item & { from: number; to: number })[]>;
  start: Spring;
  end: Spring;
  lo: Spring;
  hi: Spring;
  right: [Spring, Spring];
  /** 0 → 1: from the old values to the new ones, where they differ for the same date. */
  mix: Spring;
}

/** The odometer's stiffness, damped so it never overshoots; it keeps its speed when retargeted. */
const W = Math.sqrt(280);
const still = (x: number): Spring => ({ x, v: 0, t: x });
const toward = (s: Spring, t: number): Spring => ({ ...s, t });
function advance(s: Spring, dt: number): void {
  const d = s.x - s.t;
  const n = s.v + W * d;
  const e = Math.exp(-W * dt);
  s.x = s.t + (d + n * dt) * e;
  s.v = (s.v - W * n * dt) * e;
}

const sameList = (a?: readonly unknown[], b?: readonly unknown[]) => a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]));
const sameItem = (a: Item, b: Item) => a.at === b.at && a.value === b.value && a.text === b.text && a.kind === b.kind;
const sameItems = (a: Target['items'] = {}, b: Target['items'] = {}) => Object.keys({ ...a, ...b }).every((k) => a[k]?.length === b[k]?.length && a[k]!.every((x, i) => sameItem(x, b[k]![i]!)));
export const sameTarget = (a: Target, b: Target) =>
  a === b ||
  (a.smooth === b.smooth && sameList(a.domain, b.domain) && sameList(a.right, b.right) && sameList(a.window, b.window) && sameList(a.times, b.times) && sameList(a.labels, b.labels) &&
    a.lines.length === b.lines.length && a.lines.every((l, i) => sameList(l, b.lines[i])) && sameItems(a.items, b.items));

const windowOf = (t: Target): Range => t.window ?? [t.times[0] ?? 0, t.times.at(-1) ?? 0];

export function settle(target: Target): Glide {
  const { domain, right = [0, 1] } = target;
  const [start, end] = windowOf(target);
  return { target, moving: false, points: [], items: {}, start: still(start), end: still(end), lo: still(domain[0]), hi: still(domain[1]), right: [still(right[0]), still(right[1])], mix: still(1) };
}

/** A line's value at any time inside it, straight between points; undefined outside, or where it has none. */
function sample(times: number[], ys: Line, t: number): number | undefined {
  if (t < times[0]! || t > times.at(-1)!) return undefined;
  let i = 1;
  while (i < times.length - 1 && times[i]! < t) i++;
  const [a, b] = [ys[i - 1], ys[i]];
  if (t === times[i]) return b ?? undefined;
  if (t === times[i - 1]) return a ?? undefined;
  return a == null || b == null ? undefined : a + ((b - a) * (t - times[i - 1]!)) / (times[i]! - times[i - 1]!);
}

/** Slopes of the points that have a value. */
function lineSlopes(times: number[], ys: Line): Line {
  const has = times.map((_, i) => i).filter((i) => ys[i] != null);
  const out: Line = ys.map(() => null);
  if (has.length < 2) return ys.map((y) => (y == null ? null : 0));
  slopes(has.map((i) => times[i]!), has.map((i) => ys[i]!)).forEach((m, k) => (out[has[k]!] = m));
  return out;
}
const allSlopes = (t: Target) => (t.smooth ? t.lines.map((l) => lineSlopes(t.times, l)) : undefined);

/** Starts moving to a new target from wherever the graph is now. Periods that don't touch just swap. */
export function retarget(g: Glide, target: Target): Glide {
  const now = frame(g);
  const { times } = target;
  if (now.times.length < 2 || times.length < 2 || times[0]! > now.times.at(-1)! || times.at(-1)! < now.times[0]! || now.lines.length !== target.lines.length) return settle(target);

  const index = (ts: number[]) => new Map(ts.map((t, i) => [t, i]));
  const [from, to] = [index(now.times), index(times)];
  const next = allSlopes(target);
  /** How far apart two lines are at the end of `ts` that `time` is beyond: what's missing there carries on at that distance. */
  const apart = (ts: number[], a: Line, other: number[], b: Line, time: number) => {
    const edge = time < ts[0]! ? ts[0]! : time > ts.at(-1)! ? ts.at(-1)! : null;
    const [x, y] = edge == null ? [] : [sample(ts, a, edge), sample(other, b, edge)];
    return x == null || y == null ? 0 : x - y;
  };
  const all = [...new Set([...now.times, ...times])].sort((a, b) => a - b);
  const points = all.map((time): Point => {
    const [i, j] = [from.get(time), to.get(time)];
    return {
      time,
      v: target.lines.map((b, k): Pair => {
        const a = now.lines[k]!;
        const x = i != null ? a[i] : sample(now.times, a, time);
        const y = j != null ? b[j] : sample(times, b, time);
        return [x ?? (y == null ? null : y + apart(now.times, a, times, b, time)), y ?? (x == null ? null : x + apart(times, b, now.times, a, time))];
      }),
      m: target.lines.map((_, k): Pair => {
        const x = i != null ? now.slopes?.[k]?.[i] : undefined;
        const y = j != null ? next?.[k]?.[j] : undefined;
        return [x ?? y ?? null, y ?? x ?? null];
      }),
      label: (j != null ? target.labels?.[j] : undefined) ?? (i != null ? now.labels?.[i] : undefined),
    };
  });
  const items: Glide['items'] = {};
  for (const k of Object.keys({ ...now.items, ...target.items })) {
    const [a, b] = [now.items[k] ?? [], target.items?.[k] ?? []];
    items[k] = [
      ...b.map((x) => ({ ...x, from: a.find((y) => sameItem(x, y))?.opacity ?? 0, to: 1 })),
      ...a.filter((x) => x.opacity > 0 && !b.some((y) => sameItem(x, y))).map(({ opacity, ...x }) => ({ ...x, from: opacity, to: 0 })),
    ];
  }
  const [start, end] = windowOf(target);
  const right = target.right ?? [0, 1];
  return {
    target,
    moving: true,
    points,
    items,
    start: toward(g.start, start),
    end: toward(g.end, end),
    lo: toward(g.lo, target.domain[0]),
    hi: toward(g.hi, target.domain[1]),
    right: [toward(g.right[0], right[0]), toward(g.right[1], right[1])],
    mix: { x: 0, v: 0, t: 1 },
  };
}

/** Moves on by `dt` seconds; ends exactly on the target. */
export function tick(g: Glide, dt: number): void {
  const groups = [[g.start, g.end], [g.lo, g.hi], g.right, [still(0), g.mix]] as [Spring, Spring][];
  let near = true;
  for (const [a, b] of groups) {
    const size = b.t - a.t;
    for (const s of [a, b]) {
      advance(s, dt);
      if (Math.abs(s.x - s.t) > size * 5e-4 || Math.abs(s.v) > size * 5e-3) near = false;
    }
  }
  if (near) Object.assign(g, settle(g.target));
}

/** What leaves is gone before what comes shows up, so two sets of labels are never read at once. */
const fade = (from: number, to: number, mix: number) => from + (to - from) * Math.max(0, Math.min(1, to > from ? 2 * mix - 1 : 2 * mix));

/** What to draw now. While moving, it has the points of both periods: the graph clips them. */
export function frame(g: Glide): Frame {
  const { target } = g;
  const each = <T, U>(r: Record<string, T[]>, to: (x: T) => U) => Object.fromEntries(Object.entries(r).map(([k, l]) => [k, l.map(to)]));
  if (!g.moving) return { ...target, window: windowOf(target), slopes: allSlopes(target), items: each(target.items ?? {}, (x) => ({ ...x, opacity: 1 })) };
  const mix = ([a, b]: Pair) => (a == null || b == null ? null : a + (b - a) * g.mix.x);
  return {
    times: g.points.map((p) => p.time),
    lines: target.lines.map((_, k) => g.points.map((p) => mix(p.v[k]!))),
    labels: target.labels && g.points.map((p) => p.label ?? ''),
    slopes: target.smooth ? target.lines.map((_, k) => g.points.map((p) => mix(p.m[k]!))) : undefined,
    items: each(g.items, ({ from, to, ...x }) => ({ ...x, opacity: fade(from, to, g.mix.x) })),
    domain: [g.lo.x, g.hi.x],
    right: target.right && [g.right[0].x, g.right[1].x],
    smooth: target.smooth,
    window: [g.start.x, g.end.x],
  };
}
