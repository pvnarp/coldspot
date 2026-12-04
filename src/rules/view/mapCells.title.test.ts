import { describe, expect, it } from 'vitest';
import { cellTitle } from './mapCells';

// Task 23.10: the kind of a map cell as text, so typed and formula cells are not told apart by colour
// alone. Limit: the words of the title only; WorkbookMap.fix1.test.tsx checks them on the rendered map.

describe('cellTitle', () => {
  it('names the kind with the address, in a fixed order', () => {
    expect(cellTitle(['t'], 'B19')).toBe('B19, typed input');
    expect(cellTitle(['f'], 'B19')).toBe('B19, formula');
    expect(cellTitle(['ct'], 'B19')).toBe("B19, formula that can't be tested");
    expect(cellTitle(['t', 'mv'], 'C3')).toBe('C3, typed input, a rule moves it');
    expect(cellTitle(['f', 'w', 'ok'], 'A1')).toBe('A1, formula, a rule watches it, held');
  });

  it('gives a typed cell and a formula cell different text', () => {
    expect(cellTitle(['t'], 'A1')).not.toBe(cellTitle(['f'], 'A1'));
  });

  it('leaves out the address in blocks mode and returns null for an empty cell', () => {
    expect(cellTitle(['f'], null)).toBe('formula');
    expect(cellTitle([], 'A1')).toBeNull();
    expect(cellTitle(['on'], 'A1')).toBeNull();
  });
});
