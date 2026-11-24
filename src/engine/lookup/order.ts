// Sort order of lookup ranges (requirements 11.14 to 11.16). Pure, no DOM or React.

export type SortValue =
  | { t: 'empty' }
  | { t: 'number'; v: number }
  | { t: 'text'; v: string }
  | { t: 'boolean'; v: boolean }
  | { t: 'error' };

// Rank for ordering: number, then text, then boolean (11.14). The design gives no rank for
// 'empty' and 'error' because the sort checks skip the first and reject the second. Read here:
// 'empty' ranks before every value and 'error' after every value, so compareValues is a total
// order for callers that sort whole rows (the rules-check Sort_Block).
const RANK: Record<SortValue['t'], number> = { empty: 0, number: 1, text: 2, boolean: 3, error: 4 };

function sign(x: number): -1 | 0 | 1 {
  return x < 0 ? -1 : x > 0 ? 1 : 0;
}

export function compareValues(a: SortValue, b: SortValue): -1 | 0 | 1 {
  if (a.t !== b.t) return sign(RANK[a.t] - RANK[b.t]);
  switch (a.t) {
    case 'number':
      return b.t === 'number' ? sign(a.v - b.v) : 0;
    case 'text': {
      if (b.t !== 'text') return 0;
      // Case-folded with toLowerCase(), compared by UTF-16 code units.
      const x = a.v.toLowerCase();
      const y = b.v.toLowerCase();
      return x < y ? -1 : x > y ? 1 : 0;
    }
    case 'boolean':
      return b.t === 'boolean' ? sign(Number(a.v) - Number(b.v)) : 0;
    default:
      return 0;
  }
}

function isSorted(values: readonly SortValue[], direction: 1 | -1): boolean {
  let previous: SortValue | undefined;
  for (const value of values) {
    if (value.t === 'error') return false;
  }
  for (const value of values) {
    if (value.t === 'empty') continue;
    if (previous !== undefined && compareValues(previous, value) === direction) return false;
    previous = value;
  }
  return true;
}

// Ascending: skipping empty cells, no value is less than the one before it (11.14).
export function isSortedAscending(values: readonly SortValue[]): boolean {
  return isSorted(values, 1);
}

// Descending: skipping empty cells, no value is greater than the one before it (11.15).
export function isSortedDescending(values: readonly SortValue[]): boolean {
  return isSorted(values, -1);
}
