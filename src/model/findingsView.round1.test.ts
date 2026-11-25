import { describe, expect, it } from 'vitest';
import { cannotTestFinding, errorValueFinding, lookupWarningFinding, type CellRef } from './findings';
import { buildFindingsView, NO_FINDINGS_MESSAGE } from './findingsView';
import { describePartialLoad } from './summary';

// PR #35 review round 1 (Codex, head 6987f7a): tests for the findings the code fixes, each shown
// to fail before its fix.

const A1: CellRef = { sheet: 'Data', address: 'A1' };

// Two failed sheets in a file other than the usual fixture, so an entry rebuilt from the first
// failed sheet alone is seen (should fix 4).
const partial = describePartialLoad('new.xlsx', [
  { name: 'Sales', reason: 'too_large' },
  { name: 'Rates', reason: 'out_of_range' },
]);

describe('blocking: the partial-load entry comes first in the display order', () => {
  it('the view lists its entries in order, the partial-load entry first, beside kept Findings', () => {
    const finding = errorValueFinding(A1, '1/0', '#DIV/0!');
    const view = buildFindingsView([finding], partial);
    expect(view).toStrictEqual({
      entries: [
        { kind: 'partialLoad', message: partial },
        { kind: 'errorValue', rows: [{ sheet: 'Data', address: 'A1', formula: '1/0', message: finding.message }] },
      ],
      emptyMessage: null,
    });
  });

  it('with no Findings the partial-load entry is the only entry, and the empty text is set', () => {
    expect(buildFindingsView([], partial)).toStrictEqual({
      entries: [{ kind: 'partialLoad', message: partial }],
      emptyMessage: NO_FINDINGS_MESSAGE,
    });
  });

  it('with no partial load the entries are the groups alone', () => {
    const cannot = cannotTestFinding(A1, 'LOOKUP(1,C1:C3)', { type: 'unsupportedFunction', functions: ['LOOKUP'] });
    const warn = lookupWarningFinding(A1, 'LOOKUP(1,C1:C3)', ['LOOKUP']);
    const view = buildFindingsView([warn, cannot], null);
    expect(view.entries.map((entry) => entry.kind)).toStrictEqual(['cannotTest', 'lookupWarning']);
  });
});

describe('should fix 1: workbook text that holds pass wording is kept as written', () => {
  it('an error value on a sheet named Pass Rates keeps the sheet name', () => {
    const finding = errorValueFinding({ sheet: 'Pass Rates', address: 'B4' }, 'A4/0', '#DIV/0!');
    expect(buildFindingsView([finding], null).entries).toStrictEqual([
      { kind: 'errorValue', rows: [{ sheet: 'Pass Rates', address: 'B4', formula: 'A4/0', message: finding.message }] },
    ]);
  });
});
