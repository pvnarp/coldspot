// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import type { RuleEntry } from '../../rules/state/rulesState';
import type { RuleSpec } from '../../rules/types';
import { SayScreen } from './SayScreen';
import type { SayScreenProps } from './SayScreen';

// PR #91 fix round 1, findings 1 and 2 (Codex). Spec 2 criterion 3.2 and spec 3 criterion 1.8: a
// Rule keeps its whole binding. Finding 1: Change on a rule with several input entries or row
// ranges must not drop the entries the card cannot show. Finding 2: removing the rule being edited
// ends the edit, so the next submit adds a new rule with a truthful Toast.
// Limit: jsdom, literal props, no real store (the reducer is not run; calls are read from mocks).

afterEach(cleanup);

const num = (address: string, value: number): CellModel => ({ address, kind: 'constant', value: { type: 'number', value } });
const MODEL: WorkbookModel = {
  fileName: 'm.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [
        num('B2', 1),
        num('B3', 2),
        num('B4', 3),
        num('C2', 4),
        num('C3', 5),
        num('C4', 6),
        { address: 'E12', kind: 'formula', formula: 'B2+B3+B4' },
        { address: 'F1', kind: 'formula', formula: 'C2+C3+C4' },
      ],
    },
  ],
  names: [],
  externalLinks: [],
};

const S = 'Sheet1';
const BOUNDS: RuleSpec = {
  kind: 'bounds',
  watched: { sheet: S, address: 'E12' },
  lower: 0,
  upper: 100,
  inputs: [
    { target: { sheet: S, range: 'B2' }, probe: { min: 0, max: 5, resolution: 1 } },
    { target: { sheet: S, range: 'B3' }, probe: { min: 1, max: 2, resolution: 1 } },
    { target: { sheet: S, range: 'B4' }, probe: { min: 0, max: 3, resolution: 1 } },
  ],
};
const TOTALS: RuleSpec = {
  kind: 'totals',
  total: { sheet: S, address: 'E12' },
  rows: [
    { sheet: S, range: 'B2:B3' },
    { sheet: S, range: 'B4' },
  ],
  inputs: [
    { target: { sheet: S, range: 'C2' }, probe: { min: 0, max: 5, resolution: 1 } },
    { target: { sheet: S, range: 'C3' }, probe: { min: 0, max: 9, resolution: 3 } },
  ],
};
const DIRECTION: RuleSpec = {
  kind: 'direction',
  input: { cell: { sheet: S, address: 'B2' }, probe: { min: 0, max: 5, resolution: 1 } },
  watched: { sheet: S, address: 'E12' },
};

const entry = (id: number, spec: RuleSpec): RuleEntry => ({ rule: { id, revision: 1, spec }, result: null });

function props(extra: Partial<SayScreenProps> = {}): SayScreenProps {
  return {
    model: MODEL,
    entries: [],
    findings: [],
    checking: false,
    macros: null,
    draft: null,
    onAdd: vi.fn(),
    onChange: vi.fn(),
    onRemove: vi.fn(),
    onCheck: vi.fn(),
    onFix: vi.fn(),
    ...extra,
  };
}

const card = (label: string): HTMLElement => screen.getByRole('group', { name: label });
const pressChange = (): void => {
  fireEvent.click(screen.getByRole('button', { name: /^Change/ }));
};

describe('Change keeps every list entry (finding 1)', () => {
  it('a Bounds rule with three input entries comes back whole from Change without an edit', () => {
    const onChange = vi.fn();
    render(<SayScreen {...props({ entries: [entry(4, BOUNDS)], onChange })} />);
    pressChange();
    fireEvent.click(within(card('Stays between two numbers')).getByRole('button', { name: 'Add another rule' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toBe(4);
    expect(onChange.mock.calls[0]?.[1]).toEqual(BOUNDS);
  });

  it('a Bounds rule keeps entries 2 and 3 when the first entry and a bound are edited', () => {
    const onChange = vi.fn();
    render(<SayScreen {...props({ entries: [entry(4, BOUNDS)], onChange })} />);
    pressChange();
    const c = within(card('Stays between two numbers'));
    fireEvent.change(c.getByRole('textbox', { name: 'Upper value' }), { target: { value: '50' } });
    fireEvent.change(c.getByRole('textbox', { name: 'Input cells' }), { target: { value: 'C2' } });
    fireEvent.click(c.getByRole('button', { name: 'Add another rule' }));
    if (BOUNDS.kind !== 'bounds') throw new Error('fixture');
    const [first, ...rest] = BOUNDS.inputs;
    const got = onChange.mock.calls[0]?.[1] as RuleSpec;
    expect(got.kind).toBe('bounds');
    if (got.kind !== 'bounds') return;
    expect(got.upper).toBe(50);
    expect(got.inputs[0]?.target).toEqual({ sheet: S, range: 'C2' });
    expect(first).toBeDefined();
    expect(got.inputs.slice(1)).toEqual(rest);
  });

  it('a Totals rule with two row ranges and two input entries comes back whole without an edit', () => {
    const onChange = vi.fn();
    render(<SayScreen {...props({ entries: [entry(5, TOTALS)], onChange })} />);
    pressChange();
    fireEvent.click(within(card('Equals the sum of rows')).getByRole('button', { name: 'Add another rule' }));
    expect(onChange.mock.calls[0]?.[1]).toEqual(TOTALS);
  });

  it('a Totals rule keeps its later rows and inputs when the first row range is edited', () => {
    const onChange = vi.fn();
    render(<SayScreen {...props({ entries: [entry(5, TOTALS)], onChange })} />);
    pressChange();
    const c = within(card('Equals the sum of rows'));
    // B2 does not overlap the kept second entry B4. (B2:B4 would, and is refused: see below.)
    fireEvent.change(c.getByRole('textbox', { name: 'Row cells' }), { target: { value: 'B2' } });
    fireEvent.click(c.getByRole('button', { name: 'Add another rule' }));
    const got = onChange.mock.calls[0]?.[1] as RuleSpec;
    expect(got.kind).toBe('totals');
    if (got.kind !== 'totals' || TOTALS.kind !== 'totals') return;
    expect(got.rows).toEqual([{ sheet: S, range: 'B2' }, ...TOTALS.rows.slice(1)]);
    expect(got.inputs).toEqual(TOTALS.inputs);
  });

  it('a new rule built on the same card carries no entries from the rule that was changed', () => {
    const onChange = vi.fn();
    const onAdd = vi.fn();
    render(<SayScreen {...props({ entries: [entry(4, BOUNDS)], onChange, onAdd })} />);
    pressChange();
    fireEvent.click(within(card('Stays between two numbers')).getByRole('button', { name: 'Add another rule' }));
    // The card restarted empty; fill it as a new rule.
    const c = within(card('Stays between two numbers'));
    fireEvent.change(c.getByRole('textbox', { name: 'Watched cell' }), { target: { value: 'E12' } });
    fireEvent.change(c.getByRole('textbox', { name: 'Lower value' }), { target: { value: '0' } });
    fireEvent.change(c.getByRole('textbox', { name: 'Upper value' }), { target: { value: '9' } });
    fireEvent.change(c.getByRole('textbox', { name: 'Input cells' }), { target: { value: 'B2' } });
    const [a, b, s] = c.getAllByRole('spinbutton');
    fireEvent.change(a as HTMLElement, { target: { value: '0' } });
    fireEvent.change(b as HTMLElement, { target: { value: '5' } });
    fireEvent.change(s as HTMLElement, { target: { value: '1' } });
    fireEvent.click(c.getByRole('button', { name: 'Add another rule' }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    const added = onAdd.mock.calls[0]?.[0] as RuleSpec;
    expect(added.kind === 'bounds' ? added.inputs : []).toHaveLength(1);
  });
});

describe('Change validates the whole rule (round 2)', () => {
  it('Totals rows edited to overlap the kept row B4 are refused: no change, no Toast, sent to onFix', () => {
    const onChange = vi.fn();
    const onFix = vi.fn();
    render(<SayScreen {...props({ entries: [entry(5, TOTALS)], onChange, onFix })} />);
    pressChange();
    const c = within(card('Equals the sum of rows'));
    fireEvent.change(c.getByRole('textbox', { name: 'Row cells' }), { target: { value: 'B2:B4' } });
    fireEvent.click(c.getByRole('button', { name: 'Add another rule' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(onFix).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Rule added')).toBeNull();
  });

  it('an input list edited to repeat a kept cell is refused: no change, no Toast, sent to onFix', () => {
    const onChange = vi.fn();
    const onFix = vi.fn();
    render(<SayScreen {...props({ entries: [entry(4, BOUNDS)], onChange, onFix })} />);
    pressChange();
    const c = within(card('Stays between two numbers'));
    // The kept second entry is B3; the first entry becomes B3 as well.
    fireEvent.change(c.getByRole('textbox', { name: 'Input cells' }), { target: { value: 'B3' } });
    fireEvent.click(c.getByRole('button', { name: 'Add another rule' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(onFix).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Rule added')).toBeNull();
  });
});

describe('Remove ends the edit (finding 2)', () => {
  it('Change, Remove, then submit adds a new rule and the Toast is truthful', () => {
    const onAdd = vi.fn();
    const onChange = vi.fn();
    const onRemove = vi.fn();
    const view = render(<SayScreen {...props({ entries: [entry(7, DIRECTION)], onAdd, onChange, onRemove })} />);
    pressChange();
    fireEvent.click(screen.getByRole('button', { name: /^Remove/ }));
    expect(onRemove).toHaveBeenCalledWith(7);
    view.rerender(<SayScreen {...props({ entries: [], onAdd, onChange, onRemove })} />);
    fireEvent.click(within(card('Never goes down')).getByRole('button', { name: 'Add rule' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd.mock.calls[0]?.[0]).toEqual(DIRECTION);
    expect(screen.getByText('Rule added')).toBeTruthy();
  });

  it('removing a different rule keeps the edit', () => {
    const onChange = vi.fn();
    const other: RuleSpec = { ...DIRECTION, watched: { sheet: S, address: 'F1' } };
    render(<SayScreen {...props({ entries: [entry(7, DIRECTION), entry(8, other)], onChange })} />);
    fireEvent.click(screen.getAllByRole('button', { name: /^Change/ })[0] as HTMLElement);
    fireEvent.click(screen.getAllByRole('button', { name: /^Remove/ })[1] as HTMLElement);
    fireEvent.click(within(card('Never goes down')).getByRole('button', { name: 'Add another rule' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toBe(7);
  });
});
