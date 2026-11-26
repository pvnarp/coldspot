import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbBinding } from '../../testing/arbRules';
import { displayNumber } from '../number/format';
import type { NumberFormatSource } from '../number/source';
import type { ResolvedBinding, ResolvedCell } from '../types';
import { ruleSentence } from './ruleSentence';

// Feature: rules-check, Property 1: Rule_Sentence is the template, and deterministic
// Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.8
//
// The oracle below is written separately from the code under test: it builds labels, list joins
// and the six templates by itself from the requirement text. Only the Display_Number of a Bounds
// limit reuses `displayNumber`, because number display has its own property (Properties 3 and 4).

const RUNS = 200;

function label(c: ResolvedCell): string {
  const plain = /^[\p{L}\p{N}_]+$/u.test(c.sheet);
  const name = plain ? c.sheet : `'${c.sheet.split("'").join("''")}'`;
  return `${name}!${c.address}`;
}

function join(labels: string[]): string {
  if (labels.length === 1) return labels[0] ?? '';
  const head = labels.slice(0, -1).join(', ');
  return `${head} and ${labels[labels.length - 1] ?? ''}`;
}

function expected(b: ResolvedBinding, fmt: NumberFormatSource): string {
  switch (b.kind) {
    case 'resort':
      return `${label(b.watched)} should stay the same when the rows of ${label({ sheet: b.block.sheet, address: b.block.topLeft })}:${b.block.bottomRight} are re-sorted.`;
    case 'offsetting':
      return `${label(b.watched)} should stay the same when ${label(b.refund)} refunds an amount and ${label(b.rebooking)} rebooks the same amount, with ${label(b.base.cell)} as the base.`;
    case 'direction':
      return `${label(b.watched)} should never go down when ${label(b.input.cell)} goes up.`;
    case 'bounds': {
      const code = fmt.formatOf(b.watched.sheet, b.watched.address);
      return `${label(b.watched)} should stay between ${displayNumber(b.lower, code)} and ${displayNumber(b.upper, code)}, inclusive, when ${join(b.inputs.map((i) => label(i.cell)))} change.`;
    }
    case 'totals':
      return `${label(b.total)} should equal the sum of ${join(b.rows.map(label))} when ${join(b.inputs.map((i) => label(i.cell)))} change.`;
  }
}

const arbCode: fc.Arbitrary<string | undefined> = fc.constantFrom(
  undefined,
  'General',
  '0.00',
  '#,##0',
  '$#,##0.00',
  '0.0%',
  '[Red]0',
);

describe('Property 1: Rule_Sentence is the template, and deterministic', () => {
  it('equals the separately built template for every kind, with and without a number format', () => {
    fc.assert(
      fc.property(arbBinding, arbCode, (binding, code) => {
        const fmt: NumberFormatSource = { formatOf: () => code };
        expect(ruleSentence(binding, fmt)).toBe(expected(binding, fmt));
      }),
      { numRuns: RUNS },
    );
  });

  it('gives the same text when called twice, and for a structural copy of the binding', () => {
    fc.assert(
      fc.property(arbBinding, (binding) => {
        const fmt: NumberFormatSource = { formatOf: () => '0.00' };
        const first = ruleSentence(binding, fmt);
        expect(ruleSentence(binding, fmt)).toBe(first);
        expect(ruleSentence(structuredClone(binding), fmt)).toBe(first);
      }),
      { numRuns: RUNS },
    );
  });

  it('holds no dash and ends with a full stop', () => {
    fc.assert(
      fc.property(arbBinding, (binding) => {
        const text = ruleSentence(binding, { formatOf: () => undefined });
        expect(text.endsWith('.')).toBe(true);
        // Generated names hold no dashes, so any dash would come from the code.
        expect(/[\u2013\u2014]/.test(text)).toBe(false);
      }),
      { numRuns: RUNS },
    );
  });
});
