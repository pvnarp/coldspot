import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { DISABLED_NETWORK_APIS, NetworkDisabledError, installLockdown, isNetworkDisabledError } from './lockdown';

const MARKER = 'MARKER-cell-text-1234';
const NAMES = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts'];

type Callable = (...args: unknown[]) => unknown;
type Constructable = new (...args: unknown[]) => unknown;

let consoleSpies: MockInstance[];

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

beforeEach(() => {
  consoleSpies = CONSOLE_WRITERS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

function makeScope(): Record<string, unknown> {
  const scope: Record<string, unknown> = { sendBeacon: () => 'beacon', other: 'kept' };
  for (const name of NAMES) scope[name] = () => `original ${name}`;
  return scope;
}

function capture(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('expected a throw');
}

// Marker text in every argument position, from none to four.
const ARG_LISTS: unknown[][] = [
  [],
  [MARKER],
  [undefined, MARKER],
  [1, 2, MARKER],
  [MARKER, MARKER, MARKER, MARKER],
  [{ url: MARKER, toString: () => MARKER }],
];

describe('lockdown list', () => {
  it('is exactly the five names', () => {
    expect([...DISABLED_NETWORK_APIS]).toEqual(NAMES);
  });

  it('replaces exactly the five names and nothing else on the scope', () => {
    const scope = makeScope();
    const before = { ...scope };
    const keysBefore = Reflect.ownKeys(scope);
    installLockdown(scope);
    const changed = Object.keys(scope).filter((key) => scope[key] !== before[key]);
    expect(changed).toEqual(NAMES);
    // Reflect.ownKeys also sees non-enumerable keys and symbols, which Object.keys would miss.
    expect(Reflect.ownKeys(scope).map(String).sort()).toEqual(keysBefore.map(String).sort());
    expect(scope['sendBeacon']).toBe(before['sendBeacon']);
    expect(scope['other']).toBe('kept');
  });

  // PR #24 review round 1, should fix 4: later code cannot replace the five functions.
  it('installs the five names as non-writable, non-configurable properties', () => {
    const scope = makeScope();
    installLockdown(scope);
    for (const name of NAMES) {
      const descriptor = Object.getOwnPropertyDescriptor(scope, name);
      expect(descriptor?.writable).toBe(false);
      expect(descriptor?.configurable).toBe(false);
      expect(typeof descriptor?.value).toBe('function');
    }
    for (const key of ['sendBeacon', 'other']) {
      expect(Object.getOwnPropertyDescriptor(scope, key)?.writable).toBe(true);
    }
  });

  it('an assignment after install throws a TypeError (strict mode) and leaves the throwing function', () => {
    const scope = makeScope();
    installLockdown(scope);
    for (const name of NAMES) {
      const installed = scope[name];
      expect(() => {
        scope[name] = () => 'replacement';
      }).toThrow(TypeError);
      expect(Reflect.set(scope, name, () => 'replacement')).toBe(false);
      expect(() => Object.defineProperty(scope, name, { value: () => 'replacement' })).toThrow(TypeError);
      expect(() => Reflect.deleteProperty(scope, name)).not.toThrow();
      expect(Reflect.deleteProperty(scope, name)).toBe(false);
      expect(scope[name]).toBe(installed);
      expect(isNetworkDisabledError(capture(() => (scope[name] as Callable)(MARKER)))).toBe(true);
    }
  });
});

describe('each replaced API', () => {
  for (const name of NAMES) {
    for (const args of ARG_LISTS) {
      it(`${name} throws a NetworkDisabledError when called with ${args.length} arguments`, () => {
        const scope = makeScope();
        installLockdown(scope);
        const error = capture(() => (scope[name] as Callable)(...args));
        expect(error).toBeInstanceOf(NetworkDisabledError);
        expect(isNetworkDisabledError(error)).toBe(true);
        expect((error as Error).message).toBe(`${name} is disabled in this worker.`);
        expect((error as Error).message).not.toContain(MARKER);
        expect((error as Error).name).toBe('NetworkDisabledError');
      });

      it(`${name} throws the same error with new and ${args.length} arguments`, () => {
        const scope = makeScope();
        installLockdown(scope);
        const error = capture(() => new (scope[name] as Constructable)(...args));
        expect(error).toBeInstanceOf(NetworkDisabledError);
        expect((error as Error).message).toBe(`${name} is disabled in this worker.`);
        expect((error as Error).message).not.toContain(MARKER);
      });
    }

    it(`${name} writes nothing to the console`, () => {
      const scope = makeScope();
      installLockdown(scope);
      capture(() => (scope[name] as Callable)(MARKER));
      capture(() => new (scope[name] as Constructable)(MARKER));
      for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
    });
  }

  it('does not run the original function', () => {
    const scope = makeScope();
    const original = vi.fn();
    scope['fetch'] = original;
    installLockdown(scope);
    capture(() => (scope['fetch'] as Callable)(MARKER));
    expect(original).not.toHaveBeenCalled();
  });
});

describe('isNetworkDisabledError', () => {
  it('is false for other errors, even with the same message, and for non-errors', () => {
    expect(isNetworkDisabledError(new Error('fetch is disabled in this worker.'))).toBe(false);
    expect(isNetworkDisabledError(new TypeError(MARKER))).toBe(false);
    expect(isNetworkDisabledError({ name: 'NetworkDisabledError' })).toBe(false);
    expect(isNetworkDisabledError(undefined)).toBe(false);
    expect(isNetworkDisabledError(null)).toBe(false);
    expect(isNetworkDisabledError('fetch')).toBe(false);
  });
});

describe('import time', () => {
  // These two tests run in this order on purpose. The install makes the real globals of this test
  // file non-configurable, so a later vi.stubGlobal (or the restore after it) of the same names
  // would throw. The not-a-worker test therefore runs first. The worker test does not stub the five
  // names: it records their values before the import and checks that the import replaced them.
  it('leaves the globals alone when the scope is not a worker scope', async () => {
    const original = (): string => 'original';
    for (const name of NAMES) vi.stubGlobal(name, original);
    vi.resetModules();
    await import('./lockdown');
    for (const name of NAMES) expect(Reflect.get(globalThis, name)).toBe(original);
  });

  it('replaces the globals when the global scope is a worker scope', async () => {
    const before = NAMES.map((name): unknown => Reflect.get(globalThis, name));
    vi.stubGlobal('WorkerGlobalScope', class {});
    vi.resetModules();
    // The module is loaded again after resetModules, so use its own error check (a new class).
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
  });
});
