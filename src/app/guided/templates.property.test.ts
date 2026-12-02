import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validateBinding } from '../../rules/binding/validate';
import { buildCellIndex } from '../../rules/cellIndex';
import { ruleSentence } from '../../rules/sentence/ruleSentence';
import { noNumberFormats } from '../../rules/number/source';
import { arbTemplateDef } from '../../testing/arbTemplateDef';
import type { TemplateCase } from '../../testing/arbTemplateDef';
import { buildSpec } from './templates';

// Feature: guided-check-ui, Property 19: The template sentence is the spec 2 sentence
// Validates: Requirements 6.4, 6.7, 6.8, 11.1
//
// Limit: runs `buildSpec`, `validateBinding` and `ruleSentence` on generated workbooks of one sheet
// and a few cells. The oracle below is the template table of spec 2 criteria 2.2 to 2.6 written out
// again, with its own Cell_Label and its own reading of the limits as Plain_Numbers. It does not
// import the code under test beyond the builder. The same sentence is the one the RuleTemplate card
// shows (checked in templateParts.test.tsx).

const RUNS = 150;

function label(sheet: string, address: string): string {
  const plain = /^[\p{L}\p{Nd}_]+$/u.test(sheet);
  const name = plain ? sheet : `'${sheet.split("'").join("''")}'`;
  return `${name}!${address}`;
}

function join(items: string[]): string {
  if (items.length === 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] ?? ''}`;
}

// Whole numbers read as Plain_Numbers with two decimals and commas every three digits.
function plain(n: number): string {
  const whole = String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${whole}.00`;
}

// A list slot of a single range "B1:B3" reads as its three cells, in order.
function cellsOf(sheet: string, range: string): string[] {
  const [from = '', to = from] = range.split(':');
  const column = from.replace(/\d+/g, '');
  const first = Number(from.replace(/\D+/g, ''));
  const last = Number(to.replace(/\D+/g, ''));
  const out: string[] = [];
  for (let row = first; row <= last; row += 1) out.push(label(sheet, `${column}${row}`));
  return out;
}

function expected(c: TemplateCase): string {
  const at = (id: string): string => label(c.sheet, c.canonical[id] ?? '');
  switch (c.id) {
    case 'offsetting_pair':
      return `${at('watched')} should stay the same when ${at('refund')} refunds an amount and ${at('rebooking')} rebooks the same amount, with ${at('base')} as the base.`;
    case 'direction':
      return `${at('watched')} should never go down when ${at('input')} goes up.`;
    case 'bounds':
      return `${at('watched')} should stay between ${plain(c.lower)} and ${plain(c.upper)}, inclusive, when ${join(cellsOf(c.sheet, c.canonical.inputs ?? ''))} change.`;
    case 'totals':
      return `${at('total')} should equal the sum of ${join(cellsOf(c.sheet, c.canonical.rows ?? ''))} when ${join(cellsOf(c.sheet, c.canonical.inputs ?? ''))} change.`;
    case 'resort': {
      const [from = '', to = ''] = (c.canonical.sortBlock ?? '').split(':');
      return `${at('watched')} should stay the same when the rows of ${label(c.sheet, from)}:${to} are re-sorted.`;
    }
  }
}

describe('Property 19: the template sentence is the spec 2 sentence', () => {
  it('builds a spec that binds, whose sentence equals the spec 2 template, with the money key rule', () => {
    fc.assert(
      fc.property(arbTemplateDef, (c) => {
        const spec = buildSpec(c.id, c.slots);
        const result = validateBinding(spec, buildCellIndex(c.model));
        expect(result.ok ? [] : result.issues).toEqual([]);
        if (!result.ok) return;
        expect(ruleSentence(result.binding, noNumberFormats)).toBe(expected(c));
        // Requirement 11, criterion 1: `money` only on an offsettingPair spec, true there.
        if (spec.kind === 'unchanged' && spec.pattern === 'offsettingPair') {
          expect(spec.money).toBe(true);
        } else {
          expect('money' in spec).toBe(false);
        }
      }),
      { numRuns: RUNS },
    );
  });
});
