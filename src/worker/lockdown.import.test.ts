import { describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

// PR #24 review round 2, should fix 2: the positive import-time case lives in its own file.
//
// Importing lockdown.ts with WorkerGlobalScope present makes the five network globals of this
// process non-configurable, and nothing can restore them. Vitest runs each test file in its own
// isolated environment (the default `isolate: true` of the default pool, and vitest.config.ts does
// not turn it off), so that permanent change cannot reach lockdown.test.ts or any other file. Keep
// this file to the one test that needs it, and do not stub the five names here.

const MARKER = 'MARKER-cell-text-1234';
const NAMES = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts'];

type Callable = (...args: unknown[]) => unknown;

const CONSOLE_WRITERS = [
  'error',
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

function capture(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('expected a throw');
}

describe('import time, worker scope', () => {
  it('replaces the globals when the global scope is a worker scope, and writes nothing to the console', async () => {
    const consoleSpies: MockInstance[] = CONSOLE_WRITERS.map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined),
    );
    const before = NAMES.map((name): unknown => Reflect.get(globalThis, name));
    vi.stubGlobal('WorkerGlobalScope', class {});
    vi.resetModules();
    const fresh = await import('./lockdown');
    NAMES.forEach((name, index) => {
      const replaced: unknown = Reflect.get(globalThis, name);
      expect(replaced).not.toBe(before[index]);
      const error = capture(() => (replaced as Callable)(MARKER));
      expect(fresh.isNetworkDisabledError(error)).toBe(true);
      expect((error as Error).message).toBe(`${name} is disabled in this worker.`);
      expect(Object.getOwnPropertyDescriptor(globalThis, name)?.writable).toBe(false);
      expect(Object.getOwnPropertyDescriptor(globalThis, name)?.configurable).toBe(false);
    });
    // The import and the calls above wrote nothing through any console writer.
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
