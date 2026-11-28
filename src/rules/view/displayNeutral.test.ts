/**
 * Feature: rules-check, Property 5: Display never changes a result
 * Validates: Requirements 2.13
 *
 * Generator: a rule with its workbook (`arbRule`) and a random NumberFormatSource (a default format
 * code from the supported grammar and near misses, plus per-cell overrides for the cells of the
 * workbook). One run in three uses a one-sheet workbook whose watched cell falls as its input rises
 * instead (`arbDirectionBreak`), because every formula in `arbRule`'s workbooks rises with its
 * inputs, so a Direction rule there always holds and no Broken pair was drawn (PR #64 follow-up).
 * At least one run must reach the pair branch.
 *
 * Oracle: metamorphic. `checkRule` runs once per rule through the in-process engine port. Then
 * `ruleSentence` and `buildRuleView` are built with `noNumberFormats` and with the random source.
 * The RuleResult must be deeply equal before and after both builds. The two views must give the
 * same status, scenariosTried, Breaking_Input values and Observed values, and differ only in text.
 * No field of `CheckDeps` or of the arguments of `checkRule` may be a NumberFormatSource.
 *
 * Limits: the Findings list is empty here (Findings do not carry display data). The displayed
 * Broken values are compared with `displayValue` and `displayNumber` of the saved values in each
 * view's own format: those encoders are the display unit, tested by its own properties; the
 * separate text oracle is Property 28. Cell_Labels are written by `labelOf` below, not by the
 * production `cellLabel`, so a quoting error on a sheet such as O'Brien fails here (PR #64 review
 * round 2, should fix 5).
 *
 * PR #64 review round 1, blocking 6: the result is deep-frozen while both views are built, so a view
 * that changes it in place fails here (two in-place reversals would leave it equal).
 * PR #64 review round 1, should fix 4: each view's Broken cell, inputs, expected and actual values
 * must be the encodings of the saved values in that view's format, and the types of `CheckDeps`,
 * `CheckConfig` and `checkRule`'s arguments must have no NumberFormatSource member.
 * PR #64 review round 1, should fix 5: a workbook that does not load fails the test instead of
 * being skipped, so every one of the runs checks a loaded workbook.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbRule } from '../../testing/arbRules';
import { createInProcessEnginePort } from '../../testing/inProcessEnginePort';
import { displayNumber, displayValue } from '../number/format';
import type { RuleView } from './ruleView';
import type { InProcessEnginePort } from '../../testing/inProcessEnginePort';
import { validateBinding } from '../binding/validate';
import { checkRule } from '../check/checkRule';
import type { CheckDeps } from '../check/context';
import { noNumberFormats } from '../number/source';
import type { NumberFormatSource } from '../number/source';
import { ruleSentence } from '../sentence/ruleSentence';
import { defaultCheckConfig } from '../types';
import type { CheckConfig, ExpectedValue, Rule, RuleResult, RuleSpec, Slot } from '../types';
import { buildRuleView } from './ruleView';
import { buildCellIndex } from '../cellIndex';
import type { RuleCase } from '../../testing/arbRules';
import type { WorkbookModel } from '../../model/workbook';

const RUNS = 100;

const FORMAT_CODES: readonly string[] = [
  'General',
  '0',
  '0.00',
  '#,##0',
  '#,##0.00',
  '$#,##0.00',
  '0.0%',
  '"EUR "0.00',
  '0.000000',
  '0.0000000',
  '[Red]0.00',
  '0.00;-0.00',
  '@',
  '',
];

/**
 * A Direction rule over A1 and B1 on one sheet, where B1 falls somewhere as A1 rises over the probe
 * range, so the rule can break with a pair. The sheet name sometimes needs quoting in a label.
 */
const arbDirectionBreak: fc.Arbitrary<RuleCase> = fc
  .record({
    sheet: fc.constantFrom('Sheet1', "O'Brien", 'Net 2026'),
    formula: fc.constantFrom('-A1', '10-A1*2', 'ABS(A1)', '-A1*A1'),
    min: fc.integer({ min: -10, max: 10 }),
    span: fc.integer({ min: 1, max: 20 }),
    resolution: fc.constantFrom(0.5, 1, 2),
  })
  .map(({ sheet, formula, min, span, resolution }): RuleCase => {
    const model: WorkbookModel = {
      fileName: 'direction-break.xlsx',
      date1904: false,
      sheets: [
        {
          name: sheet,
          visibility: 'visible',
          cells: [
            { address: 'A1', kind: 'constant', value: { type: 'number', value: min } },
            { address: 'B1', kind: 'formula', formula },
          ],
        },
      ],
      names: [],
      externalLinks: [],
    };
    return {
      model,
      index: buildCellIndex(model),
      spec: {
        kind: 'direction',
        input: { cell: { sheet, address: 'A1' }, probe: { min, max: min + span, resolution } },
        watched: { sheet, address: 'B1' },
      },
    };
  });

interface SourceSpec {
  fallback: string | undefined;
  overrides: readonly (string | undefined)[];
}

const arbCode: fc.Arbitrary<string | undefined> = fc.option(fc.constantFrom(...FORMAT_CODES), {
  nil: undefined,
});

const arbSourceSpec: fc.Arbitrary<SourceSpec> = fc.record({
  fallback: arbCode,
  overrides: fc.array(arbCode, { minLength: 0, maxLength: 8 }),
});

/** A source that gives some cells their own code and the rest the fallback. Plain and pure. */
function makeSource(spec: SourceSpec): NumberFormatSource {
  return {
    formatOf: (sheet: string, address: string): string | undefined => {
      if (spec.overrides.length === 0) return spec.fallback;
      let h = 0;
      for (const ch of `${sheet}!${address}`) h = (h * 31 + ch.charCodeAt(0)) % 1_000_003;
      const pick = h % (spec.overrides.length + 1);
      return pick === spec.overrides.length ? spec.fallback : spec.overrides[pick];
    },
  };
}

// PR #64 review round 1, should fix 4: the declared types, not only the fixture's values. A
// NumberFormatSource member (optional or not) of CheckDeps, CheckConfig or an argument of
// checkRule makes `npm run typecheck` fail on these lines.
// PR #64 review round 2, should fix 5: each named type is checked member by member, and a union
// such as RuleSpec member by member of each of its variants.
type FormatKeys<T> = T extends unknown
  ? { [K in keyof T]-?: [NonNullable<T[K]>] extends [NumberFormatSource] ? K : never }[keyof T]
  : never;
type HasNoFormat<T> = [FormatKeys<T>] extends [never] ? true : false;
type ArgIsFormat = Extract<Parameters<typeof checkRule>[number], NumberFormatSource>;
const depsHaveNoFormat: HasNoFormat<CheckDeps> = true;
const configHasNoFormat: HasNoFormat<CheckConfig> = true;
const ruleHasNoFormat: HasNoFormat<Rule> = true;
const specHasNoFormat: HasNoFormat<RuleSpec> = true;
const argsHaveNoFormat: [ArgIsFormat] extends [never] ? true : false = true;

/**
 * Cell_Label written from its definition: the sheet name in single quotes, with each apostrophe
 * doubled, when it has a character that is not a Unicode letter, a decimal digit or an underscore.
 */
function labelOf(cell: { sheet: string; address: string }): string {
  let plain = true;
  for (const ch of cell.sheet) {
    if (!/\p{L}/u.test(ch) && !/\p{Nd}/u.test(ch) && ch !== '_') plain = false;
  }
  const sheet = plain ? cell.sheet : `'${cell.sheet.split("'").join("''")}'`;
  return `${sheet}!${cell.address}`;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

function slotText(value: Slot, code: string | undefined): string {
  if (typeof value === 'number') return displayNumber(value, code);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return value;
}

function expectedText(e: ExpectedValue, code: string | undefined): string {
  switch (e.kind) {
    case 'observed':
      return displayValue(e.value, code);
    case 'notBelow':
      return `not below ${displayNumber(e.value, code)}`;
    case 'aNumber':
      return 'a number';
    case 'between':
      return `between ${displayNumber(e.lower, code)} and ${displayNumber(e.upper, code)}`;
    case 'sum':
      return displayNumber(e.value, code);
    case 'notCalculable':
      return `not calculable because ${labelOf(e.cell)} gives ${displayValue(e.got, code)}`;
  }
}

/** The Broken lines of `view` are the saved values of `result`, written in `src`'s formats. */
function expectEncodings(view: RuleView, result: RuleResult, src: NumberFormatSource): void {
  const d = result.broken;
  if (d === undefined) return;
  // A saved Broken detail must be shown (PR #64 review round 2, should fix 5).
  expect(view.broken).not.toBeNull();
  if (view.broken === null) return;
  const code = src.formatOf(d.cell.sheet, d.cell.address);
  expect(view.broken.cell).toBe(labelOf(d.cell));
  expect(view.broken.actual).toBe(displayValue(d.actual, code));
  expect(view.broken.expected).toBe(expectedText(d.expected, code));
  const first = d.inputs[0];
  const lines =
    d.pair !== undefined && first !== undefined
      ? [
          `${labelOf(first.cell)} raised to ${displayNumber(d.pair.raised, src.formatOf(first.cell.sheet, first.cell.address))} (from ${displayNumber(d.pair.from, src.formatOf(first.cell.sheet, first.cell.address))})`,
        ]
      : d.inputs.map(
          (i) => `${labelOf(i.cell)} set to ${slotText(i.value, src.formatOf(i.cell.sheet, i.cell.address))}`,
        );
  expect(view.broken.inputs).toEqual(lines);
}

function isFormatSource(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'formatOf' in value;
}

describe('Property 5: Display never changes a result', () => {
  it('a result is the same with any number format source, and the views differ only in text', async () => {
    expect([depsHaveNoFormat, configHasNoFormat, ruleHasNoFormat, specHasNoFormat, argsHaveNoFormat]).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    let loaded = 0;
    // PR #64 follow-up: the pair branch of expectEncodings must run in some of the runs.
    let pairs = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.oneof({ weight: 2, arbitrary: arbRule }, { weight: 1, arbitrary: arbDirectionBreak }),
        arbSourceSpec,
        fc.integer({ min: 0, max: 40 }),
        async ({ model, index, spec }, sourceSpec, budget) => {
          // Every generated workbook must load: a setup error fails the run (should fix 5).
          const enginePort: InProcessEnginePort = await createInProcessEnginePort(model);
          loaded += 1;
          try {
            const deps: CheckDeps = {
              port: enginePort.port,
              index,
              config: { ...defaultCheckConfig, probeBudget: budget },
              clock: () => 0,
              yieldToPage: () => Promise.resolve(),
              untilNotLoading: () => Promise.resolve(),
              isLoading: () => false,
              isCurrent: () => true,
              isCheckCurrent: () => true,
              report: () => undefined,
              checkId: 1,
            };
            const rule: Rule = { id: 1, revision: 1, spec };

            // No field of the dependencies or of the arguments is a format source.
            for (const value of [...Object.values(deps), ...Object.values(deps.config), rule, rule.spec]) {
              expect(isFormatSource(value)).toBe(false);
            }

            const checked = await checkRule(deps, rule);
            expect(typeof checked).toBe('object');
            if (typeof checked !== 'object') return;
            const result: RuleResult = checked;
            if (result.broken?.pair !== undefined) pairs += 1;
            const before = structuredClone(result);
            deepFreeze(result);

            const validated = validateBinding(spec, index);
            const binding = validated.ok ? validated.binding : undefined;
            const source = makeSource(sourceSpec);

            const plainSentence = binding === undefined ? null : ruleSentence(binding, noNumberFormats);
            const plainView = buildRuleView(rule, result, binding, [], noNumberFormats);
            const shownSentence = binding === undefined ? null : ruleSentence(binding, source);
            const shownView = buildRuleView(rule, result, binding, [], source);

            // The result is deeply equal after both views are built.
            expect(result).toEqual(before);

            // The views agree on everything but text.
            expect(shownView.status).toBe(plainView.status);
            expect(shownView.status).toBe(result.status);
            expect(shownView.statusLabel).toBe(plainView.statusLabel);
            expect(shownView.notes).toEqual(plainView.notes);
            expect(shownView.notRun).toEqual(plainView.notRun);
            expect(shownView.cantTest).toEqual(plainView.cantTest);
            expect(shownView.broken === null).toBe(plainView.broken === null);
            expect(shownSentence === null).toBe(plainSentence === null);
            if (shownView.broken !== null && plainView.broken !== null) {
              expect(shownView.broken.cell).toBe(plainView.broken.cell);
              expect(shownView.broken.inputs.length).toBe(plainView.broken.inputs.length);
              expect(shownView.broken.narrowingNote).toBe(plainView.broken.narrowingNote);
            }
            if (result.status === 'holds') {
              // The tried count is the same number in both texts (grouped the same way).
              expect(shownView.summary).toBe(plainView.summary);
            }

            // Each view shows the saved values in its own formats (should fix 4).
            expectEncodings(plainView, result, noNumberFormats);
            expectEncodings(shownView, result, source);

            // The structured values come from the result, which neither view changed.
            expect(result.scenariosTried).toBe(before.scenariosTried);
            expect(result.broken).toEqual(before.broken);
          } finally {
            enginePort.close();
          }
        },
      ),
      { numRuns: RUNS },
    );
    expect(loaded).toBeGreaterThan(0);
    expect(loaded).toBe(RUNS);
    expect(pairs).toBeGreaterThan(0);
  });
});
