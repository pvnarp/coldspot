import { describe, expect, it } from 'vitest';
import type { BindingIssue } from '../../rules/types';
import { hintsFor } from '../../rules/view/fixHints';
import { PARAMETER_SLOTS, presentedIssues, rangeFaultsOf } from './fixCheck';

// PR #92 fix round 1, findings 3 and 4 (Requirement 7, criteria 2 and 9). Limit: literal issues in
// the shape spec 2's `validateBinding` returns; the App level cases are in `App.fix.round1.test.tsx`.

const nonFinite = (parameter: string, subject: string): BindingIssue => ({
  parameter,
  subject,
  reasons: ['non_finite_number'],
});

describe('presentedIssues: the hint names the text as typed (7.2)', () => {
  it('replaces NaN with the text typed in a Bounds number', () => {
    const issues = presentedIssues([nonFinite('lower', 'NaN')], { lower: 'abc', upper: '10' });
    expect(hintsFor(issues, PARAMETER_SLOTS)[0]?.hint).toBe('abc is not a number Coldspot can use.');
  });

  it('keeps the spelling typed for a lower number that is above the upper one', () => {
    const issue: BindingIssue = { parameter: 'lower', subject: '5', reasons: ['lower_above_upper'] };
    const out = presentedIssues([issue], { lower: '5.0', upper: '1' });
    expect(out[0]?.subject).toBe('5.0');
  });

  it('names a typed Probe_Range text that is not a number, never NaN', () => {
    const slots = { 'input.min': 'abc', 'input.max': '3', 'input.step': '1' };
    const out = presentedIssues([nonFinite('input', 'Sheet1!A1')], slots);
    expect(hintsFor(out, PARAMETER_SLOTS)[0]?.hint).toBe('abc is not a number Coldspot can use.');
  });

  it('names the refund amount text through the refund slot', () => {
    const slots = { 'refund.min': '0', 'refund.max': '1e999', 'refund.step': '1' };
    const out = presentedIssues([nonFinite('refundAmount', 'Sheet1!C2')], slots);
    expect(out[0]?.subject).toBe('1e999');
  });

  it('never leaves NaN in a hint for a blank Bounds number', () => {
    const out = presentedIssues([nonFinite('upper', 'NaN')], { lower: '1', upper: '' });
    expect(out[0]?.subject).not.toContain('NaN');
  });

  it('leaves every other issue as it is', () => {
    const issue: BindingIssue = { parameter: 'watched', subject: 'Sheet1!Q99', reasons: ['empty_cell'] };
    expect(presentedIssues([issue], {})).toEqual([issue]);
  });
});

describe('rangeFaultsOf: only the fields at fault (7.9)', () => {
  const slots = { 'input.min': '0', 'input.max': '3', 'input.step': '0' };
  const issue = (reason: BindingIssue['reasons'][number], parameter = 'input'): BindingIssue => ({
    parameter,
    subject: 'Sheet1!A1',
    reasons: [reason],
  });

  it('marks only the step for a step that is not above zero', () => {
    expect(rangeFaultsOf([issue('resolution_not_positive')], slots)).toEqual({ 'input.range': ['step'] });
  });

  it('marks from and to for a minimum above the maximum', () => {
    expect(rangeFaultsOf([issue('min_above_max')], slots)).toEqual({ 'input.range': ['from', 'to'] });
  });

  it('marks from for a negative refund amount, under the refund slot', () => {
    expect(rangeFaultsOf([issue('negative_refund_amount', 'refundAmount')], slots)).toEqual({ 'refund.range': ['from'] });
  });

  it('marks only the fields whose text is not a number', () => {
    const typed = { 'input.min': 'abc', 'input.max': '3', 'input.step': '' };
    expect(rangeFaultsOf([issue('non_finite_number')], typed)).toEqual({ 'input.range': ['from', 'step'] });
  });

  it('marks all three for a missing range', () => {
    expect(rangeFaultsOf([issue('probe_range_missing')], slots)).toEqual({ 'input.range': ['from', 'to', 'step'] });
  });

  it('joins the fields of two reasons of one range', () => {
    const both: BindingIssue = { parameter: 'input', subject: 'x', reasons: ['min_above_max', 'resolution_not_positive'] };
    expect(rangeFaultsOf([both], slots)).toEqual({ 'input.range': ['from', 'to', 'step'] });
  });

  it('says nothing about a slot that is not a range', () => {
    expect(rangeFaultsOf([issue('empty_cell', 'watched')], slots)).toEqual({});
  });
});
