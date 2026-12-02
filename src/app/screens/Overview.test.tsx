// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Finding } from '../../model/findings';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import type { RuleEntry } from '../../rules/state/rulesState';
import type { RuleResult, RuleSpec } from '../../rules/types';
import { mapView } from '../../rules/view/mapTiles';
import { testableCount } from '../../rules/view/testableCount';
import { ViewSwitch } from '../parts/ViewSwitch';
import { Overview } from './Overview';
import type { OverviewProps } from './Overview';

// Task 13.10 (Requirements 9.9 to 9.11, 10.1 to 10.5, 10.15 to 10.17, 4.3, 16.3). Old cases of
// `RuleResultView.test.tsx` and `RulesPanel.test.tsx` that this re-covers: statuses, no claim of a
// pass, Holds shows its tried count. Limit: jsdom and literal props.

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
const dir = (watched: string): RuleSpec => ({
  kind: 'direction',
  input: { cell: { sheet: 'S', address: 'A1' }, probe },
  watched: { sheet: 'S', address: watched },
});

function entry(id: number, watched: string, result: Partial<RuleResult> | null): RuleEntry {
  return {
    rule: { id, revision: 0, spec: dir(watched) },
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

function props(entries: RuleEntry[], over: Partial<OverviewProps> = {}, findings: Finding[] = []): OverviewProps {
  const count = testableCount(MODEL, findings);
  return {
    model: MODEL,
    findings,
    entries,
    counts: count,
    map: mapView(MODEL, findings, entries, count),
    macros: null,
    onSwitch: () => undefined,
    onDetail: () => undefined,
    onFix: () => undefined,
    onSeeFindings: () => undefined,
    onAddRule: () => undefined,
    ...over,
  };
}
const ENTRIES = [
  entry(1, 'B1', BROKEN),
  entry(2, 'C1', CANT),
  entry(3, 'D1', { status: 'holds' }),
  entry(4, 'D1', { status: 'notRun', notRun: { internal: true } }),
  entry(5, 'D1', null),
];

describe('Overview parts and order (Requirement 10, criteria 1 and 15)', () => {
  it('shows the parts in order: macros, summary, switch, counts, map and key, rules, honesty line, heat button', () => {
    const { container } = render(<Overview {...props(ENTRIES, { macros: 'This workbook has macros.' })} />);
    const text = container.textContent ?? '';
    const order = [
      'Results cover the formulas only',
      'Broken: 1. Holds: 1.',
      'Findings',
      'of 3 formula cells can be tested',
      'cells used by rules',
      'Rule input',
      'Rules',
      'Holds means Coldspot found no break in the scenarios it tried. It is not a proof.',
      'See why it breaks',
    ];
    let at = -1;
    for (const part of order) {
      const next = text.indexOf(part, at + 1);
      expect(next, part).toBeGreaterThan(at);
      at = next;
    }
  });

  it('shows no macros warning when the workbook has none (4.3)', () => {
    render(<Overview {...props(ENTRIES)} />);
    expect(screen.queryByText(/Results cover the formulas only/)).toBeNull();
  });

  it('has one h1 for the Screen heading', () => {
    render(<Overview {...props(ENTRIES)} />);
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Overview']);
  });
});

describe('Overview summary line (10.2)', () => {
  it('counts the four statuses and leaves a rule that is not checked out', () => {
    render(<Overview {...props(ENTRIES)} />);
    expect(screen.getByText("Broken: 1. Holds: 1. Can't test: 1. Needs a fix: 1.")).toBeTruthy();
  });

  it('writes zero counts too', () => {
    render(<Overview {...props([entry(1, 'B1', { status: 'holds' }), entry(2, 'C1', BROKEN)])} />);
    expect(screen.getByText("Broken: 1. Holds: 1. Can't test: 0. Needs a fix: 0.")).toBeTruthy();
  });
});

describe('Overview Testable_Count lines (9.9 to 9.11)', () => {
  it('writes the workbook line, each sheet line and the other lines with thousands separators', () => {
    render(<Overview {...props([], {}, [{ kind: 'cannotTest', cell: { sheet: 'S', address: 'C1' }, formula: 'x', reason: { type: 'unparsable' }, message: 'm' }])} />);
    expect(screen.getByText('2 of 3 formula cells can be tested')).toBeTruthy();
    expect(screen.getByText('S: 2 of 3 formula cells can be tested')).toBeTruthy();
    expect(screen.getByText('The other 1 formula cell carries a Cannot test mark, so no rule can check them.')).toBeTruthy();
    expect(screen.getByText('A rule checks the cells it depends on, not every cell that can be tested.')).toBeTruthy();
  });

  it('uses the plural "carry" for several cells and the singular "formula cell" for n of 1', () => {
    const base = props([]);
    const many = { ...base, counts: { total: { t: 1, n: 3 }, sheets: [{ name: 'S', hidden: false, pair: { t: 1, n: 3 } }] } };
    render(<Overview {...many} />);
    expect(screen.getByText('The other 2 formula cells carry a Cannot test mark, so no rule can check them.')).toBeTruthy();
    cleanup();
    const one = { ...base, counts: { total: { t: 1, n: 1 }, sheets: [{ name: 'S', hidden: false, pair: { t: 1, n: 1 } }] } };
    render(<Overview {...one} />);
    expect(screen.getByText('1 of 1 formula cell can be tested')).toBeTruthy();
  });

  it('writes thousands separators and no "other" line when every cell can be tested', () => {
    const base = props([]);
    const big = { ...base, counts: { total: { t: 1200, n: 1200 }, sheets: [{ name: 'S', hidden: false, pair: { t: 1200, n: 1200 } }] } };
    render(<Overview {...big} />);
    expect(screen.getByText('1,200 of 1,200 formula cells can be tested')).toBeTruthy();
    expect(screen.queryByText(/The other/)).toBeNull();
  });
});

describe('Overview rule rows (10.4, 10.5)', () => {
  it('shows each rule with a chip; Holds names its tried count', () => {
    const { container } = render(<Overview {...props(ENTRIES)} />);
    expect(container.querySelectorAll('.overview-rule')).toHaveLength(5);
    expect(screen.getByText('Holds, 2,000 scenarios tried')).toBeTruthy();
    expect(screen.getByText('Not checked yet')).toBeTruthy();
    expect(container.textContent).not.toMatch(/\bproved?\b|\bpassed\b|\bverified\b|\bsafe\b/i);
  });

  it('writes "scenario" for one scenario tried', () => {
    render(<Overview {...props([entry(1, 'B1', { status: 'holds', scenariosTried: 1 })])} />);
    expect(screen.getByText('Holds, 1 scenario tried')).toBeTruthy();
  });

  it('shows a Broken rule with its Why_Line, Cell_Label with a ghost and "See the details"', () => {
    const onDetail = vi.fn();
    const { container } = render(<Overview {...props(ENTRIES, { onDetail })} />);
    const row = container.querySelector('.overview-rule-broken') as HTMLElement;
    expect(within(row).getByText('S!B1 went down from 9.00 to 3.00 when S!A1 rose from 5.00 to 6.00.')).toBeTruthy();
    expect(within(row).getByText('S!B1')).toBeTruthy();
    expect(row.querySelector('.ghost-inline')).not.toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: 'See the details' }));
    expect(onDetail).toHaveBeenCalledWith(1);
  });

  it("shows a Can't test rule with the line \"Not checked: {Cell_Label} cannot be tested.\"", () => {
    render(<Overview {...props(ENTRIES)} />);
    expect(screen.getByText('Not checked: S!C1 cannot be tested.')).toBeTruthy();
  });

  it('shows a Not_Run rule with the chip "Needs a fix", not "Not run", and "Fix this rule" that calls onFix', () => {
    const onFix = vi.fn();
    const { container } = render(<Overview {...props(ENTRIES, { onFix })} />);
    const row = container.querySelector('.overview-rule-needs-fix') as HTMLElement;
    expect(row.querySelector('.verdict-text')?.textContent).toBe('Needs a fix');
    expect(screen.queryByText('Not run')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Fix this rule' }));
    expect(onFix).toHaveBeenCalledWith(4);
  });

  it('writes "Rule {id}" when a binding does not resolve, and never "should pay"', () => {
    const spec: RuleSpec = { ...dir('B1'), watched: { sheet: 'Nope', address: 'B1' } } as RuleSpec;
    const bad: RuleEntry = { rule: { id: 9, revision: 0, spec }, result: null };
    const { container } = render(<Overview {...props([bad])} />);
    expect(screen.getByText('Rule 9')).toBeTruthy();
    expect(container.textContent?.toLowerCase()).not.toContain('should pay');
  });
});

describe('Overview Heat_Button (10.16, 16.3)', () => {
  it('offers "See why it breaks" for the first Broken rule', () => {
    const onDetail = vi.fn();
    const two = [entry(1, 'D1', { status: 'holds' }), entry(2, 'B1', BROKEN), entry(3, 'C1', { ...BROKEN })];
    const { container } = render(<Overview {...props(two, { onDetail })} />);
    expect(container.querySelectorAll('[data-heat]')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'See why it breaks' }));
    expect(onDetail).toHaveBeenCalledWith(2);
  });

  it('offers "Open the findings" when no rule is Broken and not every rule holds', () => {
    const onSeeFindings = vi.fn();
    const { container } = render(<Overview {...props([entry(1, 'C1', CANT), entry(2, 'D1', { status: 'holds' })], { onSeeFindings })} />);
    expect(container.querySelectorAll('[data-heat]')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Open the findings' }));
    expect(onSeeFindings).toHaveBeenCalledOnce();
  });

  // Requirement 14, criterion 4 gives the All_Clear_State the Heat_Button "Add a rule"
  // (task 17.1, All_Clear part); AllClear.test.tsx covers it in full.
  it('shows the one Heat_Button "Add a rule" and not "Open the findings" when every rule holds', () => {
    const { container } = render(<Overview {...props([entry(1, 'D1', { status: 'holds' })])} />);
    expect(container.querySelectorAll('[data-heat]')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Add a rule' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open the findings' })).toBeNull();
  });

  it('shows at most one data-heat button whatever the rules', () => {
    for (const list of [ENTRIES, [], [entry(1, 'B1', BROKEN)], [entry(1, 'C1', CANT)]]) {
      const { container } = render(<Overview {...props(list)} />);
      expect(container.querySelectorAll('[data-heat]').length).toBeLessThanOrEqual(1);
      cleanup();
    }
  });
});

describe('Overview and the View_Switch (10.3)', () => {
  it('has the switch with Overview current', () => {
    const onSwitch = vi.fn();
    render(<Overview {...props(ENTRIES, { onSwitch })} />);
    expect(screen.getByRole('button', { name: /^Overview/ }).getAttribute('aria-current')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Findings' }));
    expect(onSwitch).toHaveBeenCalledWith('findings');
  });
});

describe('ViewSwitch (10.3)', () => {
  it('marks the current button with aria-current and with text, and only that one', () => {
    render(<ViewSwitch current="findings" onChoose={() => undefined} />);
    const current = screen.getByRole('button', { name: /^Findings/ });
    expect(current.getAttribute('aria-current')).toBe('true');
    expect(current.textContent).toContain('(current)');
    const other = screen.getByRole('button', { name: 'Overview' });
    expect(other.hasAttribute('aria-current')).toBe(false);
    expect(other.textContent).not.toContain('(current)');
  });

  it('calls onChoose with the other view, by click and by keyboard activation', () => {
    const onChoose = vi.fn();
    render(<ViewSwitch current="overview" onChoose={onChoose} />);
    const findings = screen.getByRole('button', { name: 'Findings' });
    expect(findings.tagName).toBe('BUTTON');
    fireEvent.click(findings);
    expect(onChoose).toHaveBeenCalledWith('findings');
  });
});
