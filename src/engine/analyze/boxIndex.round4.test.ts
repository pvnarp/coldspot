import { describe, expect, it } from 'vitest';
import type { CoverBox } from '../../import/arrayCover';
import { indexBoxes } from './boxIndex';

describe('PR #29 review round 4, should fix: the box index prunes by column as well as by row', () => {
  it('visits few boxes for 1500 two-row arrays copied across columns and read to the right', () => {
    const count = 1500;
    // Boxes sit in columns 1, 3, 5 and so on, all on rows 1 to 2. A read in an even column on row 1
    // intersects none of them, but every box overlaps its rows.
    const boxes: CoverBox[] = [];
    for (let i = 0; i < count; i += 1) boxes.push({ column1: 2 * i + 1, row1: 1, column2: 2 * i + 1, row2: 2 });
    const probes = { count: 0 };
    const query = indexBoxes(boxes, () => {
      probes.count += 1;
    });
    let hits = 0;
    for (let i = 1; i <= count; i += 1) {
      query(2 * i, 1, 2 * i, 1, () => {
        hits += 1;
      });
    }
    expect(hits).toBe(0);
    // A full scan makes count * count (2.25 million) probes.
    expect(probes.count).toBeLessThanOrEqual(100 * count);
  });

  it('still finds every box that overlaps the read', () => {
    const boxes: CoverBox[] = [];
    for (let i = 0; i < 50; i += 1) boxes.push({ column1: 2 * i + 1, row1: 1, column2: 2 * i + 2, row2: 2 });
    const query = indexBoxes(boxes);
    const found: number[] = [];
    query(10, 2, 21, 5, (box) => {
      found.push(box.column1);
    });
    expect(found.sort((a, b) => a - b)).toEqual([9, 11, 13, 15, 17, 19, 21]);
  });
});
