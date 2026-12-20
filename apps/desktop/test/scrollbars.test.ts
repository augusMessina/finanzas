import { describe, expect, it } from 'vitest';
import { overScrollbar, type ScrollBox } from '../src/renderer/src/lib/scrollbars.ts';

const box: ScrollBox = { left: 100, top: 50, right: 300, bottom: 250, vertical: 14, horizontal: 0 };

describe('overScrollbar', () => {
  it('is true only over the bar', () => {
    expect(overScrollbar(box, 285, 100)).toBe(false);
    expect(overScrollbar(box, 286, 100)).toBe(true);
    expect(overScrollbar(box, 299, 249)).toBe(true);
  });
  it('is false outside the box', () => {
    expect(overScrollbar(box, 300, 100)).toBe(false);
    expect(overScrollbar(box, 290, 49)).toBe(false);
  });
  it('is false when nothing scrolls, even over the reserved space', () => {
    expect(overScrollbar({ ...box, vertical: 0 }, 290, 100)).toBe(false);
  });
  it('covers horizontal bars', () => {
    expect(overScrollbar({ ...box, vertical: 0, horizontal: 10 }, 150, 245)).toBe(true);
  });
});
