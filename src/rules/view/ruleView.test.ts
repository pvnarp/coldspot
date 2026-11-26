import { describe, expect, it } from 'vitest';
import {
  cannotTestFinding,
  lookupWarningFinding,
  type CannotTestReason,
  type Finding,
} from '../../model/findings';
import { noNumberFormats, type NumberFormatSource } from '../number/source';
import {
  NOT_NARROWED_TEXT,
  type BrokenDetail,
  type ResolvedBinding,
  type ResolvedCell,
  type Rule,
  type RuleResult,
} from '../types';
import {
  CANT_TEST_LABEL,
  CANT_TEST_STATEMENT,
  CELL_NOT_TESTABLE_TEXT,
  NOT_CHECKED_YET,
  NOT_PROOF_SENTENCE,
  NOT_RUN_FALLBACK_TEXT,
  buildRuleView,
  holdsSentence,
} from './ruleView';

const A1: ResolvedCell = { sheet: 'Sheet1', address: 'A1' };
const B2: ResolvedCell = { sheet: 'Sheet1', address: 'B2' };
const C3: ResolvedCell = { sheet: 'Sheet1', address: 'C3' };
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

const directionBinding: ResolvedBinding = {
  kind: 'direction',
  input: { cell: A1, load: 10, probe: { min: 0, max: 100, resolution: 1 } },
  watched: E12,
};

const totalsBinding: ResolvedBinding = {
  kind: 'totals',
  total: E12,
  rows: [B2, C3],
  inputs: [{ cell: A1, load: 10, probe: { min: 0, max: 100, resolution: 1 } }],
};

function result(partial: Partial<RuleResult> & Pick<RuleResult, 'status'>): RuleResult {
  return { ruleId: 1, revision: 0, scenariosTried: 0, ...partial };
}

function broken(detail: Partial<BrokenDetail>): RuleResult {
  return result({
    status: 'broken',
    scenariosTried: 5,
    broken: {
      cell: E12,
      inputs: [{ cell: A1, value: 5 }],
      expected: { kind: 'aNumber' },
      actual: { kind: 'number', value: 1 },
      ...detail,
    },
  });
}

const build = (
  r: RuleResult | null,
  binding: ResolvedBinding | undefined = directionBinding,
  findings: readonly Finding[] = [],
  fmt: NumberFormatSource = noNumberFormats,
): ReturnType<typeof buildRuleView> => buildRuleView(rule, r, binding, findings, fmt);

describe('buildRuleView: no result', () => {
  it('shows Not checked yet with no status', () => {
    const view = build(null);
    expect(view.status).toBeNull();
    expect(view.statusLabel).toBe(NOT_CHECKED_YET);
    expect(view.sentence).toBe('Sheet1!E12 should never go down when Sheet1!A1 goes up.');
    expect(view.summary).toBeNull();
    expect(view.broken).toBeNull();
  });

  it('treats a result of another revision as not checked yet', () => {
    const view = build(result({ status: 'holds', revision: 3, scenariosTried: 9 }));
    expect(view.status).toBeNull();
    expect(view.summary).toBeNull();
  });

  it('has no sentence when the binding did not resolve', () => {
    // Called directly: the `build` helper turns an undefined binding into its default one.
    expect(buildRuleView(rule, null, undefined, [], noNumberFormats).sentence).toBeNull();
  });
});

describe('buildRuleView: Holds', () => {
  it('writes the exact sentence for 2,001 scenarios', () => {
    const view = build(result({ status: 'holds', scenariosTried: 2001 }));
    expect(view.status).toBe('holds');
    expect(view.summary).toBe(
      'Holds. Coldspot tried 2,001 scenarios and found no break of this rule. This is a test of those scenarios, not a proof. Other inputs were not tried.',
    );
  });

  it('writes "scenario" for 1', () => {
    expect(holdsSentence(1)).toBe(
      'Holds. Coldspot tried 1 scenario and found no break of this rule. This is a test of those scenarios, not a proof. Other inputs were not tried.',
    );
  });
});

describe('buildRuleView: Broken', () => {
  it('writes set-to inputs, the cell, expected and actual, and the not-a-proof sentence', () => {
    const view = build(
      broken({
        inputs: [
          { cell: A1, value: 1234.5 },
          { cell: B2, value: 'x' },
          { cell: C3, value: true },
        ],
        expected: { kind: 'observed', value: { kind: 'number', value: 100 } },
        actual: { kind: 'number', value: 90.125 },
      }),
    );
    expect(view.status).toBe('broken');
    expect(view.broken).toEqual({
      cell: 'Sheet1!E12',
      inputs: ['Sheet1!A1 set to 1,234.50', 'Sheet1!B2 set to x', 'Sheet1!C3 set to TRUE'],
      expected: '100.00',
      actual: '90.125',
      notAProof: NOT_PROOF_SENTENCE,
      narrowingNote: null,
    });
    expect(NOT_PROOF_SENTENCE).toBe(
      'This is the smallest breaking input Coldspot found among the scenarios and the range it tried. It is not a proof that nothing smaller breaks.',
    );
  });

  it('writes a Direction pair as raised to, with "not below"', () => {
    const view = build(
      broken({
        pair: { from: 100000, raised: 100001 },
        inputs: [{ cell: A1, value: 100001 }],
        expected: { kind: 'notBelow', value: 5000 },
        actual: { kind: 'number', value: 4000 },
      }),
    );
    expect(view.broken?.inputs).toEqual(['Sheet1!A1 raised to 100,001.00 (from 100,000.00)']);
    expect(view.broken?.expected).toBe('not below 5,000.00');
    expect(view.broken?.actual).toBe('4,000.00');
  });

  it('writes "a number", "between" and a sum', () => {
    expect(build(broken({ expected: { kind: 'aNumber' } })).broken?.expected).toBe('a number');
    expect(
      build(broken({ expected: { kind: 'between', lower: 0, upper: 1000 } })).broken?.expected,
    ).toBe('between 0.00 and 1,000.00');
    expect(
      build(broken({ expected: { kind: 'sum', value: 12.5 } }), totalsBinding).broken?.expected,
    ).toBe('12.50');
  });

  it('writes not calculable with the first bad row cell and its value', () => {
    const view = build(
      broken({
        expected: { kind: 'notCalculable', cell: B2, got: { kind: 'error', code: '#DIV/0!' } },
      }),
      totalsBinding,
    );
    expect(view.broken?.expected).toBe('not calculable because Sheet1!B2 gives #DIV/0!');
  });

  it('writes error, text and empty actual values as Requirement 2 criterion 12 says', () => {
    expect(build(broken({ actual: { kind: 'text', value: 'abc' } })).broken?.actual).toBe('abc');
    expect(build(broken({ actual: { kind: 'empty' } })).broken?.actual).toBe('empty');
    expect(build(broken({ actual: { kind: 'boolean', value: false } })).broken?.actual).toBe(
      'FALSE',
    );
  });

  it('writes each of the three Not_Narrowed_Notes exactly', () => {
    expect(build(broken({ note: 'noNarrowing' })).broken?.narrowingNote).toBe(
      'No narrowing was performed.',
    );
    expect(build(broken({ note: 'capRanOut' })).broken?.narrowingNote).toBe(
      'Narrowing stopped before it finished. The limit on narrowing scenarios was used up.',
    );
    expect(build(broken({ note: 'pairNotNarrowed' })).broken?.narrowingNote).toBe(
      'The pair was not narrowed to neighbouring values.',
    );
    expect(NOT_NARROWED_TEXT.pairNotNarrowed).toBe(
      'The pair was not narrowed to neighbouring values.',
    );
  });

  it('uses the format of each value own cell', () => {
    const fmt: NumberFormatSource = {
      formatOf: (_sheet, address) => (address === 'A1' ? '0.0%' : address === 'E12' ? '"$"#,##0' : undefined),
    };
    // Code strings above are the supported forms: a percent suffix and a quoted prefix.
    const view = build(
      broken({
        inputs: [{ cell: A1, value: 0.5 }],
        expected: { kind: 'observed', value: { kind: 'number', value: 1234.4 } },
        actual: { kind: 'number', value: 1234.6 },
      }),
      directionBinding,
      [],
      fmt,
    );
    expect(view.broken?.inputs).toEqual(['Sheet1!A1 set to 50.0%']);
    expect(view.broken?.expected).toBe('$1,234');
    expect(view.broken?.actual).toBe('$1,235');
  });

  it('shows the load values given as inputs by a Baseline_Run break', () => {
    const view = build(
      broken({
        inputs: [
          { cell: A1, value: 10 },
          { cell: B2, value: 20 },
        ],
      }),
    );
    expect(view.broken?.inputs).toEqual(['Sheet1!A1 set to 10.00', 'Sheet1!B2 set to 20.00']);
  });
});

describe("buildRuleView: Can't test", () => {
  const reasonA: CannotTestReason = { type: 'volatile', functions: ['NOW'] };
  const reasonB: CannotTestReason = { type: 'oneCellLookup' };
  const cant = result({
    status: 'cantTest',
    cantTest: {
      cells: [
        { cell: E12, reasons: [reasonA, reasonB] },
        { cell: B2, reasons: [{ type: 'arrayFormula' }] },
      ],
    },
  });

  it('labels it, states the rule was not checked, and lists cells with every reason', () => {
    const findings = [
      cannotTestFinding(E12, '=NOW()', reasonA),
      cannotTestFinding(E12, '=NOW()', reasonB),
    ];
    const view = build(cant, totalsBinding, findings);
    expect(view.status).toBe('cantTest');
    expect(view.statusLabel).toBe(CANT_TEST_LABEL);
    expect(CANT_TEST_LABEL).toBe("Can't test");
    expect(view.summary).toBe(CANT_TEST_STATEMENT);
    expect(view.cantTest).toEqual([
      { cell: 'Sheet1!E12', reasons: [findings[0]?.message, findings[1]?.message] },
      { cell: 'Sheet1!B2', reasons: [CELL_NOT_TESTABLE_TEXT] },
    ]);
  });

  it('does not take a Finding whose reason differs', () => {
    const other = cannotTestFinding(E12, '=NOW()', { type: 'volatile', functions: ['RAND'] });
    const view = build(cant, totalsBinding, [other]);
    expect(view.cantTest?.[0]?.reasons).toEqual([CELL_NOT_TESTABLE_TEXT, CELL_NOT_TESTABLE_TEXT]);
  });
});

describe('buildRuleView: Not_Run', () => {
  it('lists two binding issues in plain words', () => {
    const view = build(
      result({
        status: 'notRun',
        notRun: {
          issues: [
            { parameter: 'watched', subject: 'Sheet1!Z9', reasons: ['empty_cell'] },
            { parameter: 'input', subject: 'Q', reasons: ['invalid_address'] },
          ],
        },
      }),
      undefined,
    );
    expect(view.status).toBe('notRun');
    expect(view.notRun).toEqual([
      'watched: Sheet1!Z9 is empty.',
      'input: Q is not written as one cell such as B2, or as a range such as B2:C3 where a range is accepted.',
    ]);
    expect(view.summary).toBeNull();
  });

  it('lists the lines of a rejection', () => {
    const view = build(result({ status: 'notRun', notRun: { rejection: { code: 'no_workbook' } } }));
    expect(view.notRun).toEqual(['No workbook is loaded.']);
  });

  it('falls back for an internal failure', () => {
    const view = build(result({ status: 'notRun', notRun: { internal: true } }));
    expect(view.notRun).toEqual([NOT_RUN_FALLBACK_TEXT]);
    expect(NOT_RUN_FALLBACK_TEXT).toBe('This rule could not be checked.');
  });

  it('never shows a broken result with no detail as holding', () => {
    const view = build(result({ status: 'broken' }));
    // The view keeps the status the Check gave (PR #50 review round 1, should fix 3).
    expect(view.status).toBe('broken');
    expect(view.summary).toBeNull();
  });
});

describe('buildRuleView: Lookup_Warning notes', () => {
  const warning = lookupWarningFinding(E12, '=VLOOKUP(1,A:B,2)', ['VLOOKUP']);
  const elsewhere = lookupWarningFinding(A1, '=VLOOKUP(1,A:B,2)', ['VLOOKUP']);

  it('adds one note beside Holds and leaves the status unchanged', () => {
    const held = result({ status: 'holds', scenariosTried: 4 });
    const plain = build(held);
    const noted = build(held, directionBinding, [elsewhere, warning]);
    expect(noted.notes).toEqual([`Sheet1!E12: ${warning.message}`]);
    expect(plain.notes).toEqual([]);
    expect({ ...noted, notes: [] }).toEqual(plain);
  });

  it('notes a warning on a row cell of a Totals rule', () => {
    const rowWarning = lookupWarningFinding(B2, '=VLOOKUP(1,A:B,2)', ['VLOOKUP']);
    const view = build(result({ status: 'holds', scenariosTried: 2 }), totalsBinding, [rowWarning]);
    expect(view.notes).toEqual([`Sheet1!B2: ${rowWarning.message}`]);
  });
});
