import { describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

// Per-worker lockdown tests for the Import_Worker entry (Node set). Loading the entry with
// WorkerGlobalScope present makes the five globals of this test process permanent, so this file
// holds only this one test, like lockdown.import.test.ts. It proves the code throws as designed in
// a fake worker scope. It does not prove anything about a real browser worker (task 25.6).

const MARKER = 'MARKER-cell-text-5531';
const NAMES = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts'];

type Callable = (...args: unknown[]) => unknown;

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
    const requestSpy = vi.fn();
    const posted: unknown[] = [];
    vi.stubGlobal('WorkerGlobalScope', class {});
    vi.stubGlobal('fetch', requestSpy);
    vi.stubGlobal('postMessage', (message: unknown): void => {
      posted.push(message);
    });
    vi.resetModules();
    await import('./import.worker');
    // Loaded after resetModules so it is the same module instance, and class, that the entry used.
    const { isNetworkDisabledError } = await import('./lockdown');

    for (const name of NAMES) {
      const replaced: unknown = Reflect.get(globalThis, name);
      expect(replaced).not.toBe(requestSpy);
      const error = capture(() => (replaced as Callable)(MARKER, { body: MARKER }));
      expect(isNetworkDisabledError(error)).toBe(true);
      expect((error as Error).message).toBe(`${name} is disabled in this worker.`);
      expect((error as Error).message).not.toContain(MARKER);
    }
    expect(requestSpy).not.toHaveBeenCalled();

    // The entry attached the handler to the global scope, which answers bad input with a fault.
    const handler = Reflect.get(globalThis, 'onmessage') as ((event: { data: unknown }) => void) | null;
    expect(typeof handler).toBe('function');
    handler?.({ data: { id: 5, type: 'import', bytes: new TextEncoder().encode(MARKER).buffer, fileName: 'a.xlsx' } });
    expect(posted).toEqual([{ id: 5, type: 'import_rejected', rejection: { code: 'not_workbook' } }]);

    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });
});
