import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sheetKey } from '../rules/cellIndex';
import type { ResolvedBinding, ResolvedCell, ResolvedInput } from '../rules/types';
import { arbBinding } from './arbRules';

// PR #44 review round 1. A ResolvedBinding is what a passing binding validator returns, so a
// generated one must also meet the design's checks, not only the shape of the type.

const RUNS = { numRuns: 300 };
// Collisions are rare at random; fast-check's bias toward small values finds them within this many.
const MANY = { numRuns: 5000 };
const sample = (): ResolvedBinding[] => fc.sample(arbBinding, { numRuns: 2000, seed: 44 });

type Offsetting = Extract<ResolvedBinding, { kind: 'offsetting' }>;
const offsettingOf = (b: ResolvedBinding): Offsetting[] => (b.kind === 'offsetting' ? [b] : []);

function cellsOf(b: ResolvedBinding): ResolvedCell[] {
  switch (b.kind) {
    case 'resort':
      return [b.watched, ...b.block.cells];
    case 'offsetting':
      return [b.watched, b.base.cell, b.refund, b.rebooking];
    case 'direction':
      return [b.input.cell, b.watched];
    case 'bounds':
      return [b.watched, ...b.inputs.map((i) => i.cell)];
    case 'totals':
      return [b.total, ...b.rows, ...b.inputs.map((i) => i.cell)];
  }
}

function inputsOf(b: ResolvedBinding): ResolvedInput[] {
  if (b.kind === 'direction') return [b.input];
  if (b.kind === 'offsetting') return [b.base];
  if (b.kind === 'bounds' || b.kind === 'totals') return b.inputs;
  return [];
}

describe('PR #44 review round 1, blocking 1: loadDerived follows the two loads (design, ResolvedBinding)', () => {
  it('is present exactly when the rebooking load is above 0 and the refund load is its negation, and then equals it', () => {
    fc.assert(
      fc.property(arbBinding, (b) => {
        for (const o of offsettingOf(b)) {
          const derives = o.rebookingLoad > 0 && o.refundLoad === -o.rebookingLoad;
          expect('loadDerived' in o).toBe(derives);
          if (derives) expect(o.loadDerived).toBe(o.rebookingLoad);
        }
      }),
      RUNS,
    );
  });

  it('generates matching load pairs with and without a derived amount, and pairs that do not match', () => {
    const all = sample().flatMap(offsettingOf);
    expect(all.some((o) => 'loadDerived' in o)).toBe(true);
    expect(all.some((o) => o.refundLoad === -o.rebookingLoad && o.rebookingLoad <= 0)).toBe(true);
    expect(all.some((o) => o.refundLoad !== -o.rebookingLoad)).toBe(true);
  });
});

describe('PR #44 review round 1, blocking 2: the refund-amount minimum is never below 0 (Requirement 4.13)', () => {
  it('holds for every offsetting binding, and 0 itself is generated', () => {
    fc.assert(
      fc.property(arbBinding, (b) => {
        for (const o of offsettingOf(b)) expect(o.refundAmount.min).toBeGreaterThanOrEqual(0);
      }),
      RUNS,
    );
    expect(sample().flatMap(offsettingOf).some((o) => o.refundAmount.min === 0)).toBe(true);
  });
});

describe('PR #44 review round 1, blocking 3: no cell plays two parts (Requirements 4.10 and 4.11)', () => {
  it('names every cell of a binding once, compared by sheet key and address', () => {
    fc.assert(
      fc.property(arbBinding, (b) => {
        const keys = cellsOf(b).map((c) => `${sheetKey(c.sheet)}!${c.address}`);
        expect(new Set(keys).size).toBe(keys.length);
      }),
      MANY,
    );
  });

  // Random draws rarely collide, but shrinking pulls every cell toward Sheet1!A1, so a later
  // property test would report an invalid binding as its smallest counterexample. A forced failure
  // for each kind shrinks to that smallest binding.
  it.each(['resort', 'offsetting', 'direction', 'bounds', 'totals'] as const)(
    'still names every cell once in the smallest %s binding that shrinking reaches',
    (kind) => {
      const result = fc.check(
        fc.property(arbBinding, (b) => b.kind !== kind),
        { seed: 44 },
      );
      const smallest = result.counterexample?.[0];
      expect(smallest?.kind).toBe(kind);
      const keys = cellsOf(smallest as ResolvedBinding).map((c) => `${sheetKey(c.sheet)}!${c.address}`);
      expect(new Set(keys).size).toBe(keys.length);
    },
  );

  it('spells each sheet one way within a binding, as a workbook does', () => {
    fc.assert(
      fc.property(arbBinding, (b) => {
        const spelling = new Map<string, string>();
        for (const c of cellsOf(b)) {
          const seen = spelling.get(sheetKey(c.sheet));
          if (seen !== undefined) expect(c.sheet).toBe(seen);
          spelling.set(sheetKey(c.sheet), c.sheet);
        }
      }),
      MANY,
    );
  });
});

describe('PR #44 review round 1, should fix 1: input loads fall both inside and outside their probe', () => {
  it('generates both', () => {
    const inputs = sample().flatMap(inputsOf);
    expect(inputs.some((i) => i.load < i.probe.min || i.load > i.probe.max)).toBe(true);
    expect(inputs.some((i) => i.load >= i.probe.min && i.load <= i.probe.max)).toBe(true);
  });
});
