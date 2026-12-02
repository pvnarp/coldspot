import { afterEach, describe, expect, it, vi } from 'vitest';
import { logFixHintMissing } from './safeLog';

// PR #87 fix round 1, Codex finding 4 (spec 3 task 10.1; design error table, "A reason code with no
// table entry"). The record is checked on the console, not through a callback.

afterEach(() => vi.restoreAllMocks());

describe('logFixHintMissing', () => {
  it('writes one console record with the category fix_hint_missing and a known code, and nothing else', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    logFixHintMissing();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith({ category: 'fix_hint_missing', code: 'rules_exception' });
  });
});
