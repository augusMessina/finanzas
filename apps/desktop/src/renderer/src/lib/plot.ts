/** Geometry for components/Plot.tsx. x and the returned y are fractions of the plot; y = 0 is the top. */

/** Positions of dates along the plot, to scale. */
export function dateXs(dates: string[]): number[] {
  const t = dates.map((d) => Date.parse(d));
  const span = t.at(-1)! - t[0]! || 1;
  return t.map((x) => (x - t[0]!) / span);
}

/** The lowest and highest value, with some air. */
export function domain(values: number[], pad = 0.08): [number, number] {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const air = (hi - lo) * pad || Math.abs(hi) * 0.02 || 1;
  return [lo - air, hi + air];
}

/** About four round values inside the domain. */
export function niceTicks([lo, hi]: [number, number]): { values: number[]; step: number } {
  const raw = (hi - lo) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw * 0.999)!;
  const values: number[] = [];
  for (let i = Math.ceil(lo / step); i * step <= hi; i++) values.push(i * step);
  return { values, step };
}

/** An axis of four equal, round steps that holds both values. */
export function axis(lo: number, hi: number): { domain: [number, number]; ticks: number[] } {
  const raw = (hi - lo) / 4 || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const down = (s: number) => Math.floor(lo / s + 1e-9);
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30, 40].map((m) => m * mag).find((s) => Math.ceil(hi / s - 1e-9) - down(s) <= 4)!;
  const ticks = [0, 1, 2, 3, 4].map((i) => (down(step) + i) * step);
  return { domain: [ticks[0]!, ticks[4]!], ticks };
}

/** Months as consecutive numbers: where they are in time when every month takes the same room. */
export const monthTime = (month: string): number => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));

/** Slopes of a curve through the points that never overshoots them (Fritsch–Carlson). */
export function slopes(xs: number[], ys: number[]): number[] {
  const n = xs.length;
  const d = Array.from({ length: n - 1 }, (_, i) => (ys[i + 1]! - ys[i]!) / (xs[i + 1]! - xs[i]!));
  return xs.map((_, i) => {
    if (i === 0) return d[0] ?? 0;
    if (i === n - 1) return d[n - 2]!;
    const [a, b] = [d[i - 1]!, d[i]!];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
}

export interface Curve {
  /** SVG path in a 1000 × 100 box. */
  path: string;
  /** y at any x: what the dot under the pointer follows. */
  at(x: number): number;
}

/** A line through the points: straight between them, or smooth (for a few monthly values), optionally with known slopes. */
export function curve(xs: number[], ys: number[], smooth: boolean | number[] = false): Curve {
  const px = (x: number) => (x * 1000).toFixed(2);
  const py = (y: number) => (y * 100).toFixed(3);
  const m = Array.isArray(smooth) ? smooth : smooth ? slopes(xs, ys) : null;
  let path = `M${px(xs[0]!)},${py(ys[0]!)}`;
  for (let i = 1; i < xs.length; i++) {
    if (m) {
      const h = (xs[i]! - xs[i - 1]!) / 3;
      path += `C${px(xs[i - 1]! + h)},${py(ys[i - 1]! + m[i - 1]! * h)} ${px(xs[i]! - h)},${py(ys[i]! - m[i]! * h)} ${px(xs[i]!)},${py(ys[i]!)}`;
    } else path += `L${px(xs[i]!)},${py(ys[i]!)}`;
  }
  return {
    path,
    at(x) {
      let i = 1;
      while (i < xs.length - 1 && xs[i]! < x) i++;
      if (xs.length < 2) return ys[0]!;
      const h = xs[i]! - xs[i - 1]!;
      const t = Math.max(0, Math.min(1, (x - xs[i - 1]!) / h));
      if (!m) return ys[i - 1]! + (ys[i]! - ys[i - 1]!) * t;
      const u = 1 - t;
      return u * u * (1 + 2 * t) * ys[i - 1]! + u * u * t * h * m[i - 1]! + t * t * (3 - 2 * t) * ys[i]! - t * t * u * h * m[i]!;
    },
  };
}

/** Index of the point closest to x. */
export function nearest(xs: number[], x: number): number {
  let i = 0;
  while (i < xs.length - 1 && Math.abs(xs[i + 1]! - x) <= Math.abs(xs[i]! - x)) i++;
  return i;
}
