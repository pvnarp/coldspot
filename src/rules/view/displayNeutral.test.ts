/**
 * Feature: rules-check, Property 5: Display never changes a result
 * Validates: Requirements 2.13
 *
 * Generator: a rule with its workbook (`arbRule`) and a random NumberFormatSource (a default format
 * code from the supported grammar and near misses, plus per-cell overrides for the cells of the
 * workbook).
 *
 * Oracle: metamorphic. `checkRule` runs once per rule through the in-process engine port. Then
 * `ruleSentence` and `buildRuleView` are built with `noNumberFormats` and with the random source.
 * The RuleResult must be deeply equal before and after both builds. The two views must give the
 * same status, scenariosTried, Breaking_Input values and Observed values, and differ only in text.
 * No field of `CheckDeps` or of the arguments of `checkRule` may be a NumberFormatSource.
 *
 * Limits: a generated workbook that does not load in full is skipped, and the test asserts that
 * some did load. The Findings list is empty here (Findings do not carry display data).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbRule } from '../../testing/arbRules';
import { createInProcessEnginePort } from '../../testing/inProcessEnginePort';
import type { InProcessEnginePort } from '../../testing/inProcessEnginePort';
import { validateBinding } from '../binding/validate';
import { checkRule } from '../check/checkRule';
import type { CheckDeps } from '../check/context';
import { noNumberFormats } from '../number/source';
import type { NumberFormatSource } from '../number/source';
import { ruleSentence } from '../sentence/ruleSentence';
import { defaultCheckConfig } from '../types';
import type { Rule, RuleResult } from '../types';
import { buildRuleView } from './ruleView';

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

function isFormatSource(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'formatOf' in value;
}

describe('Property 5: Display never changes a result', () => {
  it('a result is the same with any number format source, and the views differ only in text', async () => {
    let loaded = 0;
    await fc.assert(
      fc.asyncProperty(
        arbRule,
        arbSourceSpec,
        fc.integer({ min: 0, max: 40 }),
        async ({ model, index, spec }, sourceSpec, budget) => {
          let enginePort: InProcessEnginePort;
          try {
            enginePort = await createInProcessEnginePort(model);
          } catch {
            return; // The workbook does not load in full: nothing to check here.
          }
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
            const before = structuredClone(result);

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
  });
});
