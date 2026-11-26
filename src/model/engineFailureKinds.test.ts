import { describe, expect, it } from 'vitest';
import type { EngineFailure } from './rejections';

// Keep one key for every EngineFailure kind, so the type check catches a kind added or removed
// (owner's call, 2026-11-26, in docs/decisions.md).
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
