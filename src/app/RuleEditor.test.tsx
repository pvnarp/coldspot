// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUNDLED_RULES } from '../rules/bundled/bundledRules';
import type { Rule, RuleSpec } from '../rules/types';
import { RuleEditor } from './RuleEditor';

// Task 23.2. Limit: jsdom component tests of the form only. Validation is not tested here.

afterEach(cleanup);

function setup(over: { hasWorkbook?: boolean; rule?: Rule } = {}): {
  onAdd: ReturnType<typeof vi.fn<(spec: RuleSpec) => void>>;
  onChange: ReturnType<typeof vi.fn<(id: number, spec: RuleSpec) => void>>;
  onRemove: ReturnType<typeof vi.fn<(id: number) => void>>;
} {
  const onAdd = vi.fn<(spec: RuleSpec) => void>();
  const onChange = vi.fn<(id: number, spec: RuleSpec) => void>();
  const onRemove = vi.fn<(id: number) => void>();
  render(
    <RuleEditor
      hasWorkbook={over.hasWorkbook ?? true}
      {...(over.rule === undefined ? {} : { rule: over.rule })}
      onAdd={onAdd}
      onChange={onChange}
      onRemove={onRemove}
    />,
  );
  return { onAdd, onChange, onRemove };
}

function pick(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
function type(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
function has(label: string): boolean {
  return screen.queryByLabelText(label) !== null;
}

describe('RuleEditor fields by kind', () => {
  it('shows the Direction fields', () => {
    setup();
    for (const l of ['Watched cell sheet', 'Watched cell cell', 'Input cell sheet', 'Input cell probe min', 'Input cell probe max', 'Input cell probe resolution']) {
      expect(has(l), l).toBe(true);
    }
  });

  it('shows the Resort fields', () => {
    setup();
    pick('Kind', 'unchanged');
    expect(has('Pattern')).toBe(true);
    for (const l of ['Watched cell sheet', 'Sort block sheet', 'Sort block cells']) expect(has(l), l).toBe(true);
    expect(has('Base cell sheet')).toBe(false);
  });

  it('shows the Offsetting pair fields', () => {
    setup();
    pick('Kind', 'unchanged');
    pick('Pattern', 'offsettingPair');
    for (const l of [
      'Watched cell sheet',
      'Base cell sheet',
      'Base cell probe min',
      'Refund cell sheet',
      'Rebooking cell sheet',
      'Refund amount probe min',
      'Refund amount probe max',
      'Refund amount probe resolution',
    ]) {
      expect(has(l), l).toBe(true);
    }
    expect(has('Sort block sheet')).toBe(false);
  });

  it('shows the Bounds fields with a list of input cells', () => {
    setup();
    pick('Kind', 'bounds');
    for (const l of ['Watched cell sheet', 'Lower value', 'Upper value', 'Input 1 sheet', 'Input 1 cells', 'Input 1 probe min']) {
      expect(has(l), l).toBe(true);
    }
    fireEvent.click(screen.getByText('Add input cell'));
    expect(has('Input 2 probe resolution')).toBe(true);
  });

  it('shows the Totals fields with two lists', () => {
    setup();
    pick('Kind', 'totals');
    for (const l of ['Total cell sheet', 'Row 1 sheet', 'Row 1 cells', 'Input 1 sheet', 'Input 1 probe max']) {
      expect(has(l), l).toBe(true);
    }
    expect(has('Watched cell sheet')).toBe(false);
  });

  it('keeps the first entry of a list: it cannot be removed', () => {
    setup();
    pick('Kind', 'bounds');
    expect((screen.getByText('Remove input cell 1') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText('Add input cell'));
    fireEvent.click(screen.getByText('Remove input cell 1'));
    expect(has('Input 2 sheet')).toBe(false);
  });
});

describe('RuleEditor probe ranges', () => {
  it('has no default value in any Probe_Range field, for every kind', () => {
    setup();
    const check = (): void => {
      for (const el of screen.getAllByRole('textbox')) {
        const label = (el as HTMLInputElement).labels?.[0]?.textContent ?? '';
        if (/probe (min|max|resolution)/.test(label)) {
          expect((el as HTMLInputElement).value, label).toBe('');
        }
      }
    };
    check();
    pick('Kind', 'bounds');
    check();
    pick('Kind', 'totals');
    check();
    pick('Kind', 'unchanged');
    pick('Pattern', 'offsettingPair');
    check();
  });

  it('sends a spec with no probe when the probe fields stay blank', () => {
    const { onAdd } = setup();
    type('Input cell sheet', 'S');
    type('Input cell cell', 'B2');
    type('Watched cell sheet', 'S');
    type('Watched cell cell', 'C2');
    fireEvent.click(screen.getByText('Add rule'));
    expect(onAdd).toHaveBeenCalledTimes(1);
    const spec = onAdd.mock.calls[0]?.[0];
    expect(spec).toEqual({
      kind: 'direction',
      input: { cell: { sheet: 'S', address: 'B2' } },
      watched: { sheet: 'S', address: 'C2' },
    });
  });
});

describe('RuleEditor add', () => {
  it('disables add with no workbook and sends nothing', () => {
    const { onAdd } = setup({ hasWorkbook: false });
    const button = screen.getByText('Add rule') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.submit(button.form as HTMLFormElement);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('sends the entered text unchanged and numbers as numbers', () => {
    const { onAdd } = setup();
    pick('Kind', 'bounds');
    type('Watched cell sheet', 'My Sheet');
    type('Watched cell cell', ' $b$2 ');
    type('Lower value', '0');
    type('Upper value', '100.5');
    type('Input 1 sheet', 'My Sheet');
    type('Input 1 cells', 'A1:A3');
    type('Input 1 probe min', '0');
    type('Input 1 probe max', '10');
    type('Input 1 probe resolution', '0.5');
    fireEvent.click(screen.getByText('Add rule'));
    expect(onAdd.mock.calls[0]?.[0]).toEqual({
      kind: 'bounds',
      watched: { sheet: 'My Sheet', address: ' $b$2 ' },
      lower: 0,
      upper: 100.5,
      inputs: [{ target: { sheet: 'My Sheet', range: 'A1:A3' }, probe: { min: 0, max: 10, resolution: 0.5 } }],
    });
  });

  it('turns a blank or unreadable number into NaN for validation to reject', () => {
    const { onAdd } = setup();
    pick('Kind', 'bounds');
    type('Lower value', 'abc');
    fireEvent.click(screen.getByText('Add rule'));
    const spec = onAdd.mock.calls[0]?.[0];
    expect(spec?.kind === 'bounds' && Number.isNaN(spec.lower) && Number.isNaN(spec.upper)).toBe(true);
  });

  it('builds a Totals and an Offsetting spec', () => {
    const totals = setup();
    pick('Kind', 'totals');
    type('Total cell sheet', 'S');
    type('Total cell cell', 'D1');
    type('Row 1 sheet', 'S');
    type('Row 1 cells', 'A1:C1');
    fireEvent.click(screen.getByText('Add rule'));
    expect(totals.onAdd.mock.calls[0]?.[0]).toEqual({
      kind: 'totals',
      total: { sheet: 'S', address: 'D1' },
      rows: [{ sheet: 'S', range: 'A1:C1' }],
      inputs: [{ target: { sheet: '', range: '' } }],
    });
    cleanup();
    const pair = setup();
    pick('Kind', 'unchanged');
    pick('Pattern', 'offsettingPair');
    type('Refund amount probe min', '0');
    type('Refund amount probe max', '5');
    type('Refund amount probe resolution', '1');
    fireEvent.click(screen.getByText('Add rule'));
    const spec = pair.onAdd.mock.calls[0]?.[0];
    expect(spec?.kind === 'unchanged' && spec.pattern === 'offsettingPair' && spec.refundAmount).toEqual({
      min: 0,
      max: 5,
      resolution: 1,
    });
  });
});

describe('RuleEditor change and remove', () => {
  const flaggedOffsetting: Rule = {
    id: 9,
    revision: 0,
    spec: {
      kind: 'unchanged',
      pattern: 'offsettingPair',
      watched: { sheet: 'S', address: 'M21' },
      base: { cell: { sheet: 'S', address: 'B19' }, probe: { min: 0, max: 10, resolution: 1 } },
      refund: { sheet: 'S', address: 'B20' },
      rebooking: { sheet: 'S', address: 'B21' },
      refundAmount: { min: 0, max: 5, resolution: 1 },
      money: true,
    },
  };

  it('keeps the money flag of a flagged offsetting rule when only a field is edited', () => {
    const { onChange } = setup({ rule: flaggedOffsetting });
    type('Base cell cell', 'B18');
    fireEvent.click(screen.getByText('Change rule'));
    const spec = onChange.mock.calls[0]?.[1];
    expect(spec?.kind === 'unchanged' && spec.pattern === 'offsettingPair' && spec.money).toBe(true);
  });

  it('submits no money flag when a flagged offsetting rule is switched to Totals (guided Requirement 11.1)', () => {
    const { onChange } = setup({ rule: flaggedOffsetting });
    pick('Kind', 'totals');
    type('Total cell sheet', 'S');
    type('Total cell cell', 'D1');
    type('Row 1 sheet', 'S');
    type('Row 1 cells', 'A1:C1');
    fireEvent.click(screen.getByText('Change rule'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const spec = onChange.mock.calls[0]?.[1];
    expect(spec?.kind).toBe('totals');
    expect(spec !== undefined && 'money' in spec).toBe(false);
  });

  it('does not bring the flag back when the kind is switched away and back', () => {
    const { onChange } = setup({ rule: flaggedOffsetting });
    pick('Kind', 'direction');
    pick('Kind', 'unchanged');
    pick('Pattern', 'offsettingPair');
    fireEvent.click(screen.getByText('Change rule'));
    const spec = onChange.mock.calls[0]?.[1];
    expect(spec !== undefined && 'money' in spec).toBe(false);
  });

  const rule: Rule = {
    id: 7,
    revision: 0,
    spec: {
      kind: 'direction',
      input: { cell: { sheet: 'S', address: 'B2' }, probe: { min: 0, max: 9, resolution: 1 } },
      watched: { sheet: 'S', address: 'C2' },
    },
  };

  it('calls change once with the rule id and the edited spec', () => {
    const { onChange, onAdd } = setup({ rule });
    expect((screen.getByLabelText('Input cell probe max') as HTMLInputElement).value).toBe('9');
    type('Input cell probe max', '20');
    fireEvent.click(screen.getByText('Change rule'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]).toEqual([
      7,
      {
        kind: 'direction',
        input: { cell: { sheet: 'S', address: 'B2' }, probe: { min: 0, max: 20, resolution: 1 } },
        watched: { sheet: 'S', address: 'C2' },
      },
    ]);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('calls remove once with the rule id', () => {
    const { onRemove } = setup({ rule });
    fireEvent.click(screen.getByText('Remove rule'));
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledWith(7);
  });

  it('changes and removes every Bundled_Rule, and shows its fields', () => {
    for (const bundled of BUNDLED_RULES) {
      cleanup();
      const { onChange, onRemove } = setup({ rule: { id: 1, revision: 0, spec: bundled.spec } });
      fireEvent.click(screen.getByText('Change rule'));
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange.mock.calls[0]?.[1]).toEqual(bundled.spec);
      fireEvent.click(screen.getByText('Remove rule'));
      expect(onRemove).toHaveBeenCalledTimes(1);
    }
  });

  it('allows change and remove with no workbook loaded', () => {
    const { onChange, onRemove } = setup({ rule, hasWorkbook: false });
    fireEvent.click(screen.getByText('Change rule'));
    fireEvent.click(screen.getByText('Remove rule'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});
