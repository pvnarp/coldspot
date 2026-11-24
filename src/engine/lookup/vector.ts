// Lookup vector selection (requirement 11.17). Pure, no DOM or React.
import type { LookupArg } from './classify';
import type { SortValue } from './order';

function firstColumn(matrix: ReadonlyArray<ReadonlyArray<SortValue>>): SortValue[] {
  const column: SortValue[] = [];
  for (const row of matrix) {
    const cell = row[0];
    if (cell !== undefined) column.push(cell);
  }
  return column;
}

function firstRow(matrix: ReadonlyArray<ReadonlyArray<SortValue>>): SortValue[] {
  return [...(matrix[0] ?? [])];
}

function width(matrix: ReadonlyArray<ReadonlyArray<SortValue>>): number {
  return matrix[0]?.length ?? 0;
}

// Returns the values that the sort check reads, in order. `matrix` holds the values of the range
// argument that carries the searched data: the table for VLOOKUP and HLOOKUP, the lookup_vector
// for the 3-argument LOOKUP, the array for the 2-argument LOOKUP, the lookup_array for MATCH and
// XLOOKUP.
// `args` is used only to tell the two forms of LOOKUP apart: the third slot present and not
// 'omitted' is the vector form.
// Reading where the design is silent: a name that is not a lookup function gives an empty list,
// and a lookup_vector that is not one row or one column is read as its first row when it has a
// single row, otherwise as its first column.
export function selectLookupVector(
  name: string,
  args: ReadonlyArray<LookupArg>,
  matrix: ReadonlyArray<ReadonlyArray<SortValue>>,
): SortValue[] {
  switch (name.toUpperCase()) {
    case 'VLOOKUP':
      return firstColumn(matrix);
    case 'MATCH':
    case 'XLOOKUP':
      // A one-row array is read whole as a row. A one-column array, and an array with more than
      // one row and more than one column, are read as the first column (a one-by-one array is
      // its one cell either way).
      return matrix.length === 1 ? firstRow(matrix) : firstColumn(matrix);
    case 'HLOOKUP':
      return firstRow(matrix);
    case 'LOOKUP': {
      // The vector form needs a third argument that is present and not 'omitted'. A written
      // empty third argument is a present slot of type empty, so it is the vector form too.
      const third = args[2];
      const vectorForm = third !== undefined && third !== 'omitted';
      if (vectorForm) return matrix.length === 1 ? firstRow(matrix) : firstColumn(matrix);
      return width(matrix) > matrix.length ? firstRow(matrix) : firstColumn(matrix);
    }
    default:
      return [];
  }
}
