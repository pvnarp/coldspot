import { describe, expect, it } from 'vitest';
import { isPlainData } from '../../model/isPlainData';
import { BUNDLED_RULES, OFFSET_RULE, PLANTED_RULE } from './bundledRules';
import { AI_BUILT_CELLS, CORRECT_CELLS } from './sampleAddresses';

// Task 1.2 (guided-check-ui, spec 2 task 19.1): the money flag on the bundled rules.
// Decision per bundled rule:
//   commission-ai-built  offsettingPair, pay figures are money        -> money: true
//   commission-correct   offsettingPair, same OFFSET_RULE builder     -> money: true
//   planted-more-sales-less-pay  direction, no field on that variant  -> no money key
//   planted-clean                direction, no field on that variant  -> no money key
// No bundled rule is a totals rule, so no totals decision is needed.

describe('the money flag on the bundled rules', () => {
  it('sets money true on OFFSET_RULE for both commission sheets', () => {
    for (const cells of [AI_BUILT_CELLS, CORRECT_CELLS]) {
      const spec = OFFSET_RULE(cells);
      expect(spec.kind).toBe('unchanged');
      expect(spec.kind === 'unchanged' && spec.pattern === 'offsettingPair' && spec.money).toBe(true);
      expect(isPlainData(spec)).toBe(true);
    }
  });

  it('gives the two commission entries money true', () => {
    for (const id of ['commission-ai-built', 'commission-correct'] as const) {
      const entry = BUNDLED_RULES.find((e) => e.sampleId === id);
      expect(entry).toBeDefined();
      const spec = entry?.spec;
      expect(spec?.kind === 'unchanged' && spec.pattern === 'offsettingPair' && spec.money).toBe(true);
    }
  });

  it('leaves the planted direction rule without a money key', () => {
    expect(PLANTED_RULE.kind).toBe('direction');
    expect('money' in PLANTED_RULE).toBe(false);
    for (const id of ['planted-more-sales-less-pay', 'planted-clean'] as const) {
      const entry = BUNDLED_RULES.find((e) => e.sampleId === id);
      expect(entry).toBeDefined();
      expect(entry !== undefined && 'money' in entry.spec).toBe(false);
    }
  });

  it('flags only offsettingPair specs among the bundled rules, and has no totals rule', () => {
    for (const entry of BUNDLED_RULES) {
      const spec = entry.spec;
      expect(spec.kind).not.toBe('totals');
      const flagged = 'money' in spec;
      expect(flagged).toBe(spec.kind === 'unchanged' && spec.pattern === 'offsettingPair');
    }
  });
});
