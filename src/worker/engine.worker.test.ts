import { describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import type { ScenarioRequest } from '../model/results';
import type { WorkbookModel } from '../model/workbook';
import type { EngineRequest } from './protocol';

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
// The form of each call the design names (Testing Strategy, "Lockdown tests"): XMLHttpRequest,
// WebSocket and EventSource are called with `new` (PR #31 review round 1, should fix 1).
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
} satisfies WorkbookModel;

describe('Engine_Worker entry lockdown', () => {
  it('disables the five names, leaks no marker, maps the error to network_disabled and records no request', async () => {
    const consoleSpies: MockInstance[] = CONSOLE_WRITERS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
    // A recording stand-in for each of the five names, in place before the entry loads: a call
    // that reached one would be a request (PR #31 review round 1, should fix 1).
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
    vi.doMock('../engine/FormulaEngine', () => ({
      FormulaEngine: class {
        load(): never {
          // Calls whatever fetch is now global. The lockdown must have replaced the stand-in.
          (Reflect.get(globalThis, 'fetch') as Callable)(MARKER, { body: MARKER });
          throw new Error(`${MARKER} not disabled`);
        }
        run(request: ScenarioRequest): never {
          if (request.outputs.length === 0) throw new Error(`library text ${MARKER}`);
          new (Reflect.get(globalThis, 'WebSocket') as Constructable)(MARKER);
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
      expect(replaced).not.toBe(standIns.get(name));
      const error = WITH_NEW.has(name)
        ? capture(() => new (replaced as Constructable)(MARKER, { body: MARKER }))
        : capture(() => (replaced as Callable)(MARKER, { body: MARKER }));
      expect(isNetworkDisabledError(error)).toBe(true);
      expect((error as Error).message).toBe(`${name} is disabled in this worker.`);
      expect((error as Error).message).not.toContain(MARKER);
    }

    // The entry attached the handler to the global scope. An uncaught Disabled_Network_API error
    // while loading or running a marked workbook becomes a network_disabled fault, nothing more.
    const handler = Reflect.get(globalThis, 'onmessage') as ((event: { data: unknown }) => void) | null;
    expect(typeof handler).toBe('function');
    // Typed as EngineRequest, so a misspelled field fails typecheck (PR #31 review round 2, nit).
    handler?.({ data: { id: 7, type: 'load', model: MARKED_MODEL, notices: [] } satisfies EngineRequest });
    handler?.({
      data: {
        id: 8,
        type: 'run',
        request: { inputs: [], outputs: [{ sheet: `${MARKER}-sheet`, address: 'A2' }] },
      } satisfies EngineRequest,
    });
    // An ordinary exception whose text holds the marker is a run_exception fault with no text.
    handler?.({ data: { id: 9, type: 'run', request: { inputs: [], outputs: [] } } satisfies EngineRequest });
    const fault = { category: 'engine', code: 'network_disabled' };
    expect(posted).toEqual([
      { id: 7, type: 'fault', fault },
      { id: 8, type: 'fault', fault },
      { id: 9, type: 'fault', fault: { category: 'engine', code: 'run_exception' } },
    ]);
    expect(JSON.stringify(posted)).not.toContain(MARKER);
    expect(JSON.stringify(posted)).not.toContain('disabled in this worker');

    // No request was recorded, and nothing reached the console.
    expect(recorded).toEqual([]);
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
    vi.doUnmock('../engine/FormulaEngine');
  });
});
