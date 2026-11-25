import { describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

// Per-worker lockdown tests for the Engine_Worker entry (Node set). Loading the entry with
// WorkerGlobalScope present makes the five globals of this test process permanent, so this file
// holds only this one test, like import.worker.test.ts. It proves the code throws as designed in a
// fake worker scope. It does not prove anything about a real browser worker (task 25.4).
//
// The FormulaEngine is replaced by a stand-in whose load and run call the global fetch, the way
// engine code that reached for the network would. The stand-in's own error text holds the marker,
// so a host that copied error text would show it.

const MARKER = 'MARKER-cell-text-7742';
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

const MARKED_MODEL = {
  fileName: `${MARKER}.xlsx`,
  date1904: false,
  sheets: [
    {
      name: `${MARKER}-sheet`,
      visibility: 'visible',
      cells: [
        { address: 'A1', kind: 'constant', value: { type: 'text', value: MARKER } },
        { address: 'A2', kind: 'formula', formula: `"${MARKER}"` },
      ],
    },
  ],
  names: [{ name: `${MARKER}Name`, scope: null, reference: `'${MARKER}-sheet'!$A$1` }],
  externalLinks: [],
};

describe('Engine_Worker entry lockdown', () => {
  it('disables the five names, leaks no marker, maps the error to network_disabled and records no request', async () => {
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
    vi.doMock('../engine/FormulaEngine', () => ({
      FormulaEngine: class {
        load(): never {
          // Calls whatever fetch is now global. The lockdown must have replaced requestSpy.
          (Reflect.get(globalThis, 'fetch') as Callable)(MARKER, { body: MARKER });
          throw new Error(`${MARKER} not disabled`);
        }
        run(request: { outputs: unknown[] }): never {
          if (request.outputs.length === 0) throw new Error(`library text ${MARKER}`);
          (Reflect.get(globalThis, 'WebSocket') as unknown as Callable)(MARKER);
          throw new Error(`${MARKER} not disabled`);
        }
      },
    }));
    vi.resetModules();
    await import('./engine.worker');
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

    // The entry attached the handler to the global scope. An uncaught Disabled_Network_API error
    // while loading or running a marked workbook becomes a network_disabled fault, nothing more.
    const handler = Reflect.get(globalThis, 'onmessage') as ((event: { data: unknown }) => void) | null;
    expect(typeof handler).toBe('function');
    handler?.({ data: { id: 7, type: 'load', model: MARKED_MODEL, notices: [] } });
    handler?.({
      data: { id: 8, type: 'run', request: { assignments: [], outputs: [{ sheet: `${MARKER}-sheet`, address: 'A2' }] } },
    });
    // An ordinary exception whose text holds the marker is a run_exception fault with no text.
    handler?.({ data: { id: 9, type: 'run', request: { assignments: [], outputs: [] } } });
    const fault = { category: 'engine', code: 'network_disabled' };
    expect(posted).toEqual([
      { id: 7, type: 'fault', fault },
      { id: 8, type: 'fault', fault },
      { id: 9, type: 'fault', fault: { category: 'engine', code: 'run_exception' } },
    ]);
    expect(JSON.stringify(posted)).not.toContain(MARKER);
    expect(JSON.stringify(posted)).not.toContain('disabled in this worker');

    // No request was recorded, and nothing reached the console.
    expect(requestSpy).not.toHaveBeenCalled();
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
    vi.doUnmock('../engine/FormulaEngine');
  });
});
