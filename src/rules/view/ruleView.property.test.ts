/**
 * Feature: rules-check, Property 28: Result views are exact
 * Validates: Requirements 11.7, 12.10, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.9, 13.10,
 * 13.11, 14.1, 14.2, 19.7, 2.15, 2.16
 *
 * Generator: results of every status (Holds with a count, Broken in every expected-value form with
 * set-to inputs or a Direction pair, any actual value and any note, Can't test with cells and
 * reasons, Not_Run with issues or the internal mark), plus no result and a result of another
 * revision, over a format source that gives each cell one of five format codes.
 * Oracle: `expectedView` below, a text builder written separately from `buildRuleView`. It does not
 * import the view's text helpers or the number display code. Numbers in this test are whole numbers
 * so the oracle can write each format code with plain string work (grouping, sign, percent).
 * Limits: the Rule_Sentence is checked by Property 1 and not here; Not_Run issue lines are checked
 * for their count and for naming the item, not word for word, because their wording belongs to
 * the reason table; a rejection (`describeRejection`) is not generated. The `got` value of a
 * "not calculable" expected value is written in the Watched_Cell format, as the view does (the
 * design text names only the expected and actual values for that format). Shrinks to the smallest
 * result that differs.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  cannotTestFinding,
  type CannotTestReason,
  type ErrorCode,
  type Finding,
} from '../../model/findings';
import type { NumberFormatSource } from '../number/source';
import type {
  BindingIssue,
  BrokenDetail,
  ExpectedValue,
  NotNarrowedNote,
  Observed,
  ResolvedBinding,
  ResolvedCell,
  Rule,
  RuleResult,
  RuleStatus,
  Slot,
} from '../types';
import { buildRuleView, type RuleView } from './ruleView';

const NOTE_TEXT: Record<NotNarrowedNote, string> = {
  noNarrowing: 'No narrowing was performed.',
  capRanOut:
    'Narrowing stopped before it finished. The limit on narrowing scenarios was used up.',
  pairNotNarrowed: 'The pair was not narrowed to neighbouring values.',
};

const NOT_PROOF =
  'This is the smallest breaking input Coldspot found among the scenarios and the range it tried. It is not a proof that nothing smaller breaks.';

// ---- Oracle ----

function group(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** A whole number written in one of the five format codes the generator uses. */
function numberText(n: number, code: string | undefined): string {
  const sign = n < 0 ? '-' : '';
  const abs = String(Math.abs(n));
  switch (code) {
    case undefined:
      return `${sign}${group(abs)}.00`;
    case '0':
      return `${sign}${abs}`;
    case '$#,##0.00':
      return `${sign}$${group(abs)}.00`;
    case '0.0%':
      return `${sign}${abs}00.0%`.replace(/^(-?)0+(?=\d)/, '$1');
    case '"EUR "0.00':
      return `${sign}EUR ${abs}.00`;
    default:
      throw new Error('unknown code in the test');
  }
}

function valueText(o: Observed, code: string | undefined): string {
  switch (o.kind) {
    case 'number':
      return numberText(o.value, code);
    case 'text':
      return o.value;
    case 'boolean':
      return o.value ? 'TRUE' : 'FALSE';
    case 'empty':
      return 'empty';
    case 'error':
      return o.code;
  }
}

function label(c: ResolvedCell): string {
  return `${c.sheet}!${c.address}`;
}

function slotText(s: Slot, code: string | undefined): string {
  if (typeof s === 'number') return numberText(s, code);
  if (typeof s === 'boolean') return s ? 'TRUE' : 'FALSE';
  return s;
}

function expectedText(e: ExpectedValue, code: string | undefined): string {
  switch (e.kind) {
    case 'observed':
      return valueText(e.value, code);
    case 'notBelow':
      return `not below ${numberText(e.value, code)}`;
    case 'aNumber':
      return 'a number';
    case 'between':
      return `between ${numberText(e.lower, code)} and ${numberText(e.upper, code)}`;
    case 'sum':
      return numberText(e.value, code);
    case 'notCalculable':
      return `not calculable because ${label(e.cell)} gives ${valueText(e.got, code)}`;
  }
}

interface Expected {
  status: RuleStatus | null;
  statusLabel: string;
  summary: string | null;
  broken: {
    cell: string;
    inputs: string[];
    expected: string;
    actual: string;
    note: string | null;
  } | null;
  cantTest: { cell: string; reasons: string[] }[] | null;
}

function expectedView(
  rule: Rule,
  result: RuleResult | null,
  findings: readonly Finding[],
  formats: Map<string, string>,
): Expected {
  const none: Expected = {
    status: null,
    statusLabel: 'Not checked yet',
    summary: null,
    broken: null,
    cantTest: null,
  };
  if (result === null || result.ruleId !== rule.id || result.revision !== rule.revision) {
    return none;
  }
  const codeOf = (c: ResolvedCell): string | undefined => formats.get(label(c));
  switch (result.status) {
    case 'holds': {
      const n = result.scenariosTried;
      const word = n === 1 ? 'scenario' : 'scenarios';
      return {
        ...none,
        status: 'holds',
        statusLabel: 'Holds',
        summary: `Holds. Coldspot tried ${group(String(n))} ${word} and found no break of this rule. This is a test of those scenarios, not a proof. Other inputs were not tried.`,
      };
    }
    case 'broken': {
      const d = result.broken as BrokenDetail;
      const watched = codeOf(d.cell);
      const first = d.inputs[0];
      const inputs =
        d.pair !== undefined && first !== undefined
          ? [
              `${label(first.cell)} raised to ${numberText(d.pair.raised, codeOf(first.cell))} (from ${numberText(d.pair.from, codeOf(first.cell))})`,
            ]
          : d.inputs.map((i) => `${label(i.cell)} set to ${slotText(i.value, codeOf(i.cell))}`);
      return {
        ...none,
        status: 'broken',
        statusLabel: 'Broken',
        broken: {
          cell: label(d.cell),
          inputs,
          expected: expectedText(d.expected, watched),
          actual: valueText(d.actual, watched),
          note: d.note === undefined ? null : NOTE_TEXT[d.note],
        },
      };
    }
    case 'cantTest': {
      const detail = result.cantTest;
      return {
        ...none,
        status: 'cantTest',
        statusLabel: "Can't test",
        summary: 'This rule was not checked.',
        cantTest: (detail?.cells ?? []).map((entry) => ({
          cell: label(entry.cell),
          reasons: entry.reasons.map((reason) => {
            const hit = findings.find(
              (f) =>
                f.kind === 'cannotTest' &&
                label(f.cell) === label(entry.cell) &&
                f.reason.type === reason.type,
            );
            return hit === undefined ? 'This cell cannot be tested.' : hit.message;
          }),
        })),
      };
    }
    case 'notRun':
      return { ...none, status: 'notRun', statusLabel: 'Not run' };
  }
}

// ---- Generators ----

const SHEETS = ['Sheet1', 'Data'] as const;
const ADDRESSES = ['A1', 'B2', 'C3', 'E12'] as const;
const CODES: (string | undefined)[] = [undefined, '0', '$#,##0.00', '0.0%', '"EUR "0.00'];

const arbCell: fc.Arbitrary<ResolvedCell> = fc.record({
  sheet: fc.constantFrom(...SHEETS),
  address: fc.constantFrom(...ADDRESSES),
});

const arbWhole: fc.Arbitrary<number> = fc.integer({ min: -2_000_000, max: 2_000_000 });

const ERROR_CODES: ErrorCode[] = ['#DIV/0!', '#N/A', '#VALUE!', '#REF!'];

const arbObserved: fc.Arbitrary<Observed> = fc.oneof(
  arbWhole.map((value): Observed => ({ kind: 'number', value })),
  fc.constantFrom('abc', 'Yes', '').map((value): Observed => ({ kind: 'text', value })),
  fc.boolean().map((value): Observed => ({ kind: 'boolean', value })),
  fc.constant<Observed>({ kind: 'empty' }),
  fc.constantFrom(...ERROR_CODES).map((code): Observed => ({ kind: 'error', code })),
);

const arbExpected: fc.Arbitrary<ExpectedValue> = fc.oneof(
  arbObserved.map((value): ExpectedValue => ({ kind: 'observed', value })),
  arbWhole.map((value): ExpectedValue => ({ kind: 'notBelow', value })),
  fc.constant<ExpectedValue>({ kind: 'aNumber' }),
  fc
    .tuple(arbWhole, arbWhole)
    .map(([lower, upper]): ExpectedValue => ({ kind: 'between', lower, upper })),
  arbWhole.map((value): ExpectedValue => ({ kind: 'sum', value })),
  fc
    .tuple(arbCell, arbObserved)
    .map(([cell, got]): ExpectedValue => ({ kind: 'notCalculable', cell, got })),
);

const arbSlot: fc.Arbitrary<Slot> = fc.oneof(
  arbWhole,
  fc.constantFrom('abc', 'Yes'),
  fc.boolean(),
);

const arbNote: fc.Arbitrary<NotNarrowedNote | undefined> = fc.constantFrom(
  undefined,
  'noNarrowing',
  'capRanOut',
  'pairNotNarrowed',
);

const arbBroken: fc.Arbitrary<BrokenDetail> = fc
  .record({
    cell: arbCell,
    inputs: fc.array(fc.record({ cell: arbCell, value: arbSlot }), { minLength: 1, maxLength: 3 }),
    pair: fc.option(fc.record({ from: arbWhole, raised: arbWhole }), { nil: undefined }),
    expected: arbExpected,
    actual: arbObserved,
    note: arbNote,
  })
  .map(({ pair, note, ...rest }): BrokenDetail => {
    const detail: BrokenDetail = { ...rest };
    if (pair !== undefined) detail.pair = pair;
    if (note !== undefined) detail.note = note;
    return detail;
  });

const REASONS: CannotTestReason[] = [{ type: 'unparsable' }, { type: 'oneCellLookup' }];

const arbCantTest: fc.Arbitrary<{ cell: ResolvedCell; reasons: CannotTestReason[] }[]> = fc.array(
  fc.record({
    cell: arbCell,
    reasons: fc.subarray(REASONS, { minLength: 1 }),
  }),
  { minLength: 1, maxLength: 3 },
);

const arbIssue: fc.Arbitrary<BindingIssue> = fc.record({
  parameter: fc.constantFrom('watched', 'input'),
  subject: fc.constantFrom('Zed9', 'Sheet1!B2', 'Q7'),
  reasons: fc.constantFrom<BindingIssue['reasons']>(['unknown_sheet'], ['empty_cell', 'formula_cell']),
});

const arbResult: fc.Arbitrary<RuleResult> = fc.oneof(
  fc
    .integer({ min: 0, max: 5_000_000 })
    .map((scenariosTried): RuleResult => ({ ruleId: 1, revision: 0, status: 'holds', scenariosTried })),
  fc.tuple(arbBroken, fc.nat(100)).map(
    ([broken, scenariosTried]): RuleResult => ({
      ruleId: 1,
      revision: 0,
      status: 'broken',
      scenariosTried,
      broken,
    }),
  ),
  arbCantTest.map(
    (cells): RuleResult => ({
      ruleId: 1,
      revision: 0,
      status: 'cantTest',
      scenariosTried: 1,
      cantTest: { cells },
    }),
  ),
  fc.array(arbIssue, { minLength: 1, maxLength: 3 }).map(
    (issues): RuleResult => ({
      ruleId: 1,
      revision: 0,
      status: 'notRun',
      scenariosTried: 0,
      notRun: { issues },
    }),
  ),
  fc.constant<RuleResult>({
    ruleId: 1,
    revision: 0,
    status: 'notRun',
    scenariosTried: 0,
    notRun: { internal: true },
  }),
);

/** A result, none, or a result of another revision. */
const arbShown: fc.Arbitrary<RuleResult | null> = fc.oneof(
  { weight: 8, arbitrary: arbResult },
  { weight: 1, arbitrary: fc.constant<RuleResult | null>(null) },
  {
    weight: 1,
    arbitrary: arbResult.map((r): RuleResult => ({ ...r, revision: 7 })),
  },
);

const arbFormats: fc.Arbitrary<Map<string, string>> = fc
  .array(
    fc.tuple(arbCell, fc.constantFrom(...CODES)),
    { maxLength: 8 },
  )
  .map((pairs) => {
    const map = new Map<string, string>();
    for (const [cell, code] of pairs) {
      if (code === undefined) map.delete(label(cell));
      else map.set(label(cell), code);
    }
    return map;
  });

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
  input: {
    cell: { sheet: 'Sheet1', address: 'A1' },
    load: 10,
    probe: { min: 0, max: 100, resolution: 1 },
  },
  watched: { sheet: 'Sheet1', address: 'E12' },
};

function findingsFor(result: RuleResult | null): Finding[] {
  // Every other generated cannot-test cell gets a finding with its own message, so both the
  // matching-finding text and the fallback text are produced.
  const cells = result?.cantTest?.cells ?? [];
  const out: Finding[] = [];
  cells.forEach((entry, index) => {
    if (index % 2 === 0) {
      for (const reason of entry.reasons) {
        out.push(cannotTestFinding(entry.cell, '=1', reason));
      }
    }
  });
  return out;
}

describe('Feature: rules-check, Property 28: Result views are exact', () => {
  it('writes each view exactly as the separate text builder does', () => {
    fc.assert(
      fc.property(arbShown, arbFormats, (result, formats) => {
        const fmt: NumberFormatSource = { formatOf: (s, a) => formats.get(`${s}!${a}`) };
        const findings = findingsFor(result);
        const view: RuleView = buildRuleView(rule, result, binding, findings, fmt);
        const want = expectedView(rule, result, findings, formats);

        expect(view.status).toBe(want.status);
        expect(view.statusLabel).toBe(want.statusLabel);
        expect(view.summary).toBe(want.summary);

        if (want.broken === null) {
          expect(view.broken).toBeNull();
        } else {
          expect(view.broken).not.toBeNull();
          expect(view.broken?.cell).toBe(want.broken.cell);
          expect(view.broken?.inputs).toEqual(want.broken.inputs);
          expect(view.broken?.expected).toBe(want.broken.expected);
          expect(view.broken?.actual).toBe(want.broken.actual);
          expect(view.broken?.notAProof).toBe(NOT_PROOF);
          expect(view.broken?.narrowingNote).toBe(want.broken.note);
        }

        if (want.cantTest === null) {
          expect(view.cantTest).toBeNull();
        } else {
          expect(view.cantTest).toEqual(want.cantTest);
        }

        if (result?.status === 'notRun' && want.status === 'notRun') {
          const issues = result.notRun?.issues;
          if (issues !== undefined) {
            expect(view.notRun).toHaveLength(issues.length);
            issues.forEach((issue, i) => {
              expect(view.notRun?.[i]).toContain(issue.subject);
            });
          } else {
            expect(view.notRun).toEqual(['This rule could not be checked.']);
          }
        } else {
          expect(view.notRun).toBeNull();
        }

        // A result states only what was tried: a Not_Run, Broken or Can't test rule never reads
        // as holding, and only a Holds result carries the Holds sentence.
        if (want.status !== 'holds') {
          expect(view.summary === null || !view.summary.startsWith('Holds.')).toBe(true);
          expect(view.statusLabel).not.toBe('Holds');
        }
      }),
      { numRuns: 300 },
    );
  });
});
