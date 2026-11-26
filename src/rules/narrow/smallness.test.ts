/**
 * Unit tests for the Smallness_Order and the Best holder (Requirement 11, criteria 2 to 5).
 */
import { describe, expect, it } from 'vitest';
import {
  Best,
  compareOffsetSmallness,
  compareSmallness,
  type OffsetSize,
  type ScenarioSize,
} from './smallness';

const size = (over: Partial<ScenarioSize> = {}): ScenarioSize => ({
  changedCount: 2,
  totalDistance: 10,
  changedIndexes: [0, 1],
  tryOrder: 5,
  ...over,
});

describe('compareSmallness', () => {
  it('orders by changed count first', () => {
    const a = size({ changedCount: 1, totalDistance: 999, changedIndexes: [3], tryOrder: 9 });
    expect(compareSmallness(a, size())).toBe(-1);
    expect(compareSmallness(size(), a)).toBe(1);
  });

  it('then by total distance', () => {
    expect(compareSmallness(size({ totalDistance: 4 }), size())).toBe(-1);
    expect(compareSmallness(size(), size({ totalDistance: 4 }))).toBe(1);
  });

  it('then by the earlier changed cell at the first differing position', () => {
    const early = size({ changedIndexes: [0, 3] });
    const late = size({ changedIndexes: [1, 2] });
    expect(compareSmallness(early, late)).toBe(-1);
    expect(compareSmallness(late, early)).toBe(1);
    expect(compareSmallness(size({ changedIndexes: [0, 2] }), size({ changedIndexes: [0, 3] }))).toBe(-1);
  });

  it('then by the scenario tried first', () => {
    expect(compareSmallness(size({ tryOrder: 1 }), size())).toBe(-1);
    expect(compareSmallness(size(), size({ tryOrder: 1 }))).toBe(1);
  });

  it('returns 0 only for the same scenario', () => {
    expect(compareSmallness(size(), size())).toBe(0);
  });

  it('uses distance 0 and 1 for text and boolean cells like any other distance', () => {
    const textDiffers = size({ changedCount: 1, totalDistance: 1, changedIndexes: [0] });
    const textSame = size({ changedCount: 1, totalDistance: 0, changedIndexes: [0] });
    expect(compareSmallness(textSame, textDiffers)).toBe(-1);
  });
});

describe('compareOffsetSmallness', () => {
  const off = (over: Partial<OffsetSize> = {}): OffsetSize => ({ r: 5, xDistance: 100, tryOrder: 3, ...over });

  it('orders by R first', () => {
    expect(compareOffsetSmallness(off({ r: 1, xDistance: 9999 }), off())).toBe(-1);
    expect(compareOffsetSmallness(off(), off({ r: 1 }))).toBe(1);
  });

  it('then by the distance of X from the load value', () => {
    expect(compareOffsetSmallness(off({ xDistance: 0 }), off())).toBe(-1);
    expect(compareOffsetSmallness(off(), off({ xDistance: 0 }))).toBe(1);
  });

  it('then by the pair tried first, and 0 for the same pair', () => {
    expect(compareOffsetSmallness(off({ tryOrder: 1 }), off())).toBe(-1);
    expect(compareOffsetSmallness(off(), off())).toBe(0);
  });
});

describe('Best', () => {
  it('holds nothing before an offer', () => {
    expect(new Best<string, ScenarioSize>(compareSmallness).get()).toBeUndefined();
  });

  it('keeps the smaller of two offers in either order', () => {
    const small = size({ changedCount: 1, changedIndexes: [0] });
    const first = new Best<string, ScenarioSize>(compareSmallness);
    expect(first.offer('big', size())).toBe(true);
    expect(first.offer('small', small)).toBe(true);
    expect(first.get()?.item).toBe('small');

    const second = new Best<string, ScenarioSize>(compareSmallness);
    second.offer('small', small);
    expect(second.offer('big', size())).toBe(false);
    expect(second.get()?.item).toBe('small');
  });

  it('keeps the earlier tried on a full tie of the other fields', () => {
    const best = new Best<string, ScenarioSize>(compareSmallness);
    best.offer('earlier', size({ tryOrder: 1 }));
    best.offer('later', size({ tryOrder: 2 }));
    expect(best.get()?.item).toBe('earlier');

    const reversed = new Best<string, ScenarioSize>(compareSmallness);
    reversed.offer('later', size({ tryOrder: 2 }));
    reversed.offer('earlier', size({ tryOrder: 1 }));
    expect(reversed.get()?.item).toBe('earlier');
  });

  it('works with the offsetting order', () => {
    const best = new Best<string, OffsetSize>(compareOffsetSmallness);
    best.offer('r5', { r: 5, xDistance: 0, tryOrder: 1 });
    best.offer('r2', { r: 2, xDistance: 50, tryOrder: 2 });
    expect(best.get()?.item).toBe('r2');
  });
});
