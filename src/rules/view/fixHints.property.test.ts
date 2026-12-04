import fc from 'fast-check';
import { describe, it } from 'vitest';
import { BINDING_REASON_ORDER } from '../binding/reasons';
import type { BindingIssue, BindingReasonCode } from '../types';
import { hintsFor } from './fixHints';

// Feature: guided-check-ui, Property 16: Every binding problem gets one fixed hint and fix
// Validates: Requirements 7.1, 7.2, 7.3, 7.8, 7.10, 7.13
// Limit: pure function over generated issues. The oracle is written here: the four fixed sentence
// pairs of criteria 7.4 to 7.7, set checks over BINDING_REASON_ORDER, and a list difference. Whether
// the issues are the ones spec 2 would find is not tested here (spec 2's own tests do that).

const NAMES: Readonly<Record<string, string>> = { refundAmount: 'refund' };
const PARAMETERS = ['watched', 'input', 'base', 'refund', 'rebooking', 'lower', 'upper', 'inputs', 'total', 'rows', 'sortBlock', 'refundAmount'];
const BANNED = /binding|probe_range|probe range|scenario_rejection|scenario rejection/i;

// A sheet name and an address as a user could type them. Letters and digits only, so the label is
// the plain form `Sheet!A1` that spec 2 writes for a plain sheet name.
const arbSheet = fc.stringMatching(/^Zq[0-9]{1,5}$/);
const arbAddress = fc.tuple(fc.constantFrom('A', 'B', 'C', 'AB'), fc.integer({ min: 1, max: 999 })).map(([c, r]) => `${c}${r}`);
const arbSubject = fc.tuple(arbSheet, arbAddress).map(([s, a]) => `${s}!${a}`);
const arbCode = fc.constantFrom(...BINDING_REASON_ORDER);

const arbIssue: fc.Arbitrary<BindingIssue> = fc
  .tuple(fc.constantFrom(...PARAMETERS), arbSubject, fc.uniqueArray(arbCode, { minLength: 1, maxLength: 3 }))
  .map(([parameter, subject, codes]): BindingIssue => {
    const ordered = BINDING_REASON_ORDER.filter((c) => codes.includes(c));
    const [first, ...rest] = ordered;
    return { parameter, subject, reasons: [first as BindingReasonCode, ...rest] };
  });

const arbIssues = fc.array(arbIssue, { minLength: 0, maxLength: 6 });

const FIXED: Readonly<Partial<Record<BindingReasonCode, (subject: string) => [string, string]>>> = {
  formula_cell: (s) => [`${s} holds a formula, so Coldspot cannot change it.`, 'Pick a cell that holds a typed number, such as an amount or a rate.'],
  empty_cell: (s) => [`${s} is empty.`, 'Pick a cell that holds a number.'],
  probe_range_missing: (s) => [`Say which values to try for ${s}.`, 'Fill in from, to and step.'],
  unknown_sheet: (s) => [`This workbook has no sheet named ${s.split('!')[0]}.`, 'Choose a sheet from the list next to the cell.'],
};

describe('Property 16: Every binding problem gets one fixed hint and fix', () => {
  it('gives one hint for each issue, in order, with the typed text, a fix, and no banned word', () => {
    fc.assert(
      fc.property(arbIssues, (issues) => {
        const hints = hintsFor(issues, NAMES);
        if (hints.length !== issues.length) return false;
        return issues.every((issue, i) => {
          const h = hints[i];
          const code = issue.reasons[0];
          if (h === undefined) return false;
          const fixed = FIXED[code]?.(issue.subject);
          const named = code === 'unknown_sheet' ? issue.subject.split('!')[0] ?? '' : issue.subject;
          return (
            h.hint.includes(named) &&
            h.fix.length > 0 &&
            h.slotId.length > 0 &&
            !BANNED.test(h.hint + h.fix) &&
            !BINDING_REASON_ORDER.some((c) => (h.hint + h.fix).includes(c)) &&
            // A fix names no cell: it holds no typed text and no address.
            !h.fix.includes(issue.subject) &&
            !/\b[A-Z]{1,3}[0-9]+\b/.test(h.fix) &&
            (fixed === undefined || (h.hint === fixed[0] && h.fix === fixed[1]))
          );
        });
      }),
      { numRuns: 150 },
    );
  });

  it('is total and distinct over the reasons', () => {
    fc.assert(
      fc.property(arbSubject, (subject) => {
        const templates = new Set<string>();
        const fixes = new Set<string>();
        for (const code of BINDING_REASON_ORDER) {
          const [h] = hintsFor([{ parameter: 'watched', subject, reasons: [code] }], NAMES);
          if (h === undefined || h.hint === '' || h.fix === '') return false;
          // The hint with the typed text taken out is its template. Take the sheet out first for the unknown sheet.
          const sheet = subject.split('!')[0] ?? '';
          templates.add(h.hint.split(subject).join('{}').split(sheet).join('{}'));
          fixes.add(h.fix);
        }
        return templates.size === BINDING_REASON_ORDER.length && fixes.size === BINDING_REASON_ORDER.length;
      }),
      { numRuns: 100 },
    );
  });

  it('after some problems are fixed, the hints are the old list minus the fixed ones', () => {
    fc.assert(
      fc.property(arbIssues, fc.array(fc.boolean(), { maxLength: 6 }), (issues, drops) => {
        const kept = issues.filter((_, i) => drops[i] !== true);
        const before = hintsFor(issues, NAMES);
        const after = hintsFor(kept, NAMES);
        const expected = before.filter((_, i) => drops[i] !== true);
        return JSON.stringify(after) === JSON.stringify(expected);
      }),
      { numRuns: 150 },
    );
  });
});
