import { describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

// Per-worker lockdown tests for the Import_Worker entry (Node set). Loading the entry with
// WorkerGlobalScope present makes the five globals of this test process permanent, so this file
// holds only this one test, like lockdown.import.test.ts. It proves the code throws as designed in
// a fake worker scope. It does not prove anything about a real browser worker (task 25.6).

const MARKER = 'MARKER-cell-text-5531';
const NAMES = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts'];
// The form of each call the design names (Testing Strategy, "Lockdown tests"): XMLHttpRequest,
// WebSocket and EventSource are called with `new` (PR #31 review round 2, should fix 3).
const WITH_NEW = new Set(['XMLHttpRequest', 'WebSocket', 'EventSource']);

type Callable = (...args: unknown[]) => unknown;
type Constructable = new (...args: unknown[]) => unknown;

function capture(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('expected a throw');
}

describe('Import_Worker entry lockdown', () => {
  it('disables the five names, leaks no marker and records no request', async () => {
    const consoleSpies: MockInstance[] = (['error', 'log', 'warn', 'info', 'debug'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined),
    );
    // A recording stand-in for each of the five names, in place before the entry loads: a call
    // that reached one would be a request (PR #31 review round 2, should fix 3).
    const recorded: string[] = [];
    const stand = (name: string): Callable =>
      function standIn(): void {
        recorded.push(name);
      };
    const standIns = new Map(NAMES.map((name) => [name, stand(name)]));
    const posted: unknown[] = [];
    vi.stubGlobal('WorkerGlobalScope', class {});
    for (const [name, standIn] of standIns) vi.stubGlobal(name, standIn);
    vi.stubGlobal('postMessage', (message: unknown): void => {
      posted.push(message);
    });
    vi.resetModules();
    await import('./import.worker');
    // Loaded after resetModules so it is the same module instance, and class, that the entry used.
    const { isNetworkDisabledError } = await import('./lockdown');

    for (const name of NAMES) {
      const replaced: unknown = Reflect.get(globalThis, name);
      expect(replaced).not.toBe(standIns.get(name));
      const error = WITH_NEW.has(name)
        ? capture(() => new (replaced as Constructable)(MARKER, { body: MARKER }))
        : capture(() => (replaced as Callable)(MARKER, { body: MARKER }));
      expect(isNetworkDisabledError(error)).toBe(true);
      expect((error as Error).message).toBe(`${name} is disabled in this worker.`);
      expect((error as Error).message).not.toContain(MARKER);
    }
    expect(recorded).toEqual([]);

    // The entry attached the handler to the global scope, which answers bad input with a fault.
    const handler = Reflect.get(globalThis, 'onmessage') as ((event: { data: unknown }) => void) | null;
    expect(typeof handler).toBe('function');
    handler?.({ data: { id: 5, type: 'import', bytes: new TextEncoder().encode(MARKER).buffer, fileName: 'a.xlsx' } });
    expect(posted).toEqual([{ id: 5, type: 'import_rejected', rejection: { code: 'not_workbook' } }]);

    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });
});
