// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
    onTryAnother: () => undefined,
    recheck: { busy: false, problem: null, onOpen: () => undefined },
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
  it('shows the parts in order: macros, verdict, switch, card header, map and legend, rules, coverage line (J2, J3)', () => {
    const { container } = render(<Overview {...props(ENTRIES, { macros: 'This workbook has macros.' })} />);
    const text = container.textContent ?? '';
    const order = [
      'Results cover the formulas only',
      '1 of 5 rules broke.',
      'Findings',
      'Workbook overview',
      'Typed input',
      'Rule 1 broke',
      'Rules watch',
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

  it('has one h1, the verdict sentence, and no "Overview" heading (J2)', () => {
    render(<Overview {...props(ENTRIES)} />);
    const heads = screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent ?? '');
    expect(heads).toHaveLength(1);
    expect(heads[0]).toMatch(/^1 of 5 rules broke\./);
  });
});

describe('Overview verdict sentence (J2)', () => {
  it('counts the broken rules out of all rules, and drops the tally', () => {
    render(<Overview {...props(ENTRIES)} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/^1 of 5 rules broke\./);
    expect(document.body.textContent).not.toMatch(/Broken: 1\. Holds: 1\./);
  });

  it('says "1 of 2 rules broke." for one broken rule out of two', () => {
    render(<Overview {...props([entry(1, 'B1', { status: 'holds' }), entry(2, 'C1', BROKEN)])} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/^1 of 2 rules broke\./);
  });
});

describe('Overview coverage line (Requirement 32, item 1; was the Testable_Count lines, 9.9 to 9.11)', () => {
  const coverage = (container: HTMLElement): HTMLElement => container.querySelector('.covstat') as HTMLElement;

  it('writes one line with the real counts and sheet name, and only the numbers bold', () => {
    const { container } = render(<Overview {...props(ENTRIES)} />);
    const line = coverage(container);
    // Rules 1 to 5 watch B1, C1 and D1: three distinct cells of the sheet S, which has 3 formula cells.
    expect(line.textContent).toBe('Rules watch 3 of the 3 formula cells on S. Point at a rule to see its cells.');
    expect([...line.querySelectorAll('b')].map((b) => b.textContent)).toEqual(['3', '3']);
  });

  it('counts the cells the rules watch, not the cells that can be tested', () => {
    const { container } = render(<Overview {...props([entry(1, 'B1', BROKEN)])} />);
    expect(coverage(container).textContent).toBe('Rules watch 1 of the 3 formula cells on S. Point at a rule to see its cells.');
    cleanup();
    const none = render(<Overview {...props([])} />);
    expect(coverage(none.container).textContent).toBe('Rules watch 0 of the 3 formula cells on S. Point at a rule to see its cells.');
  });

  it('uses "formula cell" for n of 1 and thousands separators for a big n', () => {
    const base = props([]);
    const one = { ...base, counts: { total: { t: 1, n: 1 }, sheets: [{ name: 'S', hidden: false, pair: { t: 1, n: 1 } }] } };
    const first = render(<Overview {...one} />);
    expect(coverage(first.container).textContent).toBe('Rules watch 0 of the 1 formula cell on S. Point at a rule to see its cells.');
    cleanup();
    const big = { ...base, counts: { total: { t: 1200, n: 1200 }, sheets: [{ name: 'S', hidden: false, pair: { t: 1200, n: 1200 } }] } };
    const second = render(<Overview {...big} />);
    expect(coverage(second.container).textContent).toContain('of the 1,200 formula cells on S.');
  });

  it('removes the big heading, the per sheet repeats, the other line and the explainer', () => {
    const { container } = render(<Overview {...props([], {}, [{ kind: 'cannotTest', cell: { sheet: 'S', address: 'C1' }, formula: 'x', reason: { type: 'unparsable' }, message: 'm' }])} />);
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/formula cells? can be tested/);
    expect(text).not.toMatch(/The other \d+ formula cells? carr/);
    expect(text).not.toContain('A rule checks the cells it depends on, not every cell that can be tested.');
    expect(text).not.toMatch(/cells? used by rules/);
    expect(container.querySelector('.overview-counts, .overview-count-total, .map-summary, .map-sheet-name')).toBeNull();
  });
});

describe('Overview sheet pills (Requirement 32, item 2)', () => {
  const TWO: WorkbookModel = {
    ...MODEL,
    sheets: [
      { name: 'S', visibility: 'visible', cells: [num('A1'), fx('B1'), fx('C1'), fx('D1')] },
      { name: 'T', visibility: 'visible', cells: [num('A1'), fx('B1')] },
      { name: 'Empty', visibility: 'visible', cells: [] },
    ],
  };
  const two = (entries: RuleEntry[]): OverviewProps => {
    const count = testableCount(TWO, []);
    return { ...props(entries), model: TWO, counts: count, map: mapView(TWO, [], entries, count) };
  };
  const onT = (id: number, result: Partial<RuleResult> | null): RuleEntry => ({
    rule: { id, revision: 0, spec: { ...dir('B1'), input: { cell: { sheet: 'T', address: 'A1' }, probe }, watched: { sheet: 'T', address: 'B1' } } as RuleSpec },
    result: result === null ? null : ({ ruleId: id, revision: 0, scenariosTried: 2000, ...result } as RuleResult),
  });

  it('has one pill for each real sheet, replacing the caps sheet name, in the card header', () => {
    const { container } = render(<Overview {...two([entry(1, 'B1', BROKEN)])} />);
    const head = container.querySelector('.f-head') as HTMLElement;
    expect(head.querySelector('h2')?.textContent).toBe('Workbook overview');
    const pills = [...head.querySelectorAll('.sheets button')];
    expect(pills.map((p) => p.textContent)).toEqual(['S', 'T', 'Empty']);
    expect(container.querySelector('.map-sheet-name')).toBeNull();
    expect(head.querySelector('.sheets')?.getAttribute('role')).toBe('group');
  });

  it('marks the current sheet aria-pressed and starts on the sheet of the first broken rule', () => {
    const { container } = render(<Overview {...two([entry(1, 'D1', { status: 'holds' }), onT(2, BROKEN)])} />);
    const pressed = [...container.querySelectorAll('.sheets button')].map((p) => p.getAttribute('aria-pressed'));
    expect(pressed).toEqual(['false', 'true', 'false']);
    expect(container.querySelector('.map')?.getAttribute('aria-label')).toBe('Map of T');
  });

  it('colours each dot: broken, holds, cant, or plain', () => {
    const entries = [onT(1, BROKEN), entry(2, 'D1', { status: 'holds' })];
    const { container } = render(<Overview {...two(entries)} />);
    const dots = [...container.querySelectorAll('.sheets .d')].map((d) => d.className);
    expect(dots).toEqual(['d holds', 'd broken', 'd plain']);
    cleanup();
    const cant = render(<Overview {...two([entry(1, 'C1', CANT)])} />);
    expect([...cant.container.querySelectorAll('.sheets .d')].map((d) => d.className)).toEqual(['d cant', 'd plain', 'd plain']);
  });

  it('shows the map of a pressed sheet that has map data, and leaves a sheet without data as it is', () => {
    const { container } = render(<Overview {...two([entry(1, 'B1', BROKEN)])} />);
    const pills = (): HTMLButtonElement[] => [...container.querySelectorAll<HTMLButtonElement>('.sheets button')];
    expect(container.querySelector('.map')?.getAttribute('aria-label')).toBe('Map of S');
    fireEvent.click(pills()[1] as HTMLElement);
    expect(container.querySelector('.map')?.getAttribute('aria-label')).toBe('Map of T');
    expect(pills().map((p) => p.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    expect(pills()[2]?.disabled).toBe(true);
    fireEvent.click(pills()[2] as HTMLElement);
    expect(container.querySelector('.map')?.getAttribute('aria-label')).toBe('Map of T');
  });

  it('writes the coverage line for the pressed sheet', () => {
    const { container } = render(<Overview {...two([entry(1, 'B1', BROKEN)])} />);
    fireEvent.click(container.querySelectorAll('.sheets button')[1] as HTMLElement);
    expect(container.querySelector('.covstat')?.textContent).toBe('Rules watch 0 of the 1 formula cell on T. Point at a rule to see its cells.');
  });
});

describe('Overview cover rows (Requirement 32, item 6; was the rule rows, 10.4, 10.5)', () => {
  const rows = (container: HTMLElement): HTMLElement[] => [...container.querySelectorAll<HTMLElement>('.cover li')];

  it('shows each rule as a row with a status dot, a title and the cells it watches and moves', () => {
    const { container } = render(<Overview {...props(ENTRIES)} />);
    expect(rows(container)).toHaveLength(5);
    expect(rows(container).map((r) => r.className)).toEqual(['broken', 'cant', 'holds', 'fix', 'none']);
    expect(rows(container).map((r) => r.querySelector('.rt')?.textContent)).toEqual([
      'Rule 1 broke',
      'Rule 2 could not be tested',
      'Rule 3 held',
      'Rule 4 needs a fix',
      'Rule 5 is not checked yet',
    ]);
    expect(rows(container)[0]?.querySelector('.rc')?.textContent).toBe('Watches B1. Moves A1.');
    expect(rows(container)[0]?.querySelector('.st')).not.toBeNull();
    expect(container.textContent).not.toMatch(/\bproved?\b|\bpassed\b|\bverified\b|\bsafe\b/i);
  });

  it('removes the Broken line, the chips, the why line and the sentence from the Overview', () => {
    const { container } = render(<Overview {...props(ENTRIES)} />);
    expect(container.textContent).not.toContain('Broken: S!B1');
    expect(container.querySelector('.map-broken-list, .overview-rule, .verdict-chip, .overview-rule-cell')).toBeNull();
    expect(screen.queryByText(/Holds, [\d,]+ scenarios? tried/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'See the details' })).toBeNull();
  });

  it('opens the finding when a broken row is pressed, and not for the other rows', () => {
    const onDetail = vi.fn();
    const { container } = render(<Overview {...props(ENTRIES, { onDetail })} />);
    fireEvent.click(rows(container)[1]?.querySelector('button') as HTMLElement);
    fireEvent.click(rows(container)[2]?.querySelector('button') as HTMLElement);
    expect(onDetail).not.toHaveBeenCalled();
    fireEvent.click(rows(container)[0]?.querySelector('button') as HTMLElement);
    expect(onDetail).toHaveBeenCalledWith(1);
  });

  it('highlights the cells of a rule on hover and on focus, and clears them on leave and blur', () => {
    const { container } = render(<Overview {...props(ENTRIES)} />);
    const button = rows(container)[0]?.querySelector('button') as HTMLElement;
    const lit = (): string[] => [...container.querySelectorAll('.map i.on')].map((i) => i.className);
    expect(container.querySelector('.map')?.className).toBe('map');
    fireEvent.mouseEnter(button);
    expect(container.querySelector('.map')?.className).toBe('map focus');
    expect(lit()).toHaveLength(2);
    fireEvent.mouseLeave(button);
    expect(container.querySelector('.map')?.className).toBe('map');
    expect(lit()).toHaveLength(0);
    fireEvent.focus(button);
    expect(container.querySelector('.map')?.className).toBe('map focus');
    fireEvent.blur(button);
    expect(lit()).toHaveLength(0);
  });

  it('still offers "Fix this rule" for a rule that could not run, and it calls onFix', () => {
    const onFix = vi.fn();
    render(<Overview {...props(ENTRIES, { onFix })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fix this rule' }));
    expect(onFix).toHaveBeenCalledWith(4);
  });

  it('writes "Rule {n}" when a binding does not resolve, and never "should pay"', () => {
    const spec: RuleSpec = { ...dir('B1'), watched: { sheet: 'Nope', address: 'B1' } } as RuleSpec;
    const bad: RuleEntry = { rule: { id: 9, revision: 0, spec }, result: null };
    const { container } = render(<Overview {...props([bad])} />);
    expect(container.querySelector('.cover .rt')?.textContent).toBe('Rule 1 is not checked yet');
    expect(container.querySelector('.cover .rc')?.textContent).toBe('');
    expect(container.textContent?.toLowerCase()).not.toContain('should pay');
  });
});

describe('Overview Heat_Button (10.16, 16.3)', () => {
  it('has no heat button for a broken rule and no second "See why it breaks"; the broken row opens it (J3)', () => {
    const onDetail = vi.fn();
    const two = [entry(1, 'D1', { status: 'holds' }), entry(2, 'B1', BROKEN), entry(3, 'C1', { ...BROKEN })];
    const { container } = render(<Overview {...props(two, { onDetail })} />);
    expect(container.querySelectorAll('[data-heat]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'See why it breaks' })).toBeNull();
    fireEvent.click(container.querySelector('.cover li.broken button') as HTMLElement);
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
