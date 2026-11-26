import { describe, expect, it } from 'vitest';
import { cannotTestFinding, lookupWarningFinding } from '../../model/findings';
import { noNumberFormats } from '../number/source';
import type { ResolvedBinding, ResolvedCell, Rule, RuleResult, RuleSpec } from '../types';
import { buildRuleView } from './ruleView';

// PR #50 review round 1. Each case is worked by hand from Requirements 13, 14 and 16.3.

const cell = (address: string): ResolvedCell => ({ sheet: 'Sheet1', address });
const ruleOf = (spec: RuleSpec): Rule => ({ id: 1, revision: 0, spec });
const result = (partial: Partial<RuleResult> & Pick<RuleResult, 'status'>): RuleResult => ({
  ruleId: 1,
  revision: 0,
  scenariosTried: 0,
  ...partial,
});
const warning = (address: string) => lookupWarningFinding(cell(address), '=VLOOKUP(1,A:B,2)', ['VLOOKUP']);
const MESSAGE = 'The result of this VLOOKUP lookup depends on the order of the data, so a person should check it.';
const missingProbe = result({
  status: 'notRun',
  notRun: { issues: [{ parameter: 'input', subject: 'Sheet1!A1', reasons: ['probe_range_missing'] }] },
});

describe('PR #50 review round 1, blocking 1: a failed binding keeps the notes of its watched cells', () => {
  it('notes a warning on the watched cell of a Direction rule whose input has no probe range', () => {
    const spec: RuleSpec = {
      kind: 'direction',
      input: { cell: { sheet: 'Sheet1', address: 'A1' } },
      watched: { sheet: 'sheet1', address: 'e12' },
    };
    const view = buildRuleView(ruleOf(spec), missingProbe, undefined, [warning('A1'), warning('E12')], noNumberFormats);
    expect(view.status).toBe('notRun');
    expect(view.notes).toEqual([`Sheet1!E12: ${MESSAGE}`]);
  });

  it('notes warnings on the Total_Cell and a Row_Cell of a Totals rule, and none elsewhere', () => {
    const spec: RuleSpec = {
      kind: 'totals',
      total: { sheet: 'Sheet1', address: 'B9' },
      rows: [{ sheet: 'Sheet1', range: 'B2:B4' }],
      inputs: [{ target: { sheet: 'Sheet1', range: 'A2' } }],
    };
    const findings = [warning('B3'), warning('B5'), warning('B9')];
    const view = buildRuleView(ruleOf(spec), missingProbe, undefined, findings, noNumberFormats);
    expect(view.notes).toEqual([`Sheet1!B3: ${MESSAGE}`, `Sheet1!B9: ${MESSAGE}`]);
  });
});

describe('PR #50 review round 1, should fix 3: the view never changes the status the Check gave', () => {
  it('keeps Broken for a broken result with no detail, and never reads it as holding', () => {
    const view = buildRuleView(ruleOf({
      kind: 'direction',
      input: { cell: { sheet: 'Sheet1', address: 'A1' } },
      watched: { sheet: 'Sheet1', address: 'E12' },
    }), result({ status: 'broken' }), undefined, [], noNumberFormats);
    expect(view.status).toBe('broken');
    expect(view.statusLabel).toBe('Broken');
    expect(view.broken).toBeNull();
    expect(view.summary).toBeNull();
  });
});

describe('PR #50 review round 1, should fix 6: view cases that pin what they name', () => {
  const bounds: ResolvedBinding = {
    kind: 'bounds',
    inputs: [
      { cell: cell('A1'), load: 10, probe: { min: 0, max: 100, resolution: 1 } },
      { cell: cell('A2'), load: 20, probe: { min: 0, max: 100, resolution: 1 } },
    ],
    watched: cell('E12'),
    lower: 0,
    upper: 5,
  };
  const boundsSpec: RuleSpec = {
    kind: 'bounds',
    inputs: [{ target: { sheet: 'Sheet1', range: 'A1:A2' } }],
    watched: { sheet: 'Sheet1', address: 'E12' },
    lower: 0,
    upper: 5,
  };

  it('shows both load values of a break in the Baseline_Run, the one scenario tried', () => {
    const view = buildRuleView(ruleOf(boundsSpec), result({
      status: 'broken',
      scenariosTried: 1,
      broken: {
        cell: cell('E12'),
        inputs: [{ cell: cell('A1'), value: 10 }, { cell: cell('A2'), value: 20 }],
        expected: { kind: 'between', lower: 0, upper: 5 },
        actual: { kind: 'number', value: 30 },
        note: 'noNarrowing',
      },
    }), bounds, [], noNumberFormats);
    expect(view.broken?.inputs).toEqual(['Sheet1!A1 set to 10.00', 'Sheet1!A2 set to 20.00']);
    expect(view.broken?.narrowingNote).toBe('No narrowing was performed.');
  });

  it('writes an actual error value as its code', () => {
    const view = buildRuleView(ruleOf(boundsSpec), result({
      status: 'broken',
      scenariosTried: 3,
      broken: {
        cell: cell('E12'),
        inputs: [{ cell: cell('A1'), value: 10 }],
        expected: { kind: 'aNumber' },
        actual: { kind: 'error', code: '#DIV/0!' },
      },
    }), bounds, [], noNumberFormats);
    expect(view.broken?.actual).toBe('#DIV/0!');
  });

  it("matches a Finding's reason by value and writes the exact texts", () => {
    const view = buildRuleView(ruleOf(boundsSpec), result({
      status: 'cantTest',
      cantTest: { cells: [{ cell: cell('E12'), reasons: [{ type: 'unparsable' }, { type: 'oneCellLookup' }] }, { cell: cell('A2'), reasons: [{ type: 'arrayFormula' }] }] },
    }), bounds, [
      cannotTestFinding(cell('E12'), '=1+', { type: 'unparsable' }),
      cannotTestFinding(cell('E12'), '=1+', { type: 'oneCellLookup' }),
    ], noNumberFormats);
    expect(view.statusLabel).toBe("Can't test");
    expect(view.summary).toBe('This rule was not checked.');
    expect(view.cantTest).toEqual([
      {
        cell: 'Sheet1!E12',
        reasons: [
          'This cell has a formula that Coldspot cannot read, so it cannot be tested.',
          "Coldspot's formula engine can't calculate this lookup, so this cell is not tested.",
        ],
      },
      { cell: 'Sheet1!A2', reasons: ['This cell cannot be tested.'] },
    ]);
  });
});

describe('PR #50 review round 2', () => {
  it('blocking 1: notes a warning inside a Row_Cell range of more than 1,000 cells', () => {
    const spec: RuleSpec = {
      kind: 'totals',
      total: { sheet: 'Sheet1', address: 'D1' },
      rows: [{ sheet: 'Sheet1', range: 'B1:B1001' }, { sheet: 'Sheet1', range: 'B4:B2' }],
      inputs: [{ target: { sheet: 'Sheet1', range: 'A2' } }],
    };
    const findings = [warning('B500'), warning('C500'), warning('B1002')];
    const view = buildRuleView(ruleOf(spec), missingProbe, undefined, findings, noNumberFormats);
    expect(view.notes).toEqual([`Sheet1!B500: ${MESSAGE}`]);
  });

  it('reads a range written as the Watched_Cell as no cell', () => {
    const spec: RuleSpec = {
      kind: 'direction',
      input: { cell: { sheet: 'Sheet1', address: 'A1' } },
      watched: { sheet: 'Sheet1', address: 'E1:E20' },
    };
    const view = buildRuleView(ruleOf(spec), missingProbe, undefined, [warning('E12')], noNumberFormats);
    expect(view.notes).toEqual([]);
  });

  it("should fix 1: a Can't test result with no detail still states the rule was not checked", () => {
    const view = buildRuleView(ruleOf({
      kind: 'direction',
      input: { cell: { sheet: 'Sheet1', address: 'A1' } },
      watched: { sheet: 'Sheet1', address: 'E12' },
    }), result({ status: 'cantTest' }), undefined, [], noNumberFormats);
    expect(view.status).toBe('cantTest');
    expect(view.summary).toBe('This rule was not checked.');
    expect(view.cantTest).toBeNull();
  });
});
