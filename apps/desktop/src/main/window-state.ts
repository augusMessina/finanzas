export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState extends Rect {
  maximized: boolean;
}

export const DEFAULT_SIZE = { width: 1360, height: 860 };
export const MIN_SIZE = { width: 1024, height: 700 };

/**
 * Where to open the window: the saved bounds if they're still mostly on a connected display
 * (monitors get unplugged), otherwise the default size centred by the OS, never larger than the
 * primary work area.
 */
export function initialBounds(saved: WindowState | undefined, workAreas: Rect[]): { x?: number; y?: number; width: number; height: number; maximized: boolean } {
  const primary = workAreas[0];
  const fit = (w: number, h: number) => ({
    width: Math.max(MIN_SIZE.width, primary ? Math.min(w, primary.width) : w),
    height: Math.max(MIN_SIZE.height, primary ? Math.min(h, primary.height) : h),
  });
  if (saved && workAreas.some((a) => overlap(saved, a) >= 0.5 * Math.min(saved.width * saved.height, a.width * a.height))) {
    return { x: saved.x, y: saved.y, ...fit(saved.width, saved.height), maximized: saved.maximized };
  }
  return { ...fit(DEFAULT_SIZE.width, DEFAULT_SIZE.height), maximized: saved?.maximized ?? false };
}

function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}
