import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { LOG_CODES, logFault } from './safeLog';
import type { LogFault } from './safeLog';
import { FAULT_CATEGORIES, FAULT_CODES } from '../worker/protocol';
import type { Fault } from '../worker/protocol';

const MARKER = 'MARKER-cell-text-1234';

let error: MockInstance;
let others: MockInstance[];

// Every console writer except error, which carries the one allowed record.
const OTHER_WRITERS = [
  'log',
  'warn',
  'info',
  'debug',
  'trace',
  'dir',
  'dirxml',
  'table',
  'assert',
  'group',
  'groupCollapsed',
  'groupEnd',
  'count',
  'countReset',
  'time',
  'timeLog',
  'timeEnd',
  'clear',
] as const;

beforeEach(() => {
  error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  others = OTHER_WRITERS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
});

afterEach(() => {
  vi.restoreAllMocks();
});

function expectOneRecord(record: unknown): void {
  expect(error).toHaveBeenCalledTimes(1);
  const args: unknown[] = error.mock.calls[0] ?? [];
  expect(args).toHaveLength(1);
  expect(args[0]).toEqual(record);
  expect(Reflect.ownKeys(args[0] as object)).toEqual(['category', 'code']);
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

  // PR #24 review round 1, blocking 1: every (category, code) pair of the last column of the design's
  // error table (Error Handling) logs unchanged. The row each pair comes from is in the comment.
  const TABLE_ROWS: ReadonlyArray<readonly [LogFault['category'], LogFault['code']]> = [
    // "Exception during load or run, allocation failure, #LIC! value": { category: 'engine', code }
    ['engine', 'load_exception'],
    ['engine', 'run_exception'],
    ['engine', 'out_of_memory'],
    ['engine', 'license'],
    // "The restore after a Scenario_Run throws ..."
    ['engine', 'restore_exception'],
    // "Worker error or messageerror, termination"
    ['engine', 'worker_error'],
    // "No answer in 10 000 ms"
    ['engine', 'timeout'],
    // "Worker undefined"
    ['engine', 'unsupported_browser'],
    // "Code in the Engine_Worker or the Import_Worker calls one of the Disabled_Network_APIs"
    ['engine', 'network_disabled'],
    ['import', 'network_disabled'],
    // "Truncated, corrupt, ... Import_Worker error": { category: 'import', code } for worker failures
    ['import', 'load_exception'],
    ['import', 'out_of_memory'],
    ['import', 'unexpected_message'],
    // Task 18.1: an unknown message sent to the engine.
    ['engine', 'unexpected_message'],
    // "The Import_Worker takes longer than 30 000 ms"
    ['import', 'timeout'],
    // "Reading a dropped or chosen file into bytes takes longer than 15 000 ms"
    ['import', 'read_timeout'],
    // "Fetching a bundled sample into bytes takes longer than 15 000 ms"
    ['import', 'fetch_timeout'],
    // "A sample fetch fails ..." and "The selected bundled sample file is missing"
    ['import', 'fetch_failed'],
    // Protocol category of the design's FaultCategory, with the unexpected_message fault code.
    ['protocol', 'unexpected_message'],
  ];

  it.each(TABLE_ROWS.map((row) => [`${row[0]}/${row[1]}`, row] as const))(
    'logs %s unchanged',
    (_label, [category, code]) => {
      logFault({ category, code });
      expectOneRecord({ category, code });
    },
  );

  it('has the log codes of the design table: the worker codes and six more', () => {
    expect([...LOG_CODES]).toEqual([
      ...FAULT_CODES,
      'worker_error',
      'timeout',
      'unsupported_browser',
      'read_timeout',
      'fetch_timeout',
      'fetch_failed',
    ]);
    expect(LOG_CODES).toHaveLength(14);
  });

  // Task 3.2 (CR-5): the rules category and code.
  it('logs rules/rules_exception as one record of the category and the code', () => {
    logFault({ category: 'rules', code: 'rules_exception' });
    expectOneRecord({ category: 'rules', code: 'rules_exception' });
  });

  it('logs rules/rules_exception with extra fields dropped', () => {
    logFault({
      category: 'rules',
      code: 'rules_exception',
      message: MARKER,
      stack: MARKER,
    } as unknown as Fault);
    expectOneRecord({ category: 'rules', code: 'rules_exception' });
    expect(JSON.stringify(error.mock.calls)).not.toContain(MARKER);
  });

  it('keeps the unknown replacement for a code outside the table, such as import_timeout', () => {
    logFault({ category: 'import', code: 'import_timeout' } as unknown as Fault);
    expectOneRecord({ category: 'import', code: 'unknown' });
  });

  it('has no worker-only code set: a log code that is not a FaultCode is rejected by the type of Fault', () => {
    // @ts-expect-error fetch_failed is a log code, not a worker FaultCode
    const notAFault: Fault = { category: 'import', code: 'fetch_failed' };
    expect(notAFault.code).toBe('fetch_failed');
  });

  it('does not accept a code outside the log codes at the type level', () => {
    // @ts-expect-error import_timeout is produced by the client and is not a log code
    const bad: LogFault = { category: 'import', code: 'import_timeout' };
    expect(bad.code).toBe('import_timeout');
  });

  // PR #24 review round 1, should fix 3: one record even when reading the input throws.
  it('writes one unknown record for null and for undefined', () => {
    logFault(null as unknown as Fault);
    expectOneRecord({ category: 'unknown', code: 'unknown' });
    error.mockClear();
    logFault(undefined as unknown as Fault);
    expectOneRecord({ category: 'unknown', code: 'unknown' });
  });

  it('writes one unknown record for a revoked proxy', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    logFault(proxy as unknown as Fault);
    expectOneRecord({ category: 'unknown', code: 'unknown' });
  });

  it('writes one record when a getter throws, and keeps the other field', () => {
    logFault({
      get category(): string {
        throw new Error(MARKER);
      },
      code: 'run_exception',
    } as unknown as Fault);
    expectOneRecord({ category: 'unknown', code: 'run_exception' });
    error.mockClear();
    logFault({
      category: 'engine',
      get code(): string {
        throw new Error(MARKER);
      },
    } as unknown as Fault);
    expectOneRecord({ category: 'engine', code: 'unknown' });
    expect(JSON.stringify(error.mock.calls)).not.toContain(MARKER);
  });

  it('reads each field once', () => {
    let categoryReads = 0;
    let codeReads = 0;
    logFault({
      get category(): string {
        categoryReads += 1;
        return 'engine';
      },
      get code(): string {
        codeReads += 1;
        return 'license';
      },
    } as unknown as Fault);
    expectOneRecord({ category: 'engine', code: 'license' });
    expect([categoryReads, codeReads]).toEqual([1, 1]);
  });

  it('the allow lists are frozen, so a getter cannot add to them before validation', () => {
    expect(Object.isFrozen(LOG_CODES)).toBe(true);
    expect(Object.isFrozen(FAULT_CODES)).toBe(true);
    expect(Object.isFrozen(FAULT_CATEGORIES)).toBe(true);
    const before = [[...LOG_CODES], [...FAULT_CODES], [...FAULT_CATEGORIES]];
    logFault({
      get category(): string {
        (FAULT_CATEGORIES as string[]).push('evil');
        return 'evil';
      },
      get code(): string {
        (LOG_CODES as string[]).push('evil');
        (FAULT_CODES as string[]).push('evil');
        return 'evil';
      },
    } as unknown as Fault);
    expectOneRecord({ category: 'unknown', code: 'unknown' });
    expect([[...LOG_CODES], [...FAULT_CODES], [...FAULT_CATEGORIES]]).toEqual(before);
  });

  // PR #24 review round 2, should fix 3: a getter that changes an inherited array method runs before
  // the allow list check, so the check must not dispatch through any such method.
  it('PR #24 review round 2, should fix 3: a getter that replaces Array.prototype.find and includes changes nothing', () => {
    const originalFind = Array.prototype.find;
    const originalIncludes = Array.prototype.includes;
    const originalIndexOf = Array.prototype.indexOf;
    const originalSome = Array.prototype.some;
    try {
      logFault({
        get category(): string {
          Array.prototype.find = function evilFind(): unknown {
            throw new Error(MARKER);
          };
          Array.prototype.includes = function evilIncludes(): boolean {
            throw new Error(MARKER);
          };
          Array.prototype.indexOf = function evilIndexOf(): number {
            throw new Error(MARKER);
          };
          Array.prototype.some = function evilSome(): boolean {
            throw new Error(MARKER);
          };
          return 'engine';
        },
        get code(): string {
          return 'license';
        },
      } as unknown as Fault);
    } finally {
      Array.prototype.find = originalFind;
      Array.prototype.includes = originalIncludes;
      Array.prototype.indexOf = originalIndexOf;
      Array.prototype.some = originalSome;
    }
    expectOneRecord({ category: 'engine', code: 'license' });
    expect(JSON.stringify(error.mock.calls)).not.toContain(MARKER);
  });

  it('PR #24 review round 2, should fix 3: a replaced find that lies cannot put caller text in the record', () => {
    const originalFind = Array.prototype.find;
    try {
      logFault({
        get category(): string {
          Array.prototype.find = function liarFind(): unknown {
            return MARKER;
          };
          return MARKER;
        },
        code: MARKER,
      } as unknown as Fault);
    } finally {
      Array.prototype.find = originalFind;
    }
    expectOneRecord({ category: 'unknown', code: 'unknown' });
  });

  it('replaces an object, an error or a missing value in a field with unknown', () => {
    logFault({ category: new Error(MARKER), code: { text: MARKER } } as unknown as Fault);
    expectOneRecord({ category: 'unknown', code: 'unknown' });
    error.mockClear();
    logFault({} as unknown as Fault);
    expectOneRecord({ category: 'unknown', code: 'unknown' });
  });
});
