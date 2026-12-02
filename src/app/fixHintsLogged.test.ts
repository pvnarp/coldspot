import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BindingIssue } from '../rules/types';
import { hintsForLogged } from './fixHintsLogged';

// PR #87 fix round 1, Codex finding 4 (spec 3 task 10.1). The Fix_Screen (task 10.3) calls this
// wrapper, so the guard path writes one safeLog record and the record holds no workbook text.

afterEach(() => vi.restoreAllMocks());

const bad = (subject: string): BindingIssue =>
  ({ parameter: 'watched', subject, reasons: ['made_up'] }) as unknown as BindingIssue;

describe('hintsForLogged', () => {
  it('writes one fix_hint_missing record, with no cell text, for a code outside the union', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const out = hintsForLogged([bad('SECRET!B2')], {});
    expect(out).toEqual([{ slotId: 'watched', hint: 'This rule needs a fix.', fix: 'Check each cell and number of the rule.' }]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith({ category: 'fix_hint_missing', code: 'rules_exception' });
    expect(JSON.stringify(spy.mock.calls)).not.toContain('SECRET');
  });

  it('writes one record for a call, even when several issues have a bad code', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    hintsForLogged([bad('A!A1'), bad('A!A2')], {});
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('writes nothing for issues with a known code', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const ok: BindingIssue = { parameter: 'watched', subject: 'S!A1', reasons: ['empty_cell'] };
    expect(hintsForLogged([ok], {})[0]?.hint).toBe('S!A1 is empty.');
    expect(spy).not.toHaveBeenCalled();
  });
});
