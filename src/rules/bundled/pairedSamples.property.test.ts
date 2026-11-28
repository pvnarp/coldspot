/**
 * Feature: rules-check, Property 33: The paired samples share their rule and ranges
 * Validates: Requirements 18.17, 18.18, 18.20
 *
 * Generator: none, since this checks data. `fc.constantFrom` over the table entries only gives
 * fast-check something to run at least 100 times and to name on failure. Oracle: structural
 * equality and the grid of `buildGrid`. It needs no sample sheet.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildGrid } from '../probe/grid';
import type { ProbeRangeInput, RuleSpec } from '../types';
import { BASE_PROBE, BUNDLED_RULES, DEAL_PROBE, REFUND_PROBE, type BundledRuleEntry } from './bundledRules';

const RUNS = { numRuns: 100 } as const;
const LOAD = 97_500;

function entry(id: string): BundledRuleEntry {
  const found = BUNDLED_RULES.find((e) => e.sampleId === id);
  if (found === undefined) throw new Error(`no bundled entry for ${id}`);
  return found;
}

function ranges(spec: RuleSpec): { base: ProbeRangeInput; refund: ProbeRangeInput } {
  if (spec.kind !== 'unchanged' || spec.pattern !== 'offsettingPair') {
    throw new Error('not an offsetting pair rule');
  }
  const base = spec.base.probe;
  const refund = spec.refundAmount;
  if (base === undefined || refund === undefined) throw new Error('probe range missing');
  return { base, refund };
}

function dealRange(spec: RuleSpec): ProbeRangeInput {
  if (spec.kind !== 'direction') throw new Error('not a direction rule');
  const probe = spec.input.probe;
  if (probe === undefined) throw new Error('probe range missing');
  return probe;
}

describe('Property 33: the paired samples share their rule and ranges', () => {
  it('the two planted entries hold the same RuleSpec value', () => {
    fc.assert(
      fc.property(fc.constantFrom('same'), () => {
        const a = entry('planted-more-sales-less-pay').spec;
        const b = entry('planted-clean').spec;
        // Structural equality without a key-order requirement; toStrictEqual also tells an absent key
        // from one set to undefined (PR #64 follow-up: JSON.stringify compared key order).
        expect(a).toStrictEqual(b);
      }),
      RUNS,
    );
  });

  it('the AI-built and correct entries hold the same two probe ranges', () => {
    fc.assert(
      fc.property(fc.constantFrom('same'), () => {
        const a = ranges(entry('commission-ai-built').spec);
        const b = ranges(entry('commission-correct').spec);
        expect(a.base).toEqual(b.base);
        expect(a.refund).toEqual(b.refund);
        expect(a.base).toEqual(BASE_PROBE);
        expect(a.refund).toEqual(REFUND_PROBE);
      }),
      RUNS,
    );
  });

  it('the planted grid has 100,000 and 100,001 adjacent, with neither the max nor the load between them', () => {
    fc.assert(
      fc.property(fc.constantFrom('planted-more-sales-less-pay', 'planted-clean'), (id) => {
        const range = dealRange(entry(id).spec);
        expect(range).toEqual(DEAL_PROBE);
        const grid = buildGrid(range, LOAD);
        const low = grid.indexOf(100_000);
        const high = grid.indexOf(100_001);
        expect(low).toBeDefined();
        expect(high).toBeDefined();
        expect(high).toBe((low ?? 0n) + 1n);
        // Nothing else sits between them: the max and the load value are elsewhere in the grid.
        const maxIndex = grid.indexOf(range.max);
        const loadIndex = grid.indexOf(LOAD);
        expect(maxIndex).toBeDefined();
        expect(loadIndex).toBeDefined();
        for (const index of [maxIndex, loadIndex]) {
          expect(index === low || index === high).toBe(false);
        }
        expect(grid.at(low ?? 0n)).toBe(100_000);
        expect(grid.at(high ?? 0n)).toBe(100_001);
      }),
      RUNS,
    );
  });

  it('the refund min is 5,000,000 and the base range holds 10,000,000', () => {
    fc.assert(
      fc.property(fc.constantFrom('commission-ai-built', 'commission-correct'), (id) => {
        const { base, refund } = ranges(entry(id).spec);
        expect(refund.min).toBe(5_000_000);
        const grid = buildGrid(
          { min: base.min, max: base.max, resolution: base.resolution },
          base.min,
        );
        expect(grid.indexOf(10_000_000)).toBeDefined();
        expect(base.min <= 10_000_000 && 10_000_000 <= base.max).toBe(true);
      }),
      RUNS,
    );
  });

  it('is a plain unit check that the table still has the four paired ids', () => {
    expect(BUNDLED_RULES).toHaveLength(4);
  });
});
