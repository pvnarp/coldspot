import { describe, expect, it } from 'vitest';
import { ghostForPress } from './ghostPress';

// Task 23.7. Cells are 20 by 18 with a 3px gap: A1 at x 0..20, B1 at x 23..43, A2 at y 21..39.
// Limit: pure geometry. e2e/ghost-overlap.spec.ts taps the real map in Chromium.

const A1 = { left: 0, top: 0, right: 20, bottom: 18 };
const B1 = { left: 23, top: 0, right: 43, bottom: 18 };
const A2 = { left: 0, top: 21, right: 20, bottom: 39 };

describe('ghostForPress', () => {
  it('gives a press on a ghost cell to that ghost, even inside a neighbour target', () => {
    // x 15 is inside A1 and inside B1's target (which starts at x 11).
    expect(ghostForPress({ x: 15, y: 9 }, [A1, B1])).toBe(0);
    expect(ghostForPress({ x: 26, y: 9 }, [A1, B1])).toBe(1);
    // y 16 is inside A1 and inside A2's target (which starts at y 8).
    expect(ghostForPress({ x: 10, y: 16 }, [A1, A2])).toBe(0);
    expect(ghostForPress({ x: 10, y: 23 }, [A1, A2])).toBe(1);
  });

  it('gives a press in the gap to the nearer ghost', () => {
    expect(ghostForPress({ x: 20.5, y: 9 }, [A1, B1])).toBe(0);
    expect(ghostForPress({ x: 22.5, y: 9 }, [A1, B1])).toBe(1);
    expect(ghostForPress({ x: 10, y: 19 }, [A1, A2])).toBe(0);
    expect(ghostForPress({ x: 10, y: 20 }, [A1, A2])).toBe(1);
  });

  it('gives a tie to the earlier ghost', () => {
    expect(ghostForPress({ x: 21.5, y: 9 }, [A1, B1])).toBe(0);
    expect(ghostForPress({ x: 21.5, y: 9 }, [B1, A1])).toBe(0);
  });

  it('reaches 12px beside and 13px above and below a lone ghost, and no further', () => {
    expect(ghostForPress({ x: 32, y: 9 }, [A1])).toBe(0);
    expect(ghostForPress({ x: 32.5, y: 9 }, [A1])).toBeNull();
    expect(ghostForPress({ x: 10, y: 31 }, [A1])).toBe(0);
    expect(ghostForPress({ x: 10, y: 31.5 }, [A1])).toBeNull();
  });

  it('ignores a box that is not laid out and returns null with no ghosts', () => {
    const flat = { left: 0, top: 0, right: 0, bottom: 0 };
    expect(ghostForPress({ x: 0, y: 0 }, [flat])).toBeNull();
    expect(ghostForPress({ x: 5, y: 5 }, [])).toBeNull();
  });
});
