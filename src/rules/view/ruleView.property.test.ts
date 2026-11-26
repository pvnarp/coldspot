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
 * Limits: the Rule_Sentence wording is checked by Property 1; here it is checked for Direction,
 * Bounds and Totals bindings and a binding that did not resolve, so the view's sentence is wired
 * and uses the format source. The `got` value of a "not calculable" expected value is written in
 * the Watched_Cell format, as the view does (the design text names only the expected and actual
 * values for that format). Shrinks to the smallest result that differs.
 *
 * PR #64 review round 1, blocking 6: the expected view is computed before the view is built, from
 * a copy, and the result, binding and Findings are deep-frozen while the view is built twice, so a
 * view that changes its input in place fails.
 * PR #64 review round 1, should fix 3: Not_Run lines are checked word for word against a separate
 * table, for binding issues and for scenario rejections; cannot-test reasons carry payloads (two
 * `upstream` reasons on one cell naming different cells, function lists), the Findings hold decoys
 * of the same reason type with another payload or on another cell, and the oracle matches a
 * Finding by deep equality of cell and reason; the binding is Direction, Bounds, Totals or none;
 * a Bounds break in the Baseline_Run must show the load values of its inputs.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  cannotTestFinding,
  type CannotTestReason,
  type ErrorCode,
  type Finding,
} from '../../model/findings';
import type { ItemReasonCode, RejectedItem, ScenarioRejection } from '../../model/rejections';
import type { NumberFormatSource } from '../number/source';
import type {
  BindingIssue,
  BindingReasonCode,
  BrokenDetail,
  ExpectedValue,
  NotNarrowedNote,
  Observed,
  ResolvedBinding,
  ResolvedCell,
  ResolvedInput,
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

function joinAnd(labels: readonly string[]): string {
  if (labels.length <= 1) return labels[0] ?? '';
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

/** The Rule_Sentence of the bindings this test generates, written from the Text forms. */
function sentenceText(b: ResolvedBinding | undefined, formats: Map<string, string>): string | null {
  if (b === undefined) return null;
  switch (b.kind) {
    case 'direction':
      return `${label(b.watched)} should never go down when ${label(b.input.cell)} goes up.`;
    case 'bounds': {
      const code = formats.get(label(b.watched));
      const inputs = joinAnd(b.inputs.map((i) => label(i.cell)));
      return `${label(b.watched)} should stay between ${numberText(b.lower, code)} and ${numberText(b.upper, code)}, inclusive, when ${inputs} change.`;
    }
    case 'totals': {
      const rows = joinAnd(b.rows.map(label));
      const inputs = joinAnd(b.inputs.map((i) => label(i.cell)));
      return `${label(b.total)} should equal the sum of ${rows} when ${inputs} change.`;
    }
    default:
      throw new Error('binding kind not generated in this test');
  }
}

// Requirement 4 words for the reason codes this test generates, in the order of Requirement 4.
const ISSUE_ORDER: readonly BindingReasonCode[] = ['unknown_sheet', 'formula_cell', 'empty_cell'];
const ISSUE_TEXT: Partial<Record<BindingReasonCode, string>> = {
  unknown_sheet: 'is on a sheet that the workbook does not have',
  formula_cell: 'holds a formula, and only a typed value can be used here',
  empty_cell: 'is empty',
};

function issueLine(issue: BindingIssue): string {
  const words = ISSUE_ORDER.filter((c) => issue.reasons.includes(c)).map((c) => ISSUE_TEXT[c] ?? '?');
  return `${issue.parameter}: ${issue.subject} ${words.join('; and ')}.`;
}

const ITEM_TEXT: Partial<Record<ItemReasonCode, string>> = {
  unknown_sheet: 'unknown sheet',
  formula_cell: 'formula cell',
  duplicate_assignment: 'duplicate assignment',
  empty_cell: 'empty cell',
};

function rejectionLines(r: ScenarioRejection): string[] {
  if (r.code === 'no_workbook') return ['No workbook is loaded.'];
  return r.items.map((item) => {
    const reasons = item.reasons
      .map((code) =>
        code === 'duplicate_assignment' && item.firstPosition !== undefined
          ? `duplicate assignment (the first assignment for this cell is input ${item.firstPosition})`
          : (ITEM_TEXT[code] ?? '?'),
      )
      .join(', ');
    return `${item.list === 'inputs' ? 'Input' : 'Output'} ${item.position}, ${item.sheet}, cell ${item.address}: ${reasons}.`;
  });
}

function notRunLines(result: RuleResult): string[] {
  const lines = [
    ...(result.notRun?.issues ?? []).map(issueLine),
    ...(result.notRun?.rejection === undefined ? [] : rejectionLines(result.notRun.rejection)),
  ];
  return lines.length > 0 ? lines : ['This rule could not be checked.'];
}

/** Deep equality of plain data, written here so the oracle does not use the view's own. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return (
    ka.length === kb.length &&
    ka.every((k) => kb.includes(k) && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
  );
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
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
  sentence: string | null;
  notRun: string[] | null;
}

function expectedView(
  rule: Rule,
  result: RuleResult | null,
  findings: readonly Finding[],
  formats: Map<string, string>,
  b: ResolvedBinding | undefined = undefined,
): Expected {
  const none: Expected = {
    status: null,
    statusLabel: 'Not checked yet',
    summary: null,
    broken: null,
    cantTest: null,
    sentence: sentenceText(b, formats),
    notRun: null,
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
                f.reason.type === reason.type &&
                // PR #64 review round 1, should fix 3: the whole reason, payload included.
                same(f.reason, reason),
            );
            return hit === undefined ? 'This cell cannot be tested.' : hit.message;
          }),
        })),
      };
    }
    case 'notRun':
      return { ...none, status: 'notRun', statusLabel: 'Not run', notRun: notRunLines(result) };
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

const REASONS: CannotTestReason[] = [
  { type: 'unparsable' },
  { type: 'oneCellLookup' },
  // PR #64 review round 1, should fix 3: reasons with payloads, two of one type on one cell.
  { type: 'upstream', upstream: { sheet: 'Sheet1', address: 'A1' } },
  { type: 'upstream', upstream: { sheet: 'Data', address: 'B2' } },
  { type: 'unsupportedFunction', functions: ['INDIRECT'] },
];

/** A Finding of the same reason type with another payload, or the same reason on another cell. */
const DECOY_CELL: ResolvedCell = { sheet: 'Data', address: 'Z99' };
function decoysFor(cell: ResolvedCell, reason: CannotTestReason): Finding[] {
  const out: Finding[] = [cannotTestFinding(DECOY_CELL, '=1', structuredClone(reason))];
  if (reason.type === 'upstream') {
    out.push(cannotTestFinding(cell, '=1', { type: 'upstream', upstream: DECOY_CELL }));
  }
  if (reason.type === 'unsupportedFunction') {
    out.push(cannotTestFinding(cell, '=1', { type: 'unsupportedFunction', functions: ['CELL'] }));
  }
  return out;
}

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

const arbItem: fc.Arbitrary<RejectedItem> = fc
  .record({
    list: fc.constantFrom<'inputs' | 'outputs'>('inputs', 'outputs'),
    position: fc.integer({ min: 1, max: 9 }),
    sheet: fc.constantFrom('Sheet1', 'Zed'),
    address: fc.constantFrom('B2', 'C3'),
    reasons: fc.constantFrom<RejectedItem['reasons']>(
      ['unknown_sheet'],
      ['formula_cell', 'empty_cell'],
      ['duplicate_assignment'],
    ),
    first: fc.integer({ min: 1, max: 9 }),
  })
  .map(({ first, ...rest }): RejectedItem => {
    const item: RejectedItem = { ...rest, requestPosition: rest.position };
    if (rest.reasons.includes('duplicate_assignment')) item.firstPosition = first;
    return item;
  });

const arbRejection: fc.Arbitrary<ScenarioRejection> = fc.oneof(
  fc.constant<ScenarioRejection>({ code: 'no_workbook' }),
  fc
    .array(arbItem, { minLength: 1, maxLength: 3 })
    .map((items): ScenarioRejection => ({ code: 'invalid_request', items: items as [RejectedItem, ...RejectedItem[]] })),
);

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
  // PR #64 review round 1, should fix 3: a Not_Run from a rejected scenario.
  arbRejection.map(
    (rejection): RuleResult => ({
      ruleId: 1,
      revision: 0,
      status: 'notRun',
      scenariosTried: 0,
      notRun: { rejection },
    }),
  ),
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

const PROBE = { min: 0, max: 100, resolution: 1 };
const arbInputs: fc.Arbitrary<ResolvedInput[]> = fc
  .uniqueArray(fc.constantFrom('A1', 'B2', 'C3'), { minLength: 1, maxLength: 3 })
  .chain((addresses) =>
    fc
      .array(arbWhole, { minLength: addresses.length, maxLength: addresses.length })
      .map((loads) =>
        addresses.map((address, i): ResolvedInput => ({
          cell: { sheet: 'Sheet1', address },
          load: loads[i] ?? 0,
          probe: PROBE,
        })),
      ),
  );

/** PR #64 review round 1, should fix 3: the binding is Direction, Bounds, Totals or none. */
const arbBinding: fc.Arbitrary<ResolvedBinding | undefined> = fc.oneof(
  fc.constant<ResolvedBinding | undefined>(binding),
  fc
    .record({ inputs: arbInputs, lower: arbWhole, upper: arbWhole })
    .map(
      ({ inputs, lower, upper }): ResolvedBinding => ({
        kind: 'bounds',
        watched: { sheet: 'Sheet1', address: 'E12' },
        lower,
        upper,
        inputs,
      }),
    ),
  arbInputs.map(
    (inputs): ResolvedBinding => ({
      kind: 'totals',
      total: { sheet: 'Data', address: 'E12' },
      rows: [
        { sheet: 'Data', address: 'C3' },
        { sheet: 'Data', address: 'B2' },
      ],
      inputs,
    }),
  ),
  fc.constant<ResolvedBinding | undefined>(undefined),
);

function findingsFor(result: RuleResult | null): Finding[] {
  // Every other generated cannot-test cell gets a finding with its own message, so both the
  // matching-finding text and the fallback text are produced. Decoys of the same reason type with
  // another payload, or on another cell, come first (PR #64 review round 1, should fix 3).
  const cells = result?.cantTest?.cells ?? [];
  const out: Finding[] = [];
  cells.forEach((entry, index) => {
    for (const reason of entry.reasons) out.push(...decoysFor(entry.cell, reason));
    if (index % 2 === 0) {
      for (const reason of entry.reasons) {
        // A separate copy of the reason, as a real Finding is built apart from the result, so a
        // matcher that compares by identity fails (PR #64 review round 2, should fix 4).
        out.push(cannotTestFinding({ ...entry.cell }, '=1', structuredClone(reason)));
      }
    }
  });
  return out;
}

describe('Feature: rules-check, Property 28: Result views are exact', () => {
  it('writes each view exactly as the separate text builder does', () => {
    fc.assert(
      fc.property(arbShown, arbFormats, arbBinding, (result, formats, bound) => {
        const fmt: NumberFormatSource = { formatOf: (s, a) => formats.get(`${s}!${a}`) };
        const findings = findingsFor(result);
        // PR #64 review round 1, blocking 6: the expectation first, from copies; then the view is
        // built twice from frozen arguments, and both builds must agree.
        const want = expectedView(
          rule,
          structuredClone(result),
          structuredClone(findings),
          formats,
          structuredClone(bound),
        );
        deepFreeze(result);
        deepFreeze(findings);
        deepFreeze(bound);
        const view: RuleView = buildRuleView(rule, result, bound, findings, fmt);
        expect(buildRuleView(rule, result, bound, findings, fmt)).toEqual(view);

        expect(view.sentence).toBe(want.sentence);
        expect(view.notRun).toEqual(want.notRun);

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
          } else if (result.notRun?.rejection === undefined) {
            // The internal mark. A rejection is checked word for word above (should fix 3).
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

  it('shows the load values of a Bounds break in the Baseline_Run (PR #64 review round 1, should fix 3)', () => {
    fc.assert(
      fc.property(arbInputs, arbFormats, arbNote, (inputs, formats, note) => {
        const bounds: ResolvedBinding = {
          kind: 'bounds',
          watched: { sheet: 'Sheet1', address: 'E12' },
          lower: 0,
          upper: 5,
          inputs,
        };
        // A break in the Baseline_Run: the Breaking_Input is the load of every input.
        const broken: BrokenDetail = {
          cell: { sheet: 'Sheet1', address: 'E12' },
          inputs: inputs.map((i) => ({ cell: i.cell, value: i.load })),
          expected: { kind: 'between', lower: 0, upper: 5 },
          actual: { kind: 'number', value: 30 },
        };
        if (note !== undefined) broken.note = note;
        const result: RuleResult = { ruleId: 1, revision: 0, status: 'broken', scenariosTried: 1, broken };
        const fmt: NumberFormatSource = { formatOf: (s, a) => formats.get(`${s}!${a}`) };
        const lines = inputs.map((i) => `${label(i.cell)} set to ${numberText(i.load, formats.get(label(i.cell)))}`);
        deepFreeze(result);
        // The rule's own spec is a Bounds spec that names the same cells (PR #64 review round 2,
        // should fix 4), as the binding of a real rule is resolved from its spec.
        const first = inputs[0];
        if (first === undefined) throw new Error('arbInputs gives at least one input');
        const boundsRule: Rule = {
          id: 1,
          revision: 0,
          spec: {
            kind: 'bounds',
            watched: { sheet: 'Sheet1', address: 'E12' },
            lower: 0,
            upper: 5,
            inputs: [
              { target: { sheet: first.cell.sheet, range: first.cell.address } },
              ...inputs.slice(1).map((i) => ({ target: { sheet: i.cell.sheet, range: i.cell.address } })),
            ],
          },
        };
        const view = buildRuleView(boundsRule, result, bounds, [], fmt);
        expect(view.broken?.inputs).toEqual(lines);
        expect(view.sentence).toBe(sentenceText(bounds, formats));
      }),
      { numRuns: 100 },
    );
  });
});
