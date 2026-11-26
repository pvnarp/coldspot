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
 * Limits: this builds views and the Findings view only. It does not run `checkRule` or an engine,
 * so "during a Check" is covered by the frozen list through the view build, not by a run. The
 * Findings_Panel component is not rendered here. Shrinks to the smallest Findings list.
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
  type CellRef,
  type Finding,
} from '../../model/findings';
import { buildFindingsView } from '../../model/findingsView';
import { noNumberFormats } from '../number/source';
import type { ResolvedBinding, Rule, RuleResult } from '../types';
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

const arbFinding: fc.Arbitrary<Finding> = fc.oneof(
  { weight: 4, arbitrary: fc.tuple(arbCell, arbFunctions).map(([c, f]) => lookupWarningFinding(c, '=1', f)) },
  { weight: 2, arbitrary: arbCell.map((c) => cannotTestFinding(c, '=1', { type: 'unparsable' })) },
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
];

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
      }),
      { numRuns: 200 },
    );
  });
});
