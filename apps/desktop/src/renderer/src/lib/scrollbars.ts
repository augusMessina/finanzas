/*
 * Chromium ignores transitions on ::-webkit-scrollbar-thumb. So the scrolling element carries the
 * state in `data-sb`, eases the colour itself, and its thumb inherits it (see index.css).
 */
type SbState = 'hover' | 'drag' | 'released';

export interface ScrollBox {
  /** Padding-box edges, in client coordinates. */
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** Space taken by the vertical and horizontal scrollbars; 0 when that axis doesn't scroll. */
  vertical: number;
  horizontal: number;
}

export function overScrollbar(box: ScrollBox, x: number, y: number): boolean {
  if (x < box.left || x >= box.right || y < box.top || y >= box.bottom) return false;
  return x >= box.right - box.vertical || y >= box.bottom - box.horizontal;
}

function boxOf(el: HTMLElement): ScrollBox {
  const scrollsY = el.scrollHeight > el.clientHeight;
  const scrollsX = el.scrollWidth > el.clientWidth;
  if (el === document.documentElement) {
    const { innerWidth: right, innerHeight: bottom } = window;
    return { left: 0, top: 0, right, bottom, vertical: scrollsY ? right - el.clientWidth : 0, horizontal: scrollsX ? bottom - el.clientHeight : 0 };
  }
  const r = el.getBoundingClientRect();
  const css = getComputedStyle(el);
  const left = r.left + el.clientLeft;
  const top = r.top + el.clientTop;
  const right = r.right - parseFloat(css.borderRightWidth);
  const bottom = r.bottom - parseFloat(css.borderBottomWidth);
  return { left, top, right, bottom, vertical: scrollsY ? right - left - el.clientWidth : 0, horizontal: scrollsX ? bottom - top - el.clientHeight : 0 };
}

/** One set of listeners for every scrolling area, including the ones that mount later. */
export function initScrollbars(): void {
  let current: HTMLElement | null = null;
  let dragging = false;

  const set = (el: HTMLElement | null, state?: SbState) => {
    if (current && current !== el) delete current.dataset.sb;
    current = el;
    if (el && state && el.dataset.sb !== state) el.dataset.sb = state;
  };
  // A pointer over a scrollbar always targets the element that scrolls.
  const barUnder = (e: PointerEvent): HTMLElement | null => {
    const el = e.target;
    if (e.pointerType === 'touch' || !(el instanceof HTMLElement)) return null;
    if (el.offsetWidth === el.clientWidth && el.offsetHeight === el.clientHeight && el !== document.documentElement) return null;
    return overScrollbar(boxOf(el), e.clientX, e.clientY) ? el : null;
  };
  const release = (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    const el = barUnder(e);
    set(el === current ? el : null, 'released');
  };

  document.addEventListener('pointermove', (e) => {
    if (e.buttons) return;
    // The release can get lost (outside the window): a move with no button down also ends the drag.
    if (dragging) return release(e);
    const el = barUnder(e);
    if (el !== current) set(el, 'hover');
  }, { passive: true });
  document.addEventListener('pointerdown', (e) => {
    const el = e.button === 0 ? barUnder(e) : null;
    if (!el) return;
    dragging = true;
    set(el, 'drag');
  }, { passive: true });
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
  // Left the window.
  document.addEventListener('pointerout', (e) => {
    if (!e.relatedTarget && !dragging) set(null);
  });
  window.addEventListener('blur', () => {
    dragging = false;
    set(null);
  });
}
