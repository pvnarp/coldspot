import { describe, expect, it } from 'vitest';
import type { EngineFailure } from './rejections';

// Owner's call, 2026-11-26 (docs/decisions.md): remove the unused worker_terminated variant. Its
// banner was dropped in IAC-622, and EngineClient reports a termination as a worker error. The
// record below has one key per kind, so a kind added or left behind fails the type check.
const KINDS: Record<EngineFailure['kind'], true> = {
  worker_error: true,
  timeout: true,
  fault: true,
  unsupported_browser: true,
};

describe('EngineFailure kinds', () => {
  it('are the four the page can report', () => {
    expect(Object.keys(KINDS).sort()).toEqual(['fault', 'timeout', 'unsupported_browser', 'worker_error']);
  });
});
