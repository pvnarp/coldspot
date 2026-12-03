// Task 17.1 follow-up (conductor screenshots): the Workbook_Map summary says "1 cell used by rules"
// for one cell, and keeps "cells" for 0 and for 2 or more (Requirement 10, criterion 12).
import { describe, expect, it } from 'vitest';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import type { RuleEntry } from '../state/rulesState';
import { mapView } from './mapTiles';
import { testableCount } from './testableCount';

const num = (address: string): CellModel => ({ address, kind: 'constant', value: { type: 'number', value: 5 } });
const fx = (address: string): CellModel => ({ address, kind: 'formula', formula: 'A1+1' });
const modelOf = (cells: CellModel[]): WorkbookModel => ({
  fileName: 'x.xlsx',
  date1904: false,
  sheets: [{ name: 'S', visibility: 'visible', cells }],
  names: [],
  externalLinks: [],
});
const rule: RuleEntry = {
  rule: {
    id: 1,
    revision: 0,
    spec: {
      kind: 'direction',
      input: { cell: { sheet: 'S', address: 'B2' }, probe: { min: 0, max: 10, resolution: 1 } },
      watched: { sheet: 'S', address: 'C2' },
    },
  },
  result: { ruleId: 1, revision: 0, status: 'holds', scenariosTried: 1 },
};
function summaryOf(model: WorkbookModel, entries: RuleEntry[]): string | undefined {
  return mapView(model, [], entries, testableCount(model, [])).sheets[0]?.summary;
}

describe('map summary, singular and plural of cells used by rules', () => {
  const model = modelOf([num('B2'), fx('C2')]);
  it('reads "1 cell used by rules" for one cell', () => {
    expect(summaryOf(model, [rule])).toBe('S: 1 formula cells, 1 can be tested, 1 cell used by rules');
  });
  it('reads "0 cells used by rules" with no rule', () => {
    expect(summaryOf(model, [])).toBe('S: 1 formula cells, 1 can be tested, 0 cells used by rules');
  });
});
