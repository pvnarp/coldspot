import { describe, expect, it } from 'vitest';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { buildCellIndex } from '../../rules/cellIndex';
import type { RuleSpec } from '../../rules/types';
import { issuesOfDraft, specOfDraft } from './fixCheck';
import type { FixDraft } from './navState';

// Task 10.3 (Requirement 7, criteria 10 and 12; PR #91 behaviour kept: the kept list entries of a
// Changed rule are merged before the check, so a failure of the whole rule reaches the Fix_Screen).
// Limit: pure functions over a literal model. The check itself is spec 2's `validateBinding`.

const num = (address: string, value: number): CellModel => ({ address, kind: 'constant', value: { type: 'number', value } });
const MODEL: WorkbookModel = {
  fileName: 'm.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [num('B2', 1), num('B3', 2), num('B4', 3), { address: 'E12', kind: 'formula', formula: 'B2+B3+B4' }],
    },
  ],
  names: [],
  externalLinks: [],
};
const INDEX = buildCellIndex(MODEL);
const S = 'Sheet1';
const BOUNDS: RuleSpec = {
  kind: 'bounds',
  watched: { sheet: S, address: 'E12' },
  lower: 0,
  upper: 100,
  inputs: [
    { target: { sheet: S, range: 'B2' }, probe: { min: 0, max: 5, resolution: 1 } },
    { target: { sheet: S, range: 'B3' }, probe: { min: 1, max: 2, resolution: 1 } },
  ],
};

function boundsDraft(inputs: string, editing: number | null): FixDraft {
  return {
    templateId: 'bounds',
    slots: {
      watched: 'E12',
      'watched.sheet': S,
      lower: '0',
      upper: '100',
      inputs,
      'inputs.sheet': S,
      'inputs.min': '0',
      'inputs.max': '5',
      'inputs.step': '1',
    },
    editing,
  };
}

describe('specOfDraft', () => {
  it('builds the spec as typed when no rule is being changed', () => {
    const spec = specOfDraft(boundsDraft('B2', null), undefined);
    expect(spec?.kind === 'bounds' ? spec.inputs : []).toHaveLength(1);
  });

  it('puts the entries of the changed rule that the card cannot show back', () => {
    const spec = specOfDraft(boundsDraft('B4', 7), BOUNDS);
    expect(spec?.kind === 'bounds' ? spec.inputs.map((i) => i.target.range) : []).toEqual(['B4', 'B3']);
  });

  it('gives null for an id that names no template', () => {
    expect(specOfDraft({ templateId: 'nope' as never, slots: {}, editing: null }, undefined)).toBeNull();
  });
});

describe('issuesOfDraft', () => {
  it('finds no issue for a draft that binds, and one on the slot for a bad address', () => {
    expect(issuesOfDraft(boundsDraft('B2', null), undefined, INDEX)).toEqual([]);
    const issues = issuesOfDraft(boundsDraft('not a cell', null), undefined, INDEX);
    expect(issues.map((i) => i.parameter)).toContain('inputs');
  });

  it('checks the whole rule: a first entry that repeats a kept cell fails', () => {
    expect(issuesOfDraft(boundsDraft('B4', 7), BOUNDS, INDEX)).toEqual([]);
    const issues = issuesOfDraft(boundsDraft('B3', 7), BOUNDS, INDEX);
    expect(issues.length).toBeGreaterThan(0);
  });

  it('gives no issue for an id that names no template', () => {
    expect(issuesOfDraft({ templateId: 'nope' as never, slots: {}, editing: null }, undefined, INDEX)).toEqual([]);
  });
});
