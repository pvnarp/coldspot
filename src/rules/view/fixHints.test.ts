import { afterEach, describe, expect, it, vi } from 'vitest';
import { BINDING_REASON_ORDER } from '../binding/reasons';
import type { BindingIssue, BindingReasonCode } from '../types';
import { hintsFor } from './fixHints';

// Task 10.1 (Requirement 7, criteria 1 to 8 and 12). Limit: pure function, literal issues. The four
// sentence pairs of criteria 4 to 7 are written again here, not read from the module.

afterEach(() => vi.restoreAllMocks());

const NAMES: Readonly<Record<string, string>> = { refundAmount: 'refund' };

function issue(code: BindingReasonCode, subject = 'Sheet1!B2', parameter = 'watched'): BindingIssue {
  return { parameter, subject, reasons: [code] };
}

describe('hintsFor, one case for each reason code (7.3)', () => {
  it.each(BINDING_REASON_ORDER)('gives a non empty hint and fix for %s', (code) => {
    const [hint] = hintsFor([issue(code)], NAMES);
    expect(hint).toBeDefined();
    expect(hint?.hint.length).toBeGreaterThan(0);
    expect(hint?.fix.length).toBeGreaterThan(0);
    expect(hint?.slotId.length).toBeGreaterThan(0);
  });

  it('gives a different hint and a different fix to every reason', () => {
    const hints = BINDING_REASON_ORDER.map((code) => hintsFor([issue(code, 'X')], NAMES)[0]);
    expect(new Set(hints.map((h) => h?.hint)).size).toBe(BINDING_REASON_ORDER.length);
    expect(new Set(hints.map((h) => h?.fix)).size).toBe(BINDING_REASON_ORDER.length);
  });

  it('holds no reason code and none of the banned words, and no fix names a cell', () => {
    for (const code of BINDING_REASON_ORDER) {
      const [hint] = hintsFor([issue(code, 'Sheet1!B2')], NAMES);
      const text = `${hint?.hint} ${hint?.fix}`;
      expect(text).not.toContain(code);
      expect(text).not.toMatch(/binding|probe_range|probe range|scenario_rejection|scenario rejection/i);
      expect(hint?.fix).not.toMatch(/\b[A-Za-z]{1,3}[0-9]+\b/);
      expect(hint?.fix).not.toContain('Sheet1');
    }
  });
});

describe('the four fixed sentence pairs (7.4 to 7.7)', () => {
  it('formula cell', () => {
    expect(hintsFor([issue('formula_cell', 'Sheet1!B2')], NAMES)).toEqual([
      {
        slotId: 'watched',
        hint: 'Sheet1!B2 holds a formula, so Coldspot cannot change it.',
        fix: 'Pick a cell that holds a typed number, such as an amount or a rate.',
      },
    ]);
  });

  it('empty cell', () => {
    const [h] = hintsFor([issue('empty_cell', 'Sheet1!C3')], NAMES);
    expect(h?.hint).toBe('Sheet1!C3 is empty.');
    expect(h?.fix).toBe('Pick a cell that holds a number.');
  });

  it('missing probe range, on the range fields of the slot', () => {
    const [h] = hintsFor([issue('probe_range_missing', 'Sheet1!B2', 'input')], NAMES);
    expect(h).toEqual({
      slotId: 'input.range',
      hint: 'Say which values to try for Sheet1!B2.',
      fix: 'Fill in from, to and step.',
    });
  });

  it('unknown sheet, naming the sheet as typed', () => {
    const [h] = hintsFor([issue('unknown_sheet', 'Nope!B2')], NAMES);
    expect(h?.hint).toBe('This workbook has no sheet named Nope.');
    expect(h?.fix).toBe('Choose a sheet from the list next to the cell.');
    const [quoted] = hintsFor([issue('unknown_sheet', "'My ''Sheet'''!B2")], NAMES);
    expect(quoted?.hint).toBe("This workbook has no sheet named My 'Sheet'.");
  });
});

describe('where a hint points', () => {
  it('uses the parameter as the slot, or the name given for it', () => {
    expect(hintsFor([issue('empty_cell', 'S!A1', 'rebooking')], NAMES)[0]?.slotId).toBe('rebooking');
    expect(hintsFor([issue('negative_refund_amount', 'S!A1', 'refundAmount')], NAMES)[0]?.slotId).toBe('refund.range');
  });

  it('points a probe reason at the range fields and a number reason on a bound at the number', () => {
    expect(hintsFor([issue('min_above_max', 'S!A1', 'inputs')], NAMES)[0]?.slotId).toBe('inputs.range');
    expect(hintsFor([issue('resolution_not_positive', 'S!A1', 'base')], NAMES)[0]?.slotId).toBe('base.range');
    expect(hintsFor([issue('non_finite_number', 'NaN', 'lower')], NAMES)[0]?.slotId).toBe('lower');
    expect(hintsFor([issue('non_finite_number', 'S!A1', 'inputs')], NAMES)[0]?.slotId).toBe('inputs.range');
    expect(hintsFor([issue('lower_above_upper', '9', 'lower')], NAMES)[0]?.slotId).toBe('lower');
  });
});

describe('order and the first reason', () => {
  it('keeps the order of the issues it is given', () => {
    const list = [issue('empty_cell', 'S!A1', 'input'), issue('unknown_sheet', 'Q!B1', 'watched')];
    expect(hintsFor(list, NAMES).map((h) => h.slotId)).toEqual(['input', 'watched']);
  });

  it('gives no hint for no issue', () => {
    expect(hintsFor([], NAMES)).toEqual([]);
  });

  it('writes one hint for an issue with several reasons, from the first one', () => {
    const both: BindingIssue = { parameter: 'watched', subject: 'Nope!B2', reasons: ['unknown_sheet', 'invalid_address'] };
    expect(hintsFor([both], NAMES)).toHaveLength(1);
    expect(hintsFor([both], NAMES)[0]?.hint).toContain('no sheet named Nope');
  });
});

describe('a reason code outside the union (the guard path)', () => {
  // Only runCheck.ts may import safeLog inside src/rules, so the module calls `onMissing` and the
  // caller (App) writes the one record.
  it('gives the fixed fallback and calls onMissing once, writing nothing itself', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onMissing = vi.fn();
    const bad = { parameter: 'watched', subject: 'SECRET!B2', reasons: ['made_up'] } as unknown as BindingIssue;
    expect(hintsFor([bad], NAMES, onMissing)).toEqual([
      { slotId: 'watched', hint: 'This rule needs a fix.', fix: 'Check each cell and number of the rule.' },
    ]);
    expect(onMissing).toHaveBeenCalledTimes(1);
    expect(onMissing).toHaveBeenCalledWith();
    expect(spy).not.toHaveBeenCalled();
  });
});
