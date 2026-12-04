import { describe, expect, it } from 'vitest';
import type { RuleSpec } from '../../rules/types';
import { draftForRule } from './fixSlots';

// PR #94 fix round 1, item 6 (task 13.10). "Fix this rule" opens the Say_Screen with the rule's own
// values and leaves out a sheet the workbook lacks. Limit: the pure function only; the App-level
// case is in `App.fix1.test.tsx`.

const probe = { min: 0, max: 3, resolution: 1 };
const spec = (inputSheet: string, watchedSheet: string): RuleSpec => ({
  kind: 'direction',
  input: { cell: { sheet: inputSheet, address: 'A1' }, probe },
  watched: { sheet: watchedSheet, address: 'B1' },
});

describe('draftForRule', () => {
  it('keeps the rule values and the sheets the workbook has, and names the rule it edits', () => {
    const draft = draftForRule(spec('Sheet1', 'Sheet1'), 7, ['Sheet1', 'Other']);
    expect(draft.templateId).toBe('direction');
    expect(draft.editing).toBe(7);
    expect(draft.slots.watched).toBe('B1');
    expect(draft.slots.input).toBe('A1');
    expect(draft.slots['watched.sheet']).toBe('Sheet1');
    expect(draft.slots['input.sheet']).toBe('Sheet1');
  });

  it('leaves out a sheet slot whose sheet the workbook lacks, and keeps the other values', () => {
    const draft = draftForRule(spec('Gone', 'Sheet1'), 3, ['Sheet1']);
    expect('input.sheet' in draft.slots).toBe(false);
    expect(draft.slots['watched.sheet']).toBe('Sheet1');
    expect(draft.slots.input).toBe('A1');
  });
});
