import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isPlainData } from '../model/isPlainData';
import type { ResolvedBinding, ResolvedInput, ResolvedProbe } from '../rules/types';
import { arbBinding, arbProbeRange, arbResolvedCell } from './arbRules';

const RUNS = { numRuns: 200 };

function inputsOf(binding: ResolvedBinding): ResolvedInput[] {
  switch (binding.kind) {
    case 'direction':
      return [binding.input];
    case 'offsetting':
      return [binding.base];
    case 'bounds':
    case 'totals':
      return binding.inputs;
    case 'resort':
      return [];
  }
}

function probesOf(binding: ResolvedBinding): ResolvedProbe[] {
  const probes = inputsOf(binding).map((input) => input.probe);
  return binding.kind === 'offsetting' ? [...probes, binding.refundAmount] : probes;
}

describe('arbRules generators', () => {
  it('arbProbeRange keeps min not above max and resolution above 0', () => {
    fc.assert(
      fc.property(arbProbeRange, (probe) => {
        expect(probe.min).toBeLessThanOrEqual(probe.max);
        expect(probe.resolution).toBeGreaterThan(0);
        expect(Number.isFinite(probe.min)).toBe(true);
        expect(Number.isFinite(probe.max)).toBe(true);
        expect(Number.isFinite(probe.resolution)).toBe(true);
        expect(isPlainData(probe)).toBe(true);
      }),
      RUNS,
    );
  });

  it('arbProbeRange produces decimals, negatives and a huge number of grid points', () => {
    const probes = fc.sample(arbProbeRange, { numRuns: 500, seed: 7 });
    expect(probes.some((p) => !Number.isInteger(p.min) || !Number.isInteger(p.resolution))).toBe(true);
    expect(probes.some((p) => p.min < 0)).toBe(true);
    expect(probes.some((p) => (p.max - p.min) / p.resolution > 1e6)).toBe(true);
  });

  it('arbResolvedCell produces names with spaces, quotes and non-ASCII letters', () => {
    const names = fc.sample(arbResolvedCell, { numRuns: 500, seed: 7 }).map((c) => c.sheet);
    expect(names.some((n) => n.includes(' '))).toBe(true);
    expect(names.some((n) => n.includes("'"))).toBe(true);
    // A non-ASCII letter, so `Q\u00b2` alone does not satisfy it (PR #57 review round 2, should fix 5).
    expect(names.some((n) => [...n].some((ch) => ch.charCodeAt(0) > 127 && /\p{L}/u.test(ch)))).toBe(true);
    expect(names.some((n) => n.includes('\u00b2'))).toBe(true);
  });

  it('generated bindings satisfy the type invariants', () => {
    fc.assert(
      fc.property(arbBinding, (binding) => {
        for (const probe of probesOf(binding)) {
          expect(probe.min).toBeLessThanOrEqual(probe.max);
          expect(probe.resolution).toBeGreaterThan(0);
        }
        if (binding.kind === 'bounds') {
          expect(binding.lower).toBeLessThanOrEqual(binding.upper);
          expect(binding.inputs.length).toBeGreaterThan(0);
        }
        if (binding.kind === 'totals') {
          expect(binding.rows.length).toBeGreaterThan(0);
          expect(binding.inputs.length).toBeGreaterThan(0);
        }
        if (binding.kind === 'resort') {
          const { block } = binding;
          expect(block.rows).toBeGreaterThanOrEqual(2);
          expect(block.cells.length).toBe(block.rows * block.cols);
          expect(block.loads.length).toBe(block.cells.length);
        }
      }),
      RUNS,
    );
  });

  it('generated bindings are plain data', () => {
    fc.assert(
      fc.property(arbBinding, (binding) => {
        expect(isPlainData(binding)).toBe(true);
      }),
      RUNS,
    );
  });

  it('generates every kind, with loadDerived both absent and positive, never undefined', () => {
    const bindings = fc.sample(arbBinding, { numRuns: 1000, seed: 7 });
    const kinds = new Set(bindings.map((b) => b.kind));
    expect([...kinds].sort()).toEqual(['bounds', 'direction', 'offsetting', 'resort', 'totals']);
    const offsetting = bindings.flatMap((b) => (b.kind === 'offsetting' ? [b] : []));
    expect(offsetting.some((b) => !('loadDerived' in b))).toBe(true);
    expect(offsetting.some((b) => b.loadDerived !== undefined && b.loadDerived > 0)).toBe(true);
    expect(offsetting.every((b) => !('loadDerived' in b) || b.loadDerived !== undefined)).toBe(true);
  });
});
