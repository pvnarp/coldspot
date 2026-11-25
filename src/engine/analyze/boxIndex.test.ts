import { describe, expect, it } from 'vitest';
import type { CoverBox } from '../../import/arrayCover';
import { indexBoxes } from './boxIndex';

// A small deterministic generator, so a failure repeats.
function lcg(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

describe('box index (PR #29 review round 3, should fix: copied multi-cell legacy arrays)', () => {
  it('finds exactly the boxes that overlap the queried rectangle, as a scan of every box does', () => {
    const next = lcg(7);
    const int = (max: number): number => 1 + Math.floor(next() * max);
    for (let round = 0; round < 40; round += 1) {
      const boxes: CoverBox[] = Array.from({ length: 1 + int(40) }, () => {
        const row1 = int(60);
        const column1 = int(12);
        return { row1, column1, row2: row1 + int(15) - 1, column2: column1 + int(4) - 1 };
      });
      const query = indexBoxes(boxes);
      for (let probe = 0; probe < 30; probe += 1) {
        const row1 = int(70);
        const column1 = int(14);
        const row2 = row1 + int(6) - 1;
        const column2 = column1 + int(3) - 1;
        const found: CoverBox[] = [];
        query(column1, row1, column2, row2, (box) => {
          found.push(box);
        });
        const expected = boxes.filter(
          (b) => b.row1 <= row2 && b.row2 >= row1 && b.column1 <= column2 && b.column2 >= column1,
        );
        const key = (b: CoverBox): string => `${b.row1}:${b.column1}:${b.row2}:${b.column2}`;
        expect(found.map(key).sort()).toEqual(expected.map(key).sort());
      }
    }
  });

  it('stops when the visitor returns true, and answers false for no boxes', () => {
    const query = indexBoxes([
      { row1: 1, column1: 1, row2: 2, column2: 2 },
      { row1: 1, column1: 1, row2: 3, column2: 3 },
    ]);
    let visits = 0;
    expect(query(1, 1, 1, 1, () => ++visits > 0)).toBe(true);
    expect(visits).toBe(1);
    expect(indexBoxes([])(1, 1, 5, 5, () => true)).toBe(false);
  });

  it('handles an end row of Infinity without looping', () => {
    const query = indexBoxes([{ row1: 1, column1: 1, row2: Infinity, column2: 1 }]);
    expect(query(1, 1000, 1, 1000, () => true)).toBe(true);
  });
});
