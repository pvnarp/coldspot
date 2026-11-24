import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { logFault } from './safeLog';
import type { Fault } from '../worker/protocol';

const MARKER = 'MARKER-cell-text-1234';

let error: MockInstance;
let others: MockInstance[];

beforeEach(() => {
  error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  others = (['log', 'warn', 'info', 'debug', 'trace', 'dir'] as const).map((name) =>
    vi.spyOn(console, name).mockImplementation(() => undefined),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

function expectOneRecord(record: unknown): void {
  expect(error).toHaveBeenCalledTimes(1);
  const args: unknown[] = error.mock.calls[0] ?? [];
  expect(args).toHaveLength(1);
  expect(args[0]).toEqual(record);
  expect(Object.keys(args[0] as object)).toEqual(['category', 'code']);
  expect(Object.getPrototypeOf(args[0])).toBe(Object.prototype);
  for (const spy of others) expect(spy).not.toHaveBeenCalled();
}

describe('logFault', () => {
  it('writes exactly one record with the category and the code', () => {
    logFault({ category: 'engine', code: 'run_exception' });
    expectOneRecord({ category: 'engine', code: 'run_exception' });
  });

  it('logs restore_exception', () => {
    logFault({ category: 'engine', code: 'restore_exception' });
    expectOneRecord({ category: 'engine', code: 'restore_exception' });
  });

  it('drops extra fields, nested objects and marker text', () => {
    const fault = {
      category: 'import',
      code: 'load_exception',
      message: MARKER,
      stack: MARKER,
      nested: { deep: { text: MARKER } },
      list: [MARKER],
    } as unknown as Fault;
    logFault(fault);
    expectOneRecord({ category: 'import', code: 'load_exception' });
    expect(JSON.stringify(error.mock.calls)).not.toContain(MARKER);
  });

  it('does not copy a getter or a marker held in the category or the code', () => {
    const withGetters = {
      get category(): string {
        return MARKER;
      },
      get code(): string {
        return MARKER;
      },
      get message(): string {
        return MARKER;
      },
    } as unknown as Fault;
    logFault(withGetters);
    expectOneRecord({ category: 'unknown', code: 'unknown' });
    expect(JSON.stringify(error.mock.calls)).not.toContain(MARKER);
  });

  it('replaces an object, an error or a missing value in a field with unknown', () => {
    logFault({ category: new Error(MARKER), code: { text: MARKER } } as unknown as Fault);
    expectOneRecord({ category: 'unknown', code: 'unknown' });
    error.mockClear();
    logFault({} as unknown as Fault);
    expectOneRecord({ category: 'unknown', code: 'unknown' });
  });
});
