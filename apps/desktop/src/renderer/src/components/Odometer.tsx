/**
 * Odometer: a number whose digits roll to a new value, the same motion as the website's
 * (docs: the landing page canvas, Odometer.dc.html). Each digit column runs on its own spring
 * (stiffness 280, damping 22); a carry ripples left, each higher column starting `stagger` ms
 * later. Digits sit on a shallow drum and blur vertically with their own speed; leading
 * columns grow in and fold away on a width spring (380, 22).
 *
 * It takes the Intl parts of the value (lib/format.ts), so every locale's separators, currency
 * position and spacing come out as the static text would. It rolls when the value changes, and
 * on mount only when `from` is given. Reduced motion: the new value appears at once.
 *
 * Frames are written straight to the DOM (transform, opacity, a blur filter), not through React.
 */
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef } from 'react';

interface Spring { x: number; v: number; t: number; k: number; c: number }
interface Col { c: number; p: number; s: Spring; w: Spring; timer: ReturnType<typeof setTimeout> | null }

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const spring = (x: number, k: number, c: number): Spring => ({ x, v: 0, t: x, k, c });
function step(s: Spring, dt: number) {
  const a = -s.k * (s.x - s.t) - s.c * s.v;
  s.v += a * dt;
  s.x += s.v * dt;
}
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const mod = (n: number, m: number) => ((n % m) + m) % m;
const settled = (s: Spring) => Math.abs(s.x - s.t) < 0.002 && Math.abs(s.v) < 0.02;

/** What the odometer needs from a formatted number. */
export interface OdoShape {
  /** Sign, currency and spacing before the digits. */
  prefix: string;
  /** Currency, percent sign and spacing after them. */
  suffix: string;
  /** All digits as one integer: 30850.42 with 2 decimals → 3085042. */
  scaled: number;
  decimals: number;
  /** The group separator, when this value is grouped. */
  group: string | null;
  point: string;
  /** What a screen reader hears: the formatted value. */
  label: string;
}

export function shapeOf(parts: Intl.NumberFormatPart[]): OdoShape {
  const isNum = (p: Intl.NumberFormatPart) => p.type === 'integer' || p.type === 'fraction' || p.type === 'decimal' || p.type === 'group';
  const first = parts.findIndex(isNum);
  const last = parts.length - 1 - [...parts].reverse().findIndex(isNum);
  const text = (ps: Intl.NumberFormatPart[]) => ps.map((p) => (p.type === 'minusSign' ? '−' : p.value)).join('');
  const int = parts.filter((p) => p.type === 'integer').map((p) => p.value).join('');
  const frac = parts.find((p) => p.type === 'fraction')?.value ?? '';
  return {
    prefix: first < 0 ? text(parts) : text(parts.slice(0, first)),
    suffix: first < 0 ? '' : text(parts.slice(last + 1)),
    scaled: Number(int + frac) || 0,
    decimals: frac.length,
    group: parts.find((p) => p.type === 'group')?.value ?? null,
    point: parts.find((p) => p.type === 'decimal')?.value ?? '.',
    label: text(parts),
  };
}

const K = 280, C = 22, WK = 380, WC = 22;
/** Widths in em until the font is measured. */
const FALLBACK = { d: 0.6, sd: 0.6, g: 0.25, p: 0.25 };

export function Odometer({ parts, small = false, from, stagger = 40, className }: {
  parts: Intl.NumberFormatPart[];
  /** Decimals and suffix at .55em, muted: the app's big numbers ("30.850" + ",42 €"). */
  small?: boolean;
  /** Roll up from this on mount (parts of the starting value). */
  from?: Intl.NumberFormatPart[];
  stagger?: number;
  className?: string;
}) {
  const shape = useMemo(() => shapeOf(parts), [parts]);
  const start = useMemo(() => (from ? shapeOf(from) : shape), [from]); // eslint-disable-line react-hooks/exhaustive-deps
  const dec = shape.decimals;
  const intDigits = (n: number) => Math.max(1, String(Math.floor(n / 10 ** dec)).length);
  // Integer columns only grow while mounted: unused leading ones fold to zero width.
  const digits = useRef(0);
  digits.current = Math.max(digits.current, intDigits(shape.scaled), intDigits(start.scaled));
  const total = dec + digits.current;

  const uid = `odo${useId().replace(/[^\w-]/g, '')}`;
  const root = useRef<HTMLSpanElement>(null);
  const probes = useRef<Record<keyof typeof FALLBACK, HTMLSpanElement | null>>({ d: null, sd: null, g: null, p: null });
  const wd = useRef<Record<keyof typeof FALLBACK, number> | null>(null);
  const cols = useRef<Col[] & { decimals?: number }>([]);
  const raf = useRef(0);
  const target = useRef(start.scaled);
  const H = useRef(40);

  // Grow the column list when the number needs more digits (or the decimals change).
  if (cols.current.length !== total || cols.current.decimals !== dec) {
    const old = cols.current;
    const next: Col[] = [];
    for (let c = 0; c < total; c++) {
      const keep = old.decimals === dec ? old[c] : undefined;
      if (keep) next.push(keep);
      else {
        const t = Math.floor(target.current / 10 ** c);
        next.push({ c, p: 10 ** c, s: spring(t, K, C), w: spring(c <= dec || t > 0 ? 1 : 0, WK, WC), timer: null });
      }
    }
    for (const col of old.slice(total)) if (col.timer) clearTimeout(col.timer);
    cols.current = Object.assign(next, { decimals: dec });
  }

  const paint = () => {
    const el = root.current;
    if (!el) return;
    const w = wd.current;
    const len = (n: number, k: keyof typeof FALLBACK) => (w ? `${(n * w[k]).toFixed(2)}px` : `${(n * FALLBACK[k]).toFixed(3)}em`);
    const motion = !reduced();
    for (const col of cols.current) {
      const node = el.querySelector<HTMLElement>(`[data-col="${col.c}"]`);
      if (!node) continue;
      const { s, c } = col;
      const isDec = c < dec;
      const wx = Math.max(0, col.w.x), wc = Math.min(wx, 1), op = clamp(wx * 1.5 - 0.2, 0, 1);
      const speed = Math.abs(s.v) * H.current; // px per second
      const blur = motion ? Math.round(Math.min(speed * 0.0032, H.current * 0.16) * 4) / 4 : 0;
      node.style.width = len(wx, isDec && small ? 'sd' : 'd');
      node.style.opacity = op.toFixed(3);
      node.style.transform = `scale(${(0.45 + 0.55 * wc).toFixed(3)},${(1 + Math.min(speed * 0.00005, 0.16)).toFixed(3)})`;
      node.style.filter = blur < 0.25 ? 'none' : `url(#${uid}-${c})`;
      node.querySelector('feGaussianBlur')?.setAttribute('stdDeviation', `0 ${blur}`);
      const base = Math.floor(s.x);
      node.querySelectorAll<HTMLElement>('.odo-dg').forEach((dg, k) => {
        const i = base - 1 + k;
        const blank = i < 0 || (c > dec && i === 0); // no leading zeros
        const a = clamp((i - s.x) / 0.9, -1.5, 1.5), cs = Math.cos(a);
        const t = blank ? '' : String(mod(i, 10));
        if (dg.textContent !== t) dg.textContent = t;
        dg.style.transform = `translate3d(-50%,${(0.9 * Math.sin(a)).toFixed(3)}em,0) scaleY(${cs.toFixed(3)})`;
        // A neighbour a whole step away is gone: at rest only the digit on show remains (the small
        // decimals sit low in the mask, where a faint neighbour above would still show).
        dg.style.opacity = (cs * cs * cs * clamp((1 - Math.abs(i - s.x)) * 4, 0, 1)).toFixed(3);
      });
      const sep = el.querySelector<HTMLElement>(`[data-sep="${c}"]`);
      if (sep && c > dec) {
        sep.style.width = len(wx, 'g');
        sep.style.opacity = op.toFixed(3);
      }
    }
  };

  const run = () => {
    if (raf.current) return;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      for (let k = 0; k < 4; k++) for (const col of cols.current) (step(col.s, dt / 4), step(col.w, dt / 4));
      const still = cols.current.every((col) => !col.timer && settled(col.s) && settled(col.w));
      if (still) {
        for (const col of cols.current) {
          col.s.x = col.s.t; col.s.v = 0;
          col.w.x = col.w.t; col.w.v = 0;
        }
        raf.current = 0;
        paint();
        return;
      }
      paint();
      raf.current = requestAnimationFrame(loop);
    };
    raf.current = requestAnimationFrame(loop);
  };

  const aim = (col: Col, t: number, instant: boolean) => {
    const s = col.s;
    if (instant) {
      s.x = s.t = t;
      s.v = 0;
    } else {
      // A big jump spins two turns at most: shift by whole turns, the digit on show stays the same.
      const d = t - s.x;
      if (Math.abs(d) > 25 && (col.c === 0 || s.x >= 1)) s.x += Math.trunc((d - Math.sign(d) * 15) / 10) * 10;
      s.t = t;
    }
    col.w.t = col.c <= dec || t > 0 ? 1 : 0;
    if (instant) (col.w.x = col.w.t), (col.w.v = 0);
  };

  const go = (value: number, instant: boolean) => {
    target.current = value;
    for (const col of cols.current) {
      const set = () => {
        col.timer = null;
        aim(col, Math.floor(target.current / col.p), instant);
      };
      if (instant) {
        if (col.timer) clearTimeout(col.timer);
        set();
      } else if (col.c === 0 || !stagger) set();
      else if (!col.timer) col.timer = setTimeout(() => (set(), run()), col.c * stagger); // the carry ripples left
    }
    if (instant) paint();
    else run();
  };

  const measure = () => {
    const el = root.current;
    if (!el) return;
    H.current = parseFloat(getComputedStyle(el).fontSize) || H.current;
    const p = probes.current;
    if (p.d && p.sd && p.g && p.p) {
      wd.current = { d: p.d.getBoundingClientRect().width, sd: p.sd.getBoundingClientRect().width, g: p.g.getBoundingClientRect().width, p: p.p.getBoundingClientRect().width };
    }
    paint();
  };

  // Every render: separators may have changed, and columns may be new.
  useLayoutEffect(measure);

  useEffect(() => {
    let dead = false;
    void document.fonts?.ready.then(() => !dead && measure());
    const t = from ? setTimeout(() => go(shape.scaled, reduced()), 250) : undefined;
    return () => {
      dead = true;
      clearTimeout(t);
      cancelAnimationFrame(raf.current);
      raf.current = 0;
      for (const col of cols.current) if (col.timer) clearTimeout(col.timer), (col.timer = null);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    go(shape.scaled, reduced());
  }, [shape.scaled]); // eslint-disable-line react-hooks/exhaustive-deps

  const order = Array.from({ length: total }, (_, i) => total - 1 - i);
  const sm = (cls: string) => (small ? `${cls} odo-small` : cls);
  return (
    <span ref={root} className={className} style={{ display: 'inline-flex', alignItems: 'center', whiteSpace: 'nowrap', position: 'relative' }}>
      <span className="sr-only">{shape.label}</span>
      <span className="odo" aria-hidden="true">
        <span ref={(e) => void (probes.current.d = e)} className="odo-probe">0</span>
        <span ref={(e) => void (probes.current.sd = e)} className={sm('odo-probe')}>0</span>
        <span ref={(e) => void (probes.current.g = e)} className="odo-probe">{shape.group ?? ','}</span>
        <span ref={(e) => void (probes.current.p = e)} className={sm('odo-probe')}>{shape.point}</span>
        {shape.prefix && <span className="odo-fix">{shape.prefix}</span>}
        {order.map((c) => {
          const isDec = c < dec;
          const isPoint = c === dec && dec > 0;
          const isGroup = shape.group != null && c > dec && (c - dec) % 3 === 0;
          return (
            <Fragment key={c}>
              <span data-col={c} className={isDec && small ? 'odo-col odo-small' : 'odo-col'}>
                <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
                  <filter id={`${uid}-${c}`} x="-20%" y="-60%" width="140%" height="220%"><feGaussianBlur stdDeviation="0 0" /></filter>
                </svg>
                {[0, 1, 2, 3].map((k) => <span key={k} className="odo-dg" />)}
              </span>
              {isPoint && <span data-sep={c} className={sm('odo-sep')}>{shape.point}</span>}
              {isGroup && <span data-sep={c} className="odo-sep">{shape.group}</span>}
            </Fragment>
          );
        })}
        {shape.suffix && <span className={sm('odo-fix')}>{shape.suffix}</span>}
      </span>
    </span>
  );
}
