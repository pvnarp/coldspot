// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeClipboard } from './copyText';

// Task 16.7 (Requirement 13, criteria 9 and 10; design "Clipboard"). A fake `navigator.clipboard`.
// Limit: the real browser's permission and focus rules are not exercised (browser tests, group 28).

function setClipboard(value: unknown): void {
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
}

afterEach(() => {
  setClipboard(undefined);
  vi.restoreAllMocks();
});

describe('writeClipboard', () => {
  it('writes the text and returns true', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    setClipboard({ writeText });
    expect(await writeClipboard('a = 1')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('a = 1');
  });

  it('returns false when the API is missing', async () => {
    setClipboard(undefined);
    expect(await writeClipboard('x')).toBe(false);
  });

  it('returns false when the write rejects, and logs nothing', async () => {
    setClipboard({ writeText: () => Promise.reject(new Error('marker-secret-text')) });
    const spies = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'log')].map((s) =>
      s.mockImplementation(() => undefined),
    );
    expect(await writeClipboard('x')).toBe(false);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
