/**
 * Feature: rules-check, Property 30: Findings are untouched and the note keeps the status
 * Validates: Requirements 14.3, 16.1, 16.2, 16.3, 16.4
 *
 * Generator: Findings lists built with the spec 1 Finding constructors (every kind, with cells on
 * the watched cell and elsewhere), and rules of every result status. The Findings list is
 * deep-frozen before each view build, so a write to it throws in strict mode.
 * Oracle: deep equality of the list against a copy made before (JSON text and the frozen original),
 * status comparison of the view built with and without the Lookup_Warnings on the watched cell,
 * the exact note lines written by a separate builder, and a text scan of `buildFindingsView`
 * output for any Rule_Result text.
 * During a Check (PR #64 review round 1, blocking 5): a hand-built workbook with its Findings
 * deep-frozen beside it, a Direction rule and a Totals rule (rows B2 and C3) checked by `runCheck`
 * through a fake port, each event fed to the rules reducer. The complete Findings view is built
 * from a separate copy before the Check and compared with the view built after it and after the
 * rule views; the notes of each rule are its Lookup_Warnings on every watched cell, Totals rows
 * included, and each view keeps the status the Check gave.
 * The Findings view is also pinned to an independent builder in this file (PR #64 review round 2,
 * should fix 2): the exact empty text of spec 1 (14.4) and, for a non-empty list, the exact rows
 * in the fixed group order, so a view that is wrong in the same way before and after still fails.
 * The marker scan includes the bare status words. Two fixed examples, a sheet that answers 0
 * (Holds) and one that answers 1 (the Totals rule is Broken), give two statuses on every seed
 * (should fix 6).
 * Limits: the answers come from a fake port, not the real engine. The independent builder sorts
 * the cannot-test rows of one cell by its own copy of the 9.2 order, and the generator draws every
 * reason type, with names that differ in case (PR #64 follow-up: it used to keep input order, which
 * matched 9.2 only because every generated reason was the same type). A file of null is not drawn.
 * The Findings_Panel component is not rendered here. Shrinks to the smallest Findings list.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  cannotTestFinding,
  circularReferenceFinding,
  errorValueFinding,
  externalLinkFinding,
  lookupWarningFinding,
  macrosFinding,
  nameConflictFinding,
  pivotTableFinding,
  type CannotTestReason,
  type CellRef,
  type Finding,
} from '../../model/findings';
import { buildFindingsView } from '../../model/findingsView';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { arbSheetFunctionOver } from '../../testing/arbRules';
import { FakeScenarioPort, type SheetFunction } from '../../testing/fakeScenarioPort';
import { validateBinding } from '../binding/validate';
import { buildCellIndex } from '../cellIndex';
import type { CheckDeps } from '../check/context';
import { runCheck } from '../check/runCheck';
import { noNumberFormats } from '../number/source';
import { initialRulesState, rulesReducer } from '../state/rulesState';
import { defaultCheckConfig, type ResolvedBinding, type Rule, type RuleResult, type RuleSpec } from '../types';
import { buildRuleView, type RuleView } from './ruleView';

const WATCHED: CellRef = { sheet: 'Sheet1', address: 'E12' };

const rule: Rule = {
  id: 1,
  revision: 0,
  spec: {
    kind: 'direction',
    input: { cell: { sheet: 'Sheet1', address: 'A1' } },
    watched: WATCHED,
  },
};

const binding: ResolvedBinding = {
  kind: 'direction',
  input: {
    cell: { sheet: 'Sheet1', address: 'A1' },
    load: 10,
    probe: { min: 0, max: 100, resolution: 1 },
  },
  watched: WATCHED,
};

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

// ---- Generators ----

const arbCell: fc.Arbitrary<CellRef> = fc.oneof(
  { weight: 2, arbitrary: fc.constant(WATCHED) },
  {
    weight: 3,
    arbitrary: fc.record({
      sheet: fc.constantFrom('Sheet1', 'Data'),
      address: fc.constantFrom('A1', 'B2', 'C3', 'E12', 'E13'),
    }),
  },
);

const arbFunctions: fc.Arbitrary<string[]> = fc.subarray(['VLOOKUP', 'MATCH', 'XLOOKUP', 'LOOKUP'], {
  minLength: 1,
});

// Every cannot-test reason type, with names and files that differ in case and order, so the order
// of one cell's rows matters (PR #64 follow-up).
const arbMarkName: fc.Arbitrary<string> = fc.constantFrom('Rate', 'rate', 'Alpha', 'beta');
const arbReason: fc.Arbitrary<CannotTestReason> = fc.oneof(
  fc.constant<CannotTestReason>({ type: 'unparsable' }),
  fc.constant<CannotTestReason>({ type: 'arrayFormula' }),
  fc.constant<CannotTestReason>({ type: 'unsupportedFunction', functions: ['WEBSERVICE'] }),
  arbMarkName.map((name): CannotTestReason => ({ type: 'unsupportedViaName', name, functions: ['WEBSERVICE'] })),
  fc.constantFrom('Book2.xlsx', 'book1.xlsx', 'Prices.xlsx').map((file): CannotTestReason => ({ type: 'externalFile', file })),
  arbMarkName.map((name): CannotTestReason => ({ type: 'unusableName', name })),
  arbMarkName.map((name): CannotTestReason => ({ type: 'circularName', name })),
  arbMarkName.map((name): CannotTestReason => ({ type: 'unusableViaName', name, unusable: ['Old'] })),
  fc.constant<CannotTestReason>({ type: 'volatile', functions: ['NOW'] }),
  arbMarkName.map((name): CannotTestReason => ({ type: 'volatileViaName', name, functions: ['RAND'] })),
  fc.constant<CannotTestReason>({ type: 'matchEmptyText' }),
  fc.constant<CannotTestReason>({ type: 'oneCellLookup' }),
  fc.constant<CannotTestReason>({ type: 'upstream', upstream: { sheet: 'Data', address: 'A1' } }),
);

const arbFinding: fc.Arbitrary<Finding> = fc.oneof(
  { weight: 4, arbitrary: fc.tuple(arbCell, arbFunctions).map(([c, f]) => lookupWarningFinding(c, '=1', f)) },
  { weight: 3, arbitrary: fc.tuple(arbCell, arbReason).map(([c, r]) => cannotTestFinding(c, '=1', r)) },
  { weight: 2, arbitrary: arbCell.map((c) => errorValueFinding(c, '=1/0', '#DIV/0!')) },
  { weight: 1, arbitrary: arbCell.map((c) => circularReferenceFinding([{ cell: c, formula: '=A1' }])) },
  { weight: 1, arbitrary: fc.constantFrom(nameConflictFinding('TRUE', null), nameConflictFinding('FALSE', 'Data')) },
  { weight: 1, arbitrary: fc.constantFrom(macrosFinding(), externalLinkFinding(), pivotTableFinding('Data')) },
);

const arbFindings: fc.Arbitrary<Finding[]> = fc.array(arbFinding, { maxLength: 12 });

const arbResult: fc.Arbitrary<RuleResult> = fc.oneof(
  fc
    .integer({ min: 0, max: 5_000 })
    .map((scenariosTried): RuleResult => ({ ruleId: 1, revision: 0, status: 'holds', scenariosTried })),
  fc.integer({ min: -1000, max: 1000 }).map(
    (n): RuleResult => ({
      ruleId: 1,
      revision: 0,
      status: 'broken',
      scenariosTried: 3,
      broken: {
        cell: WATCHED,
        inputs: [{ cell: { sheet: 'Sheet1', address: 'A1' }, value: n }],
        expected: { kind: 'aNumber' },
        actual: { kind: 'text', value: 'x' },
      },
    }),
  ),
  fc.constant<RuleResult>({
    ruleId: 1,
    revision: 0,
    status: 'cantTest',
    scenariosTried: 0,
    cantTest: { cells: [{ cell: WATCHED, reasons: [{ type: 'unparsable' }] }] },
  }),
  fc.constant<RuleResult>({
    ruleId: 1,
    revision: 0,
    status: 'notRun',
    scenariosTried: 0,
    notRun: { internal: true },
  }),
  fc.constant<RuleResult | null>(null) as fc.Arbitrary<RuleResult>,
);

// ---- Oracle helpers ----

function isWatchedWarning(f: Finding): boolean {
  return f.kind === 'lookupWarning' && f.cell.sheet === WATCHED.sheet && f.cell.address === WATCHED.address;
}

function build(result: RuleResult | null, findings: readonly Finding[]): RuleView {
  return buildRuleView(rule, result, binding, findings, noNumberFormats);
}

function withoutNotes(view: RuleView): Omit<RuleView, 'notes'> {
  const { notes, ...rest } = view;
  void notes;
  return rest;
}

const RESULT_TEXT_MARKERS: readonly string[] = [
  'Holds. Coldspot tried',
  'This is the smallest breaking input',
  'Not checked yet',
  'This rule was not checked.',
  'This rule could not be checked.',
  "Can't test",
  // Bare status words (PR #64 review round 2, should fix 2).
  'Broken',
  'Holds',
  'broken',
  'holds',
  'cantTest',
  'notRun',
];

// ---- An independent Findings view (PR #64 review round 2, should fix 2) ----

// Spec 1, Requirement 14.4 and the design's FindingsPanel text, written out here.
const NO_FINDINGS_TEXT = 'No Findings were found. This does not mean any rule has been tested.';

// Spec 1 criterion 9.2, written here from the requirement text, not taken from CANNOT_TEST_RANK: the
// order of reasons, then A to Z by the defined name or file a mark names, without regard to letter
// case. Marks that tie keep their input order (Array.prototype.sort is stable).
const ORDER_9_2: readonly CannotTestReason['type'][] = [
  'unparsable',
  'arrayFormula',
  'unsupportedFunction',
  'unsupportedViaName',
  'externalFile',
  'unusableName',
  'circularName',
  'unusableViaName',
  'volatile',
  'volatileViaName',
  'matchEmptyText',
  'oneCellLookup',
  'upstream',
];

function namedKey(r: CannotTestReason): string | null {
  if ('name' in r) return r.name.toLowerCase();
  if (r.type === 'externalFile' && r.file !== null) return r.file.toLowerCase();
  return null;
}

function order92(a: CannotTestReason, b: CannotTestReason): number {
  const byType = ORDER_9_2.indexOf(a.type) - ORDER_9_2.indexOf(b.type);
  if (byType !== 0) return byType;
  const ka = namedKey(a);
  const kb = namedKey(b);
  if (ka === null || kb === null || ka === kb) return 0;
  return ka < kb ? -1 : 1;
}

function expectedFindingsView(findings: readonly Finding[]): unknown {
  const cellRow = (f: { cell: CellRef; formula: string; message: string }): unknown => ({
    sheet: f.cell.sheet,
    address: f.cell.address,
    formula: f.formula,
    message: f.message,
  });
  // Cannot-test rows: cells in order of first appearance, rows of one cell together in 9.2 order.
  const cells: string[] = [];
  for (const f of findings) {
    if (f.kind !== 'cannotTest') continue;
    const key = `${f.cell.sheet}!${f.cell.address}`;
    if (!cells.includes(key)) cells.push(key);
  }
  const cannotTest = cells.flatMap((key) =>
    findings
      .flatMap((f) => (f.kind === 'cannotTest' && `${f.cell.sheet}!${f.cell.address}` === key ? [f] : []))
      .sort((a, b) => order92(a.reason, b.reason))
      .map((f) => ({ ...(cellRow(f) as object), reason: f.reason })),
  );
  const groups: Array<{ kind: string; rows: unknown[] }> = [
    { kind: 'cannotTest', rows: cannotTest },
    { kind: 'lookupWarning', rows: findings.flatMap((f) => (f.kind === 'lookupWarning' ? [cellRow(f)] : [])) },
    { kind: 'errorValue', rows: findings.flatMap((f) => (f.kind === 'errorValue' ? [cellRow(f)] : [])) },
    {
      kind: 'circularReference',
      rows: findings.flatMap((f) =>
        f.kind === 'circularReference'
          ? [
              {
                cells: f.cells.map((c) => ({ sheet: c.cell.sheet, address: c.cell.address, formula: c.formula })),
                message: f.message,
              },
            ]
          : [],
      ),
    },
    {
      kind: 'nameConflict',
      rows: findings.flatMap((f) =>
        f.kind === 'nameConflict' ? [{ name: f.name, scope: f.scope, message: f.message }] : [],
      ),
    },
    {
      kind: 'outOfScope',
      rows: findings.flatMap((f) =>
        f.kind === 'outOfScope'
          ? [f.sheet === undefined ? { feature: f.feature, message: f.message } : { feature: f.feature, sheet: f.sheet, message: f.message }]
          : [],
      ),
    },
  ];
  return {
    entries: groups.filter((g) => g.rows.length > 0),
    emptyMessage: findings.length === 0 ? NO_FINDINGS_TEXT : null,
  };
}

describe('Feature: rules-check, Property 30: Findings are untouched and the note keeps the status', () => {
  it('leaves the Findings list equal before and after a view build and a Findings view build', () => {
    fc.assert(
      fc.property(arbFindings, arbResult, (findings, result) => {
        const before = JSON.stringify(findings);
        const frozen = deepFreeze(findings);
        // A write to a frozen list throws in strict mode, so a view that changes a Finding fails.
        build(result, frozen);
        buildFindingsView(frozen, null);
        expect(JSON.stringify(frozen)).toBe(before);
        expect(frozen).toBe(findings);
      }),
      { numRuns: 200 },
    );
  });

  it('adds one note per Lookup_Warning on the watched cell and keeps the status as the result gave it', () => {
    fc.assert(
      fc.property(arbFindings, arbResult, (findings, result) => {
        const frozen = deepFreeze(findings);
        const without = frozen.filter((f) => !isWatchedWarning(f));
        const plain = build(result, without);
        const noted = build(result, frozen);

        expect(withoutNotes(noted)).toEqual(withoutNotes(plain));
        expect(noted.status).toBe(result === null ? null : result.status);

        const want = frozen
          .filter(isWatchedWarning)
          .map((f) => (f.kind === 'lookupWarning' ? `Sheet1!E12: ${f.message}` : ''));
        // A rule with no result shows no status and no note.
        expect(noted.notes).toEqual(result === null ? [] : want);
        expect(plain.notes).toEqual([]);
      }),
      { numRuns: 200 },
    );
  });

  it('shows no Rule_Result text in the Findings view', () => {
    fc.assert(
      fc.property(arbFindings, arbResult, (findings, result) => {
        const frozen = deepFreeze(findings);
        // The rule view is built first, to show that building it leaves the Findings view alone.
        build(result, frozen);
        const text = JSON.stringify(buildFindingsView(frozen, null));
        for (const marker of RESULT_TEXT_MARKERS) {
          expect(text).not.toContain(marker);
        }
        expect(text).toBe(JSON.stringify(buildFindingsView(findings, null)));
        expect(buildFindingsView(frozen, null)).toEqual(expectedFindingsView(frozen));
      }),
      { numRuns: 200 },
    );
  });

  it('a Check and the rule views leave the loaded Findings and their complete view unchanged', async () => {
    const statuses = new Set<string>();
    await fc.assert(
      fc.asyncProperty(arbFindings, arbCheckFunction, async (findings, fn) => {
        // The complete Findings view and list, from a separate copy, before anything runs.
        const before = JSON.stringify(findings);
        const viewBefore = buildFindingsView(structuredClone(findings), null);
        const loaded = deepFreeze({ model: CHECK_MODEL, findings });

        let state = rulesReducer(initialRulesState, { type: 'workbookChanged', key: loaded.model });
        state = rulesReducer(state, { type: 'ruleAdded', spec: DIRECTION_SPEC });
        state = rulesReducer(state, { type: 'ruleAdded', spec: TOTALS_SPEC });
        state = rulesReducer(state, { type: 'checkStarted' });
        const port = new FakeScenarioPort({ fn });
        await runCheck(
          checkDeps(port, (e) => {
            state = rulesReducer(state, e);
          }, state.check?.id ?? 0),
          state.rules.map((e) => e.rule),
        );
        expect(port.log.length).toBeGreaterThan(0);

        for (const entry of state.rules) {
          const result = entry.result;
          if (result === null) throw new Error('a rule of the Check has no result');
          statuses.add(result.status);
          const validated = validateBinding(entry.rule.spec, CHECK_INDEX);
          if (!validated.ok) throw new Error('the fixture binding is invalid');
          const view = buildRuleView(entry.rule, result, validated.binding, loaded.findings, noNumberFormats);
          // The note keeps the status the Check gave.
          expect(view.status).toBe(result.status);
          const watched = entry.rule.spec.kind === 'totals' ? ['E12', 'B2', 'C3'] : ['E12'];
          const want = loaded.findings
            .filter((f) => f.kind === 'lookupWarning' && f.cell.sheet === 'Sheet1' && watched.includes(f.cell.address))
            .map((f) => (f.kind === 'lookupWarning' ? `Sheet1!${f.cell.address}: ${f.message}` : ''));
          expect(view.notes).toEqual(want);
        }

        expect(loaded.findings).toBe(findings);
        expect(JSON.stringify(loaded.findings)).toBe(before);
        expect(buildFindingsView(loaded.findings, null)).toEqual(viewBefore);
        expect(viewBefore).toEqual(expectedFindingsView(findings));
        const text = JSON.stringify(buildFindingsView(loaded.findings, null));
        for (const marker of RESULT_TEXT_MARKERS) {
          expect(text).not.toContain(marker);
        }
      }),
      {
        numRuns: 200,
        // Two statuses on every seed: a sheet answering 0 holds, one answering 1 breaks the Totals
        // rule (PR #64 review round 2, should fix 6).
        examples: [
          [[], { rows: [], otherwise: [{ kind: 'value', value: 0 }] }],
          [[], { rows: [], otherwise: [{ kind: 'value', value: 1 }] }],
        ],
      },
    );
    // The Check gave more than one status over the runs, so the notes were checked beside each.
    expect(statuses.size).toBeGreaterThan(1);
  });

  it('notes a Lookup_Warning on a Totals row cell and on the total, in Findings order', () => {
    fc.assert(
      fc.property(arbFindings, arbResult, (findings, result) => {
        const frozen = deepFreeze(findings);
        const view = buildRuleView(TOTALS_RULE, result, TOTALS_BINDING, frozen, noNumberFormats);
        const want = frozen
          .filter((f) => f.kind === 'lookupWarning' && f.cell.sheet === 'Sheet1' && ['E12', 'B2', 'C3'].includes(f.cell.address))
          .map((f) => (f.kind === 'lookupWarning' ? `Sheet1!${f.cell.address}: ${f.message}` : ''));
        expect(view.notes).toEqual(result === null ? [] : want);
        expect(view.status).toBe(result === null ? null : result.status);
      }),
      { numRuns: 200 },
    );
  });
});

// ---- A real Check (PR #64 review round 1, blocking 5) ----

const num = (address: string, value: number): CellModel => ({
  address,
  kind: 'constant',
  value: { type: 'number', value },
});
const formula = (address: string, text: string): CellModel => ({ address, kind: 'formula', formula: text });

const CHECK_MODEL: WorkbookModel = {
  fileName: 'findings-check.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [num('A1', 10), formula('B2', 'A1*2'), formula('C3', 'A1*3'), formula('E12', 'B2+C3')],
    },
  ],
  names: [],
  externalLinks: [],
};
const CHECK_INDEX = buildCellIndex(CHECK_MODEL);
const CHECK_PROBE = { min: 0, max: 6, resolution: 1 };

const DIRECTION_SPEC: RuleSpec = {
  kind: 'direction',
  input: { cell: { sheet: 'Sheet1', address: 'A1' }, probe: CHECK_PROBE },
  watched: WATCHED,
};
const TOTALS_SPEC: RuleSpec = {
  kind: 'totals',
  total: WATCHED,
  rows: [
    { sheet: 'Sheet1', range: 'B2' },
    { sheet: 'Sheet1', range: 'C3' },
  ],
  inputs: [{ target: { sheet: 'Sheet1', range: 'A1' }, probe: CHECK_PROBE }],
};
// Id 1, the id of the generated results.
const TOTALS_RULE: Rule = { id: 1, revision: 0, spec: TOTALS_SPEC };
const TOTALS_BINDING: ResolvedBinding = {
  kind: 'totals',
  total: WATCHED,
  rows: [
    { sheet: 'Sheet1', address: 'B2' },
    { sheet: 'Sheet1', address: 'C3' },
  ],
  inputs: [{ cell: { sheet: 'Sheet1', address: 'A1' }, load: 10, probe: CHECK_PROBE }],
};

const arbCheckFunction: fc.Arbitrary<SheetFunction> = arbSheetFunctionOver(
  [{ sheet: 'Sheet1', address: 'A1' }],
  fc.integer({ min: 0, max: 6 }),
);

function checkDeps(port: FakeScenarioPort, report: CheckDeps['report'], checkId: number): CheckDeps {
  return {
    port,
    index: CHECK_INDEX,
    config: { ...defaultCheckConfig, probeBudget: 20, narrowingCap: 20 },
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => true,
    isCheckCurrent: () => true,
    report,
    checkId,
  };
}
