import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbBinding } from '../../testing/arbRules';
import type { NumberFormatSource } from '../number/source';
import type { ResolvedBinding, ResolvedCell } from '../types';
import { ruleSentence } from './ruleSentence';

// Feature: rules-check, Property 1: Rule_Sentence is the template, and deterministic
// Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.8
//
// The oracle below is written separately from the code under test: it builds labels, list joins
// and the six templates by itself from the requirement text. The Display_Numbers of the Bounds
// limits come from a table worked by hand from Requirement 2 (criteria 9 to 11 and 18) and the
// format examples of the design, and the format source gives the Watched_Cell a different code
// from every other cell, so a formatter or a format lookup on the wrong cell fails (PR #57 review
// round 1, blocking 3).

const RUNS = 200;

function label(c: ResolvedCell): string {
  const plain = /^[\p{L}\p{Nd}_]+$/u.test(c.sheet);
  const name = plain ? c.sheet : `'${c.sheet.split("'").join("''")}'`;
  return `${name}!${c.address}`;
}

function join(labels: string[]): string {
  if (labels.length === 1) return labels[0] ?? '';
  const head = labels.slice(0, -1).join(', ');
  return `${head} and ${labels[labels.length - 1] ?? ''}`;
}

// The limits drawn for a Bounds_Rule, and how each reads in each code. A missing code, General and
// an unsupported code give the Plain_Number.
const LIMITS = [0.25, -1234.5, 2.5, 0] as const;
type Limit = (typeof LIMITS)[number];
const PLAIN: Record<Limit, string> = { 0.25: '0.25', [-1234.5]: '-1,234.50', 2.5: '2.50', 0: '0.00' };
const SHOWN: Record<string, Record<Limit, string>> = {
  '0.00': { 0.25: '0.25', [-1234.5]: '-1234.50', 2.5: '2.50', 0: '0.00' },
  '#,##0': { 0.25: '0', [-1234.5]: '-1,235', 2.5: '3', 0: '0' },
  '$#,##0.00': { 0.25: '$0.25', [-1234.5]: '-$1,234.50', 2.5: '$2.50', 0: '$0.00' },
  '0.0%': { 0.25: '25.0%', [-1234.5]: '-123450.0%', 2.5: '250.0%', 0: '0.0%' },
};
// The code every cell other than the Watched_Cell has. It reads differently from each code above.
const DECOY = '0.000000%';

function shownLimit(value: number, code: string | undefined): string {
  const limit = LIMITS.find((l) => l === value);
  if (limit === undefined) throw new Error('the oracle has no reading for this limit');
  return (code === undefined ? undefined : SHOWN[code]?.[limit]) ?? PLAIN[limit];
}

function expected(b: ResolvedBinding, code: string | undefined): string {
  switch (b.kind) {
    case 'resort':
      return `${label(b.watched)} should stay the same when the rows of ${label({ sheet: b.block.sheet, address: b.block.topLeft })}:${b.block.bottomRight} are re-sorted.`;
    case 'offsetting':
      return `${label(b.watched)} should stay the same when ${label(b.refund)} refunds an amount and ${label(b.rebooking)} rebooks the same amount, with ${label(b.base.cell)} as the base.`;
    case 'direction':
      return `${label(b.watched)} should never go down when ${label(b.input.cell)} goes up.`;
    case 'bounds':
      return `${label(b.watched)} should stay between ${shownLimit(b.lower, code)} and ${shownLimit(b.upper, code)}, inclusive, when ${join(b.inputs.map((i) => label(i.cell)))} change.`;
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
      fc.property(arbBinding, arbCode, fc.constantFrom(...LIMITS), fc.constantFrom(...LIMITS), (drawn, code, lower, upper) => {
        const binding: ResolvedBinding = drawn.kind === 'bounds' ? { ...drawn, lower, upper } : drawn;
        const watched = binding.kind === 'totals' ? binding.total : binding.watched;
        const fmt: NumberFormatSource = {
          formatOf: (sheet, address) => (sheet === watched.sheet && address === watched.address ? code : DECOY),
        };
        expect(ruleSentence(binding, fmt)).toBe(expected(binding, code));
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
