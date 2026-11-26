/**
 * Unit tests for observed values and equality (Requirement 9, criteria 1 to 4).
 */
import { describe, expect, it } from 'vitest';
import type { CellResult } from '../../model/results';
import { EQUALITY_TOLERANCE } from '../types';
import { toObserved, valuesEqual } from './observed';
import type { Observed } from './observed';

const num = (value: number): Observed => ({ kind: 'number', value });
const text = (value: string): Observed => ({ kind: 'text', value });

describe('toObserved', () => {
  it('maps each value kind', () => {
    expect(toObserved({ kind: 'value', value: 3 })).toEqual(num(3));
    expect(toObserved({ kind: 'value', value: '' })).toEqual(text(''));
    expect(toObserved({ kind: 'value', value: true })).toEqual({ kind: 'boolean', value: true });
    expect(toObserved({ kind: 'value', value: null })).toEqual({ kind: 'empty' });
    expect(toObserved({ kind: 'error', code: '#N/A' })).toEqual({ kind: 'error', code: '#N/A' });
  });

  it('never turns a cannot-test result into an Observed', () => {
    const r: CellResult = { kind: 'cannotTest', reasons: [{ type: 'oneCellLookup' }] };
    expect(toObserved(r)).toBe('cannotTest');
  });
});

describe('valuesEqual', () => {
  it('uses the tolerance as an inclusive limit', () => {
    expect(EQUALITY_TOLERANCE).toBe(0.000001);
    expect(valuesEqual(num(1), num(1.000001))).toBe(true);
    expect(valuesEqual(num(1), num(1.0000011))).toBe(false);
  });

  it('counts letter case in text', () => {
    expect(valuesEqual(text('a'), text('A'))).toBe(false);
    expect(valuesEqual(text('a'), text('a'))).toBe(true);
  });

  it('compares booleans exactly and never with numbers', () => {
    expect(valuesEqual({ kind: 'boolean', value: true }, num(1))).toBe(false);
    expect(valuesEqual({ kind: 'boolean', value: true }, { kind: 'boolean', value: true })).toBe(true);
    expect(valuesEqual({ kind: 'boolean', value: true }, { kind: 'boolean', value: false })).toBe(false);
  });

  it('treats empty as equal only to empty, and zero-length text as text', () => {
    expect(valuesEqual({ kind: 'empty' }, { kind: 'empty' })).toBe(true);
    expect(valuesEqual({ kind: 'empty' }, text(''))).toBe(false);
    expect(valuesEqual(text(''), { kind: 'empty' })).toBe(false);
    expect(valuesEqual({ kind: 'empty' }, num(0))).toBe(false);
  });

  it('compares errors by code', () => {
    expect(valuesEqual({ kind: 'error', code: '#N/A' }, { kind: 'error', code: '#N/A' })).toBe(true);
    expect(valuesEqual({ kind: 'error', code: '#N/A' }, { kind: 'error', code: '#DIV/0!' })).toBe(false);
    expect(valuesEqual({ kind: 'error', code: '#N/A' }, text('#N/A'))).toBe(false);
  });
});
