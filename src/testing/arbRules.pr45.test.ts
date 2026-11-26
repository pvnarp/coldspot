import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellModel } from '../model/workbook';
import { expandRange } from '../rules/address/expand';
import { validateBinding } from '../rules/binding/validate';
import { sheetKey } from '../rules/cellIndex';
import type { CellInput, RangeInput, RuleSpec } from '../rules/types';
import { arbFaultyRule, arbRule } from './arbRules';
import type { RuleCase } from './arbRules';

// PR #45 review round 1, should fix 1 and 2: the generators for Property 7 (task 8.5).

const RUNS = { numRuns: 300 };

function cellsOf(spec: RuleSpec): { inputs: Array<CellInput | RangeInput>; block?: RangeInput; outputs: Array<CellInput | RangeInput> } {
  switch (spec.kind) {
    case 'unchanged':
      return spec.pattern === 'resort'
        ? { inputs: [], block: spec.sortBlock, outputs: [spec.watched] }
        : { inputs: [spec.base.cell, spec.refund, spec.rebooking], outputs: [spec.watched] };
    case 'direction':
      return { inputs: [spec.input.cell], outputs: [spec.watched] };
    case 'bounds':
      return { inputs: spec.inputs.map((e) => e.target), outputs: [spec.watched] };
    case 'totals':
      return { inputs: spec.inputs.map((e) => e.target), outputs: [spec.total, ...spec.rows] };
  }
}

function modelCells({ model }: RuleCase, ref: CellInput | RangeInput): Array<CellModel | undefined> {
  const sheet = model.sheets.find((s) => sheetKey(s.name) === sheetKey(ref.sheet));
  const text = 'address' in ref ? ref.address : ref.range;
  const expanded = expandRange(sheetKey(ref.sheet), text);
  if (sheet === undefined || !expanded.ok) return [undefined];
  return expanded.cells.map((address) => sheet.cells.find((c) => c.address === address));
}

describe('PR #45 review round 1, should fix 1: arbRule names cells the model holds, of the kind each part needs', () => {
  it('has number constants as Input_Cells, usable constants in the Sort_Block, and listed output cells, and validates', () => {
    fc.assert(
      fc.property(arbRule, (rule) => {
        const { inputs, block, outputs } = cellsOf(rule.spec);
        for (const ref of inputs) {
          for (const c of modelCells(rule, ref)) expect(c?.kind === 'constant' && c.value.type === 'number').toBe(true);
        }
        if (block !== undefined) {
          for (const c of modelCells(rule, block)) expect(c?.kind === 'constant' && c.value.type !== 'error').toBe(true);
        }
        for (const ref of outputs) for (const c of modelCells(rule, ref)) expect(c).toBeDefined();
        expect(validateBinding(rule.spec, rule.index).ok).toBe(true);
      }),
      RUNS,
    );
  });
});

describe('PR #45 review round 1, should fix 2: arbFaultyRule records only faults the faulty rule still has', () => {
  it('gives every recorded code among the reasons of the faulty rule', () => {
    fc.assert(
      fc.property(arbFaultyRule, ({ index, faulty, faults }) => {
        const result = validateBinding(faulty, index);
        expect(result.ok).toBe(false);
        const reasons = new Set(result.ok ? [] : result.issues.flatMap((i) => i.reasons));
        for (const code of faults) expect(reasons).toContain(code);
      }),
      { numRuns: 1000 },
    );
  });

  const sample = fc.sample(arbFaultyRule, { numRuns: 3000, seed: 45 });

  it('puts several reasons on one item for some rules', () => {
    expect(
      sample.some(({ index, faulty }) => {
        const result = validateBinding(faulty, index);
        return !result.ok && result.issues.some((i) => i.reasons.length > 1);
      }),
    ).toBe(true);
  });

  it('targets array formula interiors and a Resort Watched_Cell inside its block', () => {
    const texts = sample.map(({ faulty }) => JSON.stringify(faulty));
    expect(texts.some((t) => t.includes('"G2"'))).toBe(true);
    expect(texts.some((t) => t.includes('"G2:G3"'))).toBe(true);
    expect(
      sample.some(
        ({ faulty, faults }) =>
          faulty.kind === 'unchanged' && faulty.pattern === 'resort' && faults.includes('cell_used_twice'),
      ),
    ).toBe(true);
  });

  it('copies a list entry other than the first as a duplicate', () => {
    expect(
      sample.some(({ valid, faulty }) => {
        if (faulty.kind !== 'bounds' || valid.kind !== 'bounds' || faulty.inputs.length <= valid.inputs.length) return false;
        const last = JSON.stringify(faulty.inputs[faulty.inputs.length - 1]);
        return faulty.inputs.slice(1, valid.inputs.length).some((e) => JSON.stringify(e) === last) && JSON.stringify(faulty.inputs[0]) !== last;
      }),
    ).toBe(true);
  });
});
