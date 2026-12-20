import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { i18n } from '../../../shared/i18n/i18n.ts';

/** The app's main scrolling area (see App.tsx). Lists scroll with the page, not in a box of their own. */
export const SCROLL_ID = 'app-scroll';

/**
 * Renders only the rows near the viewport, so long lists (thousands of movements) stay fast,
 * and asks for more rows when the user scrolls close to the end of what's loaded.
 */
export function VirtualList<T>({
  items,
  total,
  getKey,
  render,
  onNeedMore,
  loadingMore,
  estimate = 56,
}: {
  items: T[];
  /** Total matching rows, loaded or not. */
  total: number;
  getKey: (item: T) => string | number;
  render: (item: T) => ReactNode;
  onNeedMore: () => void;
  loadingMore: boolean;
  estimate?: number;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);
  const [margin, setMargin] = useState(0);

  // Where the list starts inside the scrolling area; it moves when content above it changes size.
  useLayoutEffect(() => {
    const sc = document.getElementById(SCROLL_ID);
    const el = listRef.current;
    setScrollEl(sc);
    if (!sc || !el) return;
    const update = () => setMargin(el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(sc);
    if (sc.firstElementChild) ro.observe(sc.firstElementChild);
    return () => ro.disconnect();
  }, []);

  const v = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollEl,
    estimateSize: () => estimate,
    overscan: 12,
    scrollMargin: margin,
    getItemKey: (i) => getKey(items[i]!),
  });
  const visible = v.getVirtualItems();
  const lastIndex = visible.at(-1)?.index ?? -1;

  useEffect(() => {
    if (items.length < total && !loadingMore && lastIndex >= items.length - 40) onNeedMore();
  }, [lastIndex, items.length, total, loadingMore, onNeedMore]);

  return (
    <>
      <div ref={listRef} style={{ height: v.getTotalSize(), position: 'relative' }}>
        {visible.map((row) => (
          <div
            key={row.key}
            data-index={row.index}
            ref={v.measureElement}
            style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${row.start - margin}px)` }}
          >
            {render(items[row.index]!)}
          </div>
        ))}
      </div>
      {items.length < total && (
        <div className="flex items-center justify-center gap-2 p-3 text-[13px] font-semibold text-muted" role="status">
          <span className="spin" aria-hidden="true" /> {i18n.t('transactions.loadingMore')}
        </div>
      )}
    </>
  );
}
