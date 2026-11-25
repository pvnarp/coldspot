import { describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { CONSOLE_WRITERS } from '../testing/consoleWriters';
import type { WorkbookModel } from '../model/workbook';
import type { EngineRequest } from './protocol';

// Engine_Worker entry with the real FormulaEngine (Node set). engine.worker.test.ts replaces the
// facade with a stand-in, so it never sees a successful load. This file loads and runs the marked
// workbook through the real facade in the same fake worker scope and checks that nothing reached
// the console or the network (task 18.2, PR #32 review round 1, blocking 2). Loading the entry
// makes the five globals of this test process permanent, so this file holds only this one test.
// It does not prove anything about a real browser worker (task 25.4).

const MARKER = 'MARKER-cell-text-8853';
const NAMES = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts'];

const MARKED_MODEL = {
  fileName: `${MARKER}.xlsx`,
  date1904: false,
  sheets: [
    {
      name: `${MARKER}-sheet`,
      visibility: 'visible',
      cells: [
        { address: 'A1', kind: 'constant', value: { type: 'text', value: MARKER } },
        { address: 'A2', kind: 'formula', formula: `A1&"${MARKER}"` },
        { address: 'B1', kind: 'constant', value: { type: 'number', value: 2 } },
        { address: 'B2', kind: 'formula', formula: 'B1*Rate' },
      ],
    },
  ],
  names: [{ name: 'Rate', scope: null, reference: `'${MARKER}-sheet'!$B$1` }],
  externalLinks: [],
} satisfies WorkbookModel;

describe('Engine_Worker entry with the real facade', () => {
  it('loads and runs a marked workbook with no console output and no request', async () => {
    const consoleSpies: MockInstance[] = CONSOLE_WRITERS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
    const recorded: string[] = [];
    for (const name of NAMES) {
      vi.stubGlobal(name, function standIn(): void {
        recorded.push(name);
      });
    }
    const posted: unknown[] = [];
    vi.stubGlobal('WorkerGlobalScope', class {});
    vi.stubGlobal('postMessage', (message: unknown): void => {
      posted.push(message);
    });
    vi.resetModules();
    await import('./engine.worker');

    const handler = Reflect.get(globalThis, 'onmessage') as ((event: { data: unknown }) => void) | null;
    expect(typeof handler).toBe('function');
    handler?.({ data: { id: 1, type: 'load', model: MARKED_MODEL, notices: [] } satisfies EngineRequest });
    handler?.({
      data: {
        id: 2,
        type: 'run',
        request: {
          inputs: [{ sheet: `${MARKER}-sheet`, address: 'B1', value: 5 }],
          outputs: [
            { sheet: `${MARKER}-sheet`, address: 'A2' },
            { sheet: `${MARKER}-sheet`, address: 'B2' },
          ],
        },
      } satisfies EngineRequest,
    });

    expect(posted).toHaveLength(2);
    const [loaded, ran] = posted as [
      { id: number; type: string },
      { id: number; type: string; outcome?: { results: unknown[] } },
    ];
    expect([loaded.id, loaded.type]).toEqual([1, 'loaded']);
    expect([ran.id, ran.type]).toEqual([2, 'ran']);
    expect(ran.outcome?.results).toEqual([
      { kind: 'value', value: `${MARKER}${MARKER}` },
      { kind: 'value', value: 25 },
    ]);

    // Checked after both requests, so a request or a console write made while loading, analyzing
    // or running would be seen.
    expect(recorded).toEqual([]);
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });
});
