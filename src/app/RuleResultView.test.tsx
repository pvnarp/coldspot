// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { cannotTestFinding, lookupWarningFinding, type CannotTestReason } from '../model/findings';
import { noNumberFormats } from '../rules/number/source';
import {
  NOT_NARROWED_TEXT,
  type ResolvedBinding,
  type ResolvedCell,
  type Rule,
  type RuleResult,
} from '../rules/types';
import { buildRuleView, type RuleView } from '../rules/view/ruleView';
import { RuleResultView } from './RuleResultView';

// Task 23.3. Limit: jsdom component tests of the rendering only. The view's wording is tested in
// src/rules/view; this file checks that the component shows what it is given and adds nothing.

afterEach(cleanup);

const A1: ResolvedCell = { sheet: 'Sheet1', address: 'A1' };
const E12: ResolvedCell = { sheet: 'Sheet1', address: 'E12' };

const rule: Rule = {
  id: 1,
  revision: 0,
  spec: {
    kind: 'direction',
    input: { cell: { sheet: 'Sheet1', address: 'A1' } },
    watched: { sheet: 'Sheet1', address: 'E12' },
  },
};

const binding: ResolvedBinding = {
  kind: 'direction',
  input: { cell: A1, load: 10, probe: { min: 0, max: 100, resolution: 1 } },
  watched: E12,
};

function view(
  result: RuleResult | null,
  findings: Parameters<typeof buildRuleView>[3] = [],
): RuleView {
  return buildRuleView(rule, result, binding, findings, noNumberFormats);
}

function show(v: RuleView): HTMLElement {
  const { container } = render(<RuleResultView view={v} />);
  return container;
}

const base = { ruleId: 1, revision: 0 } as const;

const brokenResult = (note?: 'noNarrowing' | 'capRanOut' | 'pairNotNarrowed'): RuleResult => ({
  ...base,
  status: 'broken',
  scenariosTried: 5,
  broken: {
    cell: E12,
    inputs: [{ cell: A1, value: 5 }],
    expected: { kind: 'aNumber' },
    actual: { kind: 'number', value: 1 },
    ...(note === undefined ? {} : { note }),
  },
});

const reason: CannotTestReason = { type: 'unsupportedFunction', functions: ['FOO'] };
const reasonCell = cannotTestFinding(E12, '=FOO()', reason);

describe('RuleResultView: statuses', () => {
  it('shows "Not checked yet" and no other status for a rule with no result', () => {
    const c = show(view(null));
    expect(screen.getByText('Not checked yet')).toBeTruthy();
    for (const word of ['Holds', 'Broken', "Can't test", 'Not run']) {
      expect(screen.queryByText(word)).toBeNull();
    }
    expect(c.querySelector('[data-status="none"]')).not.toBeNull();
  });

  it('shows Holds with its sentence', () => {
    const v = view({ ...base, status: 'holds', scenariosTried: 4 });
    show(v);
    expect(screen.getByText('Holds')).toBeTruthy();
    expect(screen.getByText(v.summary ?? 'missing')).toBeTruthy();
  });

  it('shows Broken with the cell, input lines, expected and actual text', () => {
    const v = view(brokenResult());
    show(v);
    expect(screen.getByText('Broken')).toBeTruthy();
    expect(screen.getByText(v.broken?.cell ?? 'missing')).toBeTruthy();
    for (const line of v.broken?.inputs ?? []) expect(screen.getByText(line)).toBeTruthy();
    expect(screen.getByText(v.broken?.expected ?? 'missing')).toBeTruthy();
    expect(screen.getByText(v.broken?.actual ?? 'missing')).toBeTruthy();
    expect(screen.getByText(v.broken?.notAProof ?? 'missing')).toBeTruthy();
  });

  it("shows the label \"Can't test\", the statement and each cell with its reasons", () => {
    const v = view(
      {
        ...base,
        status: 'cantTest',
        scenariosTried: 0,
        cantTest: { cells: [{ cell: E12, reasons: [reason] }] },
      },
      [reasonCell],
    );
    show(v);
    expect(screen.getByText("Can't test")).toBeTruthy();
    expect(screen.getByText('This rule was not checked.')).toBeTruthy();
    expect(screen.getByText('Sheet1!E12')).toBeTruthy();
    expect(screen.getByText(reasonCell.message)).toBeTruthy();
  });

  it('shows Not run with each reason', () => {
    const v = view({ ...base, status: 'notRun', scenariosTried: 0 });
    show(v);
    expect(screen.getByText('Not run')).toBeTruthy();
    expect(screen.getByText('This rule could not be checked.')).toBeTruthy();
  });

  it('keeps the status label of a Broken result that has no detail', () => {
    show(view({ ...base, status: 'broken', scenariosTried: 3 }));
    expect(screen.getByText('Broken')).toBeTruthy();
    expect(screen.queryByText('Holds')).toBeNull();
  });
});

describe('RuleResultView: no claim of a pass', () => {
  const results: (RuleResult | null)[] = [
    null,
    { ...base, status: 'holds', scenariosTried: 4 },
    brokenResult('noNarrowing'),
    { ...base, status: 'cantTest', scenariosTried: 0 },
    { ...base, status: 'notRun', scenariosTried: 0 },
  ];

  it('has no element that says "passed" or "verified"', () => {
    for (const r of results) {
      const c = show(view(r));
      const text = (c.textContent ?? '').toLowerCase();
      expect(text).not.toContain('passed');
      expect(text).not.toContain('verified');
      cleanup();
    }
  });

  it('renders exactly the text the view holds, with nothing added', () => {
    const v = view({ ...base, status: 'holds', scenariosTried: 4 });
    const c = show(v);
    expect(c.textContent).toBe(`${v.sentence ?? ''}${v.statusLabel}${v.summary ?? ''}`);
  });
});

describe('RuleResultView: notes', () => {
  it.each(['noNarrowing', 'capRanOut', 'pairNotNarrowed'] as const)(
    'puts the %s note beside the Breaking_Input',
    (note) => {
      const v = view(brokenResult(note));
      const c = show(v);
      const block = c.querySelector('.rule-breaking-input');
      expect(block).not.toBeNull();
      const scoped = within(block as HTMLElement);
      expect(scoped.getByText(NOT_NARROWED_TEXT[note])).toBeTruthy();
      expect(v.broken?.inputs.length).toBeGreaterThan(0);
      for (const line of v.broken?.inputs ?? []) expect(scoped.getByText(line)).toBeTruthy();
    },
  );

  it('shows no narrowing note when the result has none', () => {
    const c = show(view(brokenResult()));
    expect(c.querySelector('.rule-narrowing-note')).toBeNull();
  });

  it('renders a Lookup_Warning note beside the status', () => {
    const warning = lookupWarningFinding(E12, '=VLOOKUP(1,A:B,2)', ['VLOOKUP']);
    const c = show(view({ ...base, status: 'holds', scenariosTried: 4 }, [warning]));
    const line = c.querySelector('.rule-status-line');
    expect(line).not.toBeNull();
    const scoped = within(line as HTMLElement);
    expect(scoped.getByText('Holds')).toBeTruthy();
    expect(scoped.getByText(`Sheet1!E12: ${warning.message}`)).toBeTruthy();
  });
});
