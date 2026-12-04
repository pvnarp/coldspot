// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Finding } from '../../model/findings';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import type { RuleEntry } from '../../rules/state/rulesState';
import type { RuleResult, RuleSpec } from '../../rules/types';
import { RecheckRow, RECHECK_TEXT } from '../parts/RecheckRow';
import { ResultsView } from './ResultsView';
import type { ResultsViewProps } from './ResultsView';

// Task 14.2 (Requirements 12.1 to 12.7, 12.9, 12.11, 12.13, 12.14, 16.3, 7.11). Old cases of
// `RuleResultView.test.tsx` for statuses and notes that this re-covers: the Holds sentence, the
// Can't test statement and cell reasons, the Not_Run reasons, and the Lookup_Warning note. Limit:
// jsdom and literal props.

afterEach(cleanup);

const fx = (address: string): CellModel => ({ address, kind: 'formula', formula: 'A1+1' });
const num = (address: string): CellModel => ({ address, kind: 'constant', value: { type: 'number', value: 5 } });
const MODEL: WorkbookModel = {
  fileName: 'x.xlsx',
  date1904: false,
  sheets: [{ name: 'S', visibility: 'visible', cells: [num('A1'), fx('B1'), fx('C1'), fx('D1')] }],
  names: [],
  externalLinks: [],
};
const probe = { min: 0, max: 10, resolution: 1 };
const dir = (watched: string, sheet = 'S'): RuleSpec => ({
  kind: 'direction',
  input: { cell: { sheet, address: 'A1' }, probe },
  watched: { sheet, address: watched },
});

function entry(id: number, watched: string, result: Partial<RuleResult> | null, sheet = 'S'): RuleEntry {
  return {
    rule: { id, revision: 0, spec: dir(watched, sheet) },
    result: result === null ? null : ({ ruleId: id, revision: 0, scenariosTried: 2000, ...result } as RuleResult),
  };
}
const BROKEN: Partial<RuleResult> = {
  status: 'broken',
  broken: {
    cell: { sheet: 'S', address: 'B1' },
    inputs: [{ cell: { sheet: 'S', address: 'A1' }, value: 6 }],
    pair: { from: 5, raised: 6 },
    expected: { kind: 'notBelow', value: 9 },
    actual: { kind: 'number', value: 3 },
  },
};
const CANT: Partial<RuleResult> = {
  status: 'cantTest',
  cantTest: { cells: [{ cell: { sheet: 'S', address: 'C1' }, reasons: [{ type: 'unparsable' }] }] },
};
const FINDING: Finding = { kind: 'cannotTest', cell: { sheet: 'S', address: 'C1' }, formula: 'x', reason: { type: 'unparsable' }, message: 'm' };

function props(entries: RuleEntry[], over: Partial<ResultsViewProps> = {}, findings: Finding[] = []): ResultsViewProps {
  return {
    model: MODEL,
    findings,
    partialLoad: null,
    entries,
    macros: null,
    recheck: { busy: false, problem: null, onOpen: () => undefined },
    onSwitch: () => undefined,
    onDetail: () => undefined,
    onFix: () => undefined,
    onAddRule: () => undefined,
    ...over,
  };
}
const ALL = [
  entry(1, 'D1', { status: 'holds' }),
  entry(2, 'C1', CANT),
  entry(3, 'B1', BROKEN),
  entry(4, 'D1', { status: 'notRun', notRun: { internal: true } }),
  entry(5, 'D1', null),
];

describe('ResultsView groups (12.1, 12.2)', () => {
  it('has the h1 "Findings" and the View_Switch with Findings current', () => {
    render(<ResultsView {...props(ALL)} />);
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Findings']);
    expect(screen.getByRole('button', { name: /Findings/ }).getAttribute('aria-current')).toBe('true');
  });

  it('shows Broken, Holds, Can\'t test, Needs a fix in that order, each with its count, and no group for a rule not checked', () => {
    render(<ResultsView {...props(ALL)} />);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Broken (1)',
      'Holds (1)',
      "Can't test (1)",
      'Needs a fix (1)',
    ]);
    expect(screen.getAllByRole('listitem').filter((li) => li.className.includes('overview-rule '))).toHaveLength(4);
  });

  it('leaves out a group that holds no rule', () => {
    render(<ResultsView {...props([entry(1, 'D1', { status: 'holds' })])} />);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Holds (1)']);
  });
});

describe('ResultsView row forms (12.3 to 12.6)', () => {
  // Edited for 24.2 (L7): the small ghost icon before the chip is gone, and the visible link is "See why"
  // with "See the details" kept as its accessible name.
  it('a Broken row shows the sentence with ref chips, the Cell_Label with no ghost icon and "See the details", and no Why_Line (G5, J4)', () => {
    const onDetail = vi.fn();
    const { container } = render(<ResultsView {...props([entry(3, 'B1', BROKEN)], { onDetail })} />);
    const row = within(container.querySelector('.overview-rule-broken') as HTMLElement);
    expect(container.querySelector('.overview-rule-sentence')?.textContent).toBe('S!B1 should never go down when S!A1 goes up.');
    expect(Array.from(container.querySelectorAll('.overview-rule-sentence .ref')).map((r) => r.textContent)).toEqual(['S!B1', 'S!A1']);
    expect(container.querySelector('.overview-rule-why')).toBeNull();
    expect(container.querySelector('.cell-label')?.textContent).toBe('S!B1');
    expect(container.querySelector('.overview-rule-cell .ghost-inline')).toBeNull();
    expect(row.getByRole('button', { name: 'See the details' }).querySelector('[aria-hidden="true"]')?.textContent).toBe('See why');
    fireEvent.click(row.getByRole('button', { name: 'See the details' }));
    expect(onDetail).toHaveBeenCalledWith(3);
  });

  it('a Holds row shows the Holds sentence of spec 2 unchanged', () => {
    render(<ResultsView {...props([entry(1, 'D1', { status: 'holds', scenariosTried: 1234 })])} />);
    expect(
      screen.getByText(
        'Holds. Coldspot tried 1,234 scenarios and found no break of this rule. This is a test of those scenarios, not a proof. Other inputs were not tried.',
      ),
    ).toBeTruthy();
  });

  it('a Can\'t test row shows the label, the not-checked statement and each cell with its reason', () => {
    const { container } = render(<ResultsView {...props([entry(2, 'C1', CANT)], {}, [FINDING])} />);
    const row = within(container.querySelector('.overview-rule-cant-test') as HTMLElement);
    expect(row.getByText("Can't test")).toBeTruthy();
    expect(row.getByText('This rule was not checked.')).toBeTruthy();
    expect(container.querySelector('.results-cant-cells .cell-label')?.textContent).toBe('S!C1');
    expect(container.querySelectorAll('.results-cant-cells ul li').length).toBeGreaterThan(0);
  });

  it('a Needs a fix row shows its reason and "Fix this rule", which passes the rule id', () => {
    const onFix = vi.fn();
    const { container } = render(<ResultsView {...props([entry(4, 'D1', { status: 'notRun', notRun: { internal: true } })], { onFix })} />);
    expect(container.querySelector('.results-hints li')?.textContent).toBe('This rule could not be checked.');
    expect(screen.getByText('Needs a fix')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Fix this rule' }));
    expect(onFix).toHaveBeenCalledWith(4);
  });

  it('a Needs a fix row for a sheet the workbook lacks shows the Fix_Hint', () => {
    const missing = entry(6, 'D1', { status: 'notRun', notRun: { issues: [{ parameter: 'input', subject: 'Gone', reasons: ['unknown_sheet'] }] } } as Partial<RuleResult>, 'Gone');
    const { container } = render(<ResultsView {...props([missing])} />);
    expect(container.querySelector('.results-hints li')?.textContent).toContain('This workbook has no sheet named Gone.');
  });

  it('shows the Lookup_Warning note beside a Holds row', () => {
    const warn: Finding = { kind: 'lookupWarning', cell: { sheet: 'S', address: 'D1' }, formula: 'x', message: 'lookup message' } as unknown as Finding;
    const { container } = render(<ResultsView {...props([entry(1, 'D1', { status: 'holds' })], {}, [warn])} />);
    expect(container.querySelector('.overview-rule-note')?.textContent).toContain('lookup message');
  });

  it('shows the Lookup_Warning note beside a Can\'t test row (16.3)', () => {
    const warn: Finding = { kind: 'lookupWarning', cell: { sheet: 'S', address: 'C1' }, formula: 'x', message: 'lookup message' } as unknown as Finding;
    const { container } = render(<ResultsView {...props([entry(2, 'C1', CANT)], {}, [warn])} />);
    expect(container.querySelector('.results-group[aria-label="Can\'t test"] .overview-rule-note')?.textContent).toContain('lookup message');
  });

  it('shows the Lookup_Warning note beside a Needs a fix row whose input fails validation (16.3)', () => {
    const warn: Finding = { kind: 'lookupWarning', cell: { sheet: 'S', address: 'D1' }, formula: 'x', message: 'lookup message' } as unknown as Finding;
    const spec: RuleSpec = {
      kind: 'direction',
      input: { cell: { sheet: 'Gone', address: 'A1' }, probe },
      watched: { sheet: 'S', address: 'D1' },
    };
    const bad: RuleEntry = {
      rule: { id: 7, revision: 0, spec },
      result: {
        ruleId: 7,
        revision: 0,
        scenariosTried: 0,
        status: 'notRun',
        notRun: { issues: [{ parameter: 'input', subject: 'Gone', reasons: ['unknown_sheet'] }] },
      } as unknown as RuleResult,
    };
    const { container } = render(<ResultsView {...props([bad], {}, [warn])} />);
    expect(container.querySelector('.results-group[aria-label="Needs a fix"] .overview-rule-note')?.textContent).toContain('lookup message');
  });
});

describe('ResultsView Heat_Button and parts (12.14, 16.3)', () => {
  it('offers "Add a rule" as the only Heat_Button, in the foot, and no "See why it breaks" (G7)', () => {
    const onAddRule = vi.fn();
    const { container } = render(<ResultsView {...props([entry(1, 'D1', { status: 'holds' }), entry(3, 'B1', BROKEN), entry(7, 'B1', BROKEN)], { onAddRule })} />);
    expect(container.querySelectorAll('[data-heat]')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'See why it breaks' })).toBeNull();
    expect(container.querySelector('.foot .why')?.textContent).toBe('Want to test something else too?');
    fireEvent.click(screen.getByRole('button', { name: 'Add a rule' }));
    expect(onAddRule).toHaveBeenCalledOnce();
  });

  it('offers exactly one Heat_Button, Add a rule, with no Broken rule beside a File_Problem (G7)', () => {
    const problem = { text: 'The file could not be read.', fix: 'Save a copy.' };
    const { container } = render(<ResultsView {...props([entry(1, 'D1', { status: 'holds' })], { recheck: { busy: false, problem, onOpen: () => undefined } })} />);
    expect(container.querySelectorAll('[data-heat]')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Add a rule' })).toHaveLength(1);
  });

  it('calls onSwitch with the chosen view', () => {
    const onSwitch = vi.fn();
    render(<ResultsView {...props(ALL, { onSwitch })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
    expect(onSwitch).toHaveBeenCalledWith('overview');
  });
});

describe('Sheet notes (12.9)', () => {
  it('starts collapsed and holds every Finding and no Rule_Result', () => {
    const { container } = render(<ResultsView {...props(ALL, {}, [FINDING])} />);
    const button = screen.getByRole('button', { name: 'Sheet notes' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const panel = container.querySelector('.disclosure-panel') as HTMLElement;
    expect(panel.querySelectorAll('[data-testid="finding-row"]')).toHaveLength(1);
    expect(panel.textContent).not.toMatch(/Holds|Broken|scenarios? tried/);
  });

  it('is below the groups and the Recheck_Row', () => {
    const { container } = render(<ResultsView {...props(ALL)} />);
    const text = container.textContent ?? '';
    expect(text.indexOf('Needs a fix (1)')).toBeLessThan(text.indexOf(RECHECK_TEXT));
    expect(text.indexOf(RECHECK_TEXT)).toBeLessThan(text.indexOf('Sheet notes'));
  });
});

describe('RecheckRow (12.7, 12.11, 12.13)', () => {
  it('holds the fixed text and a "Choose a file" button', () => {
    render(<RecheckRow busy={false} problem={null} onOpen={() => undefined} />);
    expect(document.querySelector('.recheck-row .recheck-text')?.textContent).toBe('Fixed it? Drop the new file here to check again with the same rules.'); // G9
    expect(document.querySelector('.recheck-row .recheck-text strong')?.textContent).toBe('Fixed it?');
    expect((screen.getByRole('button', { name: 'Choose a file' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('passes a dropped file on unchanged', () => {
    const onOpen = vi.fn();
    render(<RecheckRow busy={false} problem={null} onOpen={onOpen} />);
    const file = new File(['x'], 'fixed.xlsx');
    fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { types: ['Files'], files: [file] } });
    expect(onOpen).toHaveBeenCalledWith([file]);
  });

  it('is disabled and shows "Reading your sheet" while busy, and takes no drop', () => {
    const onOpen = vi.fn();
    render(<RecheckRow busy problem={null} onOpen={onOpen} />);
    expect((screen.getByRole('button', { name: 'Choose a file' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('Reading your sheet');
    fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { types: ['Files'], files: [new File(['x'], 'a.xlsx')] } });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('shows the File_Problem beside the row with no extra button', () => {
    render(<RecheckRow busy={false} problem={{ text: 'Bad file.', fix: 'Try another.' }} onOpen={() => undefined} />);
    expect(screen.getByRole('alert').textContent).toBe('Bad file. Try another.');
    expect(screen.queryByRole('button', { name: 'Choose another file' })).toBeNull();
  });

  it('sets no style attribute', () => {
    const { container } = render(<ResultsView {...props(ALL)} />);
    expect(container.querySelectorAll('[style]')).toHaveLength(0);
  });
});
