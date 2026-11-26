// Observed values and equality (task 13.1).
//
// Placement: `Observed` is declared in `../types` (task 1.2) so the result types there can use it
// without an import cycle. It is re-exported here, where the design places it.

import type { CellResult, OutputCell } from '../../model/results';
import { EQUALITY_TOLERANCE } from '../types';
import type { CantTestDetail, Observed } from '../types';

export type { Observed } from '../types';

/**
 * Turns an engine cell result into the comparison form. A cannot-test result never becomes an
 * Observed value, so a caller cannot read it as a pass.
 */
export function toObserved(result: CellResult): Observed | 'cannotTest' {
  switch (result.kind) {
    case 'cannotTest':
      return 'cannotTest';
    case 'error':
      return { kind: 'error', code: result.code };
    case 'value': {
      const v = result.value;
      if (v === null) return { kind: 'empty' };
      if (typeof v === 'number') return { kind: 'number', value: v };
      if (typeof v === 'string') return { kind: 'text', value: v };
      return { kind: 'boolean', value: v };
    }
  }
}

/**
 * Numbers are equal within EQUALITY_TOLERANCE. Text and booleans compare exactly (letter case
 * counts). Errors are equal when their codes are equal. Different kinds are unequal, and zero-length
 * text is text, not empty.
 */
export function valuesEqual(a: Observed, b: Observed): boolean {
  switch (a.kind) {
    case 'number':
      return b.kind === 'number' && Math.abs(a.value - b.value) <= EQUALITY_TOLERANCE;
    case 'text':
      return b.kind === 'text' && a.value === b.value;
    case 'boolean':
      return b.kind === 'boolean' && a.value === b.value;
    case 'empty':
      return b.kind === 'empty';
    case 'error':
      return b.kind === 'error' && a.code === b.code;
  }
}

/**
 * The cells of a run that cannot be tested, in the order the outputs were asked (Total_Cell or
 * Watched_Cell first, then the Row_Cells), each with every reason of its Cannot_Test_Mark, so a
 * caller can build the Can't_Test result (Requirement 13, criterion 8; PR #48 review round 1,
 * blocking 2).
 */
export function cannotTestCells(
  outputs: readonly OutputCell[],
  results: readonly CellResult[],
): CantTestDetail['cells'] {
  const cells: CantTestDetail['cells'] = [];
  results.forEach((result, i) => {
    const output = outputs[i];
    if (result.kind === 'cannotTest' && output !== undefined) {
      cells.push({ cell: { sheet: output.sheet, address: output.address }, reasons: [...result.reasons] });
    }
  });
  return cells;
}
