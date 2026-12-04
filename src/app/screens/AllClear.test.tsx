// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Finding } from '../../model/findings';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import type { RuleEntry } from '../../rules/state/rulesState';
import type { RuleResult, RuleSpec } from '../../rules/types';
import { mapView } from '../../rules/view/mapTiles';
import { testableCount } from '../../rules/view/testableCount';
import type { TestableCount } from '../../rules/view/testableCount';
import { allClearProps, allClearSummary, allClearUnreachable, isAllClear } from './AllClear';
import { Overview } from './Overview';
import type { OverviewProps } from './Overview';

// Task 17.1, the All_Clear part (Requirement 14, criteria 1 to 6; Requirement 10, criteria 16 and 17;
// Requirement 16, criterion 3). Limit: jsdom and literal props. The bridge deletion of task 17.1 is
// not covered here (it waits for tasks 14.2 and 16.7).

afterEach(cleanup);

const fx = (address: string): CellModel => ({ address, kind: 'formula', formula: 'A1+1' });
const num = (address: string): CellModel => ({ address, kind: 'constant', value: { type: 'number', value: 5 } });
const MODEL: WorkbookModel = {
  fileName: 'x.xlsx',
  date1904: false,
  sheets: [{ name: 'S', visibility: 'visible', cells: [num('A1'), fx('B1'), fx('C1')] }],
  names: [],
  externalLinks: [],
};
const probe = { min: 0, max: 10, resolution: 1 };
const dir = (watched: string): RuleSpec => ({
  kind: 'direction',
  input: { cell: { sheet: 'S', address: 'A1' }, probe },
  watched: { sheet: 'S', address: watched },
});
function entry(id: number, status: RuleResult['status'] | null, scenariosTried = 2000): RuleEntry {
  return {
    rule: { id, revision: 0, spec: dir('B1') },
    result: status === null ? null : ({ ruleId: id, revision: 0, scenariosTried, status } as RuleResult),
  };
}
function counts(t: number, n: number): TestableCount {
  return { total: { t, n }, sheets: [{ name: 'S', hidden: false, pair: { t, n } }] };
}
function props(entries: RuleEntry[], over: Partial<OverviewProps> = {}): OverviewProps {
  const count = testableCount(MODEL, []);
  return {
    model: MODEL,
    findings: [],
    entries,
    counts: count,
    map: mapView(MODEL, [], entries, count),
    macros: null,
    onSwitch: () => undefined,
    onDetail: () => undefined,
    onFix: () => undefined,
    onSeeFindings: () => undefined,
    onAddRule: () => undefined,
    onTryAnother: () => undefined,
    recheck: { busy: false, problem: null, onOpen: () => undefined },
    ...over,
  };
}

describe('All_Clear_State text (Requirement 14, criteria 1, 2 and 6)', () => {
  it('writes the sentence with thousands separators and the plural forms (14.1)', () => {
    expect(allClearSummary({ scenarios: 2001, rules: 2, unreachable: 0 })).toBe(
      '2,001 scenarios across 2 rules. This is a test of those scenarios, not a proof.',
    );
  });

  it('writes the singular forms for 1 (14.1)', () => {
    expect(allClearSummary({ scenarios: 1, rules: 1, unreachable: 0 })).toBe(
      '1 scenario across 1 rule. This is a test of those scenarios, not a proof.',
    );
  });

  it('writes the cannot-be-tested line only when n - t is above 0, singular for one cell (14.2)', () => {
    expect(allClearUnreachable({ scenarios: 1, rules: 1, unreachable: 0 })).toBeNull();
    expect(allClearUnreachable({ scenarios: 1, rules: 1, unreachable: 1 })).toBe("1 formula cell can't be tested, so no rule can check them.");
    expect(allClearUnreachable({ scenarios: 1, rules: 1, unreachable: 1200 })).toBe(
      "1,200 formula cells can't be tested, so no rule can check them.",
    );
  });

  it('sums the Scenarios_Tried of the rules in the props (14.1)', () => {
    const data = allClearProps([entry(1, 'holds', 1500), entry(2, 'holds', 501)], counts(3, 5));
    expect(data).toEqual({ scenarios: 2001, rules: 2, unreachable: 2 });
  });

  it('uses none of the banned words (14.6)', () => {
    const { container } = render(<Overview {...props([entry(1, 'holds')], { counts: counts(1, 3) })} />);
    const root = container.querySelector('.all-clear') as HTMLElement;
    expect(root.textContent).not.toMatch(/\b(passed|verified|proved|proven|safe|correct)\b/i);
  });
});

describe('the Overview shows the All_Clear_State only when every rule holds (14.5, 10.17)', () => {
  it('is not clear with no rule, or with a Broken, Can\'t test, Not_Run or not-checked rule', () => {
    expect(isAllClear([])).toBe(false);
    for (const other of ['broken', 'cantTest', 'notRun', null] as const) {
      const list = [entry(1, 'holds'), entry(2, other)];
      expect(isAllClear(list), String(other)).toBe(false);
      expect(allClearProps(list, counts(1, 1))).toBeNull();
      const { container } = render(<Overview {...props(list)} />);
      expect(container.querySelector('.all-clear'), String(other)).toBeNull();
      cleanup();
    }
  });

  it('shows the heading, both sentences and the unreachable line when t is below n (14.1, 14.2)', () => {
    render(<Overview {...props([entry(1, 'holds', 1)], { counts: counts(1, 3) })} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('All clear');
    expect(screen.getByText('No rule broke in the scenarios Coldspot tried.')).toBeTruthy();
    expect(screen.getByText('1 scenario across 1 rule. This is a test of those scenarios, not a proof.')).toBeTruthy();
    expect(screen.getByText("2 formula cells can't be tested, so no rule can check them.")).toBeTruthy();
  });

  it('writes no unreachable line when every formula cell can be tested (14.2)', () => {
    render(<Overview {...props([entry(1, 'holds')], { counts: counts(3, 3) })} />);
    expect(screen.queryByText(/can't be tested, so no rule can check them/)).toBeNull();
  });

  it('shows the verdict sentence instead of the All_Clear_State when a rule is Not_Run (J2)', () => {
    render(<Overview {...props([entry(1, 'holds'), entry(2, 'notRun')])} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/^0 of 2 rules broke\./);
  });
});

describe('what the All_Clear_State keeps (14.3, 14.4, 16.3)', () => {
  it('keeps the View_Switch, the coverage line, the map without a ghost, and the cover row (Requirement 32, items 1, 4 and 6)', () => {
    const { container } = render(<Overview {...props([entry(1, 'holds', 2000)])} />);
    expect(screen.getByRole('button', { name: 'Findings' })).toBeTruthy();
    expect(container.querySelector('.covstat')?.textContent).toBe('Rules watch 1 of the 2 formula cells on S. Point at a rule to see its cells.');
    expect(container.querySelector('.map')).not.toBeNull();
    expect(container.querySelector('.map i.gh')).toBeNull();
    expect(container.querySelector('.ghost-inline')).toBeNull();
    expect(container.querySelector('.cover li.holds .rt')?.textContent).toBe('Rule 1 held');
  });

  it('draws the watched cell held (ok) and ends the legend with Held, not Broke a rule (Requirement 32, item 4)', () => {
    const { container } = render(<Overview {...props([entry(1, 'holds', 2000)])} />);
    expect(container.querySelectorAll('.map i.ok.w')).toHaveLength(1);
    const legend = [...container.querySelectorAll('.maplegend li')].map((li) => li.textContent);
    expect(legend[legend.length - 1]).toBe('Held');
    expect(legend).not.toContain('Broke a rule');
  });

  it('keeps a Lookup_Warning note beside a Holds rule (14.3)', () => {
    const finding: Finding = {
      kind: 'lookupWarning',
      cell: { sheet: 'S', address: 'B1' },
      formula: 'VLOOKUP(1,A1:B2,2)',
      functions: ['VLOOKUP'],
      message: 'This lookup can match the wrong row.',
    };
    const count = testableCount(MODEL, [finding]);
    const entries = [entry(1, 'holds')];
    const { container } = render(
      <Overview {...props(entries, { findings: [finding], counts: count, map: mapView(MODEL, [finding], entries, count) })} />,
    );
    const row = container.querySelector('.cover li.holds') as HTMLElement;
    expect(within(row).getByText(/This lookup can match the wrong row/)).toBeTruthy();
  });

  it('offers the one Heat_Button "Add a rule", which calls onAddRule (14.4)', () => {
    const onAddRule = vi.fn();
    const { container } = render(<Overview {...props([entry(1, 'holds')], { onAddRule })} />);
    expect(container.querySelectorAll('[data-heat]')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Add a rule' }));
    expect(onAddRule).toHaveBeenCalledOnce();
  });

  it('offers no "Open the findings" or "See why it breaks" button when all clear (10.16)', () => {
    render(<Overview {...props([entry(1, 'holds')])} />);
    expect(screen.queryByRole('button', { name: 'Open the findings' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'See why it breaks' })).toBeNull();
  });
});
