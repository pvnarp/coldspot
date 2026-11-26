import { describe, expect, it } from 'vitest';
import type { OutputCell, ScenarioRequest } from '../model/results';
import type { WorkbookModel } from '../model/workbook';
import { createInProcessEnginePort } from './inProcessEnginePort';

// Task 16.2. Real FormulaEngine behind the fake worker host. No sample figure is asserted.

const MODEL: WorkbookModel = {
  fileName: 'small.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'S',
      visibility: 'visible',
      cells: [
        { address: 'A1', kind: 'constant', value: { type: 'number', value: 10 } },
        { address: 'B1', kind: 'formula', formula: 'A1*2' },
        { address: 'C1', kind: 'formula', formula: 'B1+1' },
      ],
    },
  ],
  names: [],
  externalLinks: [],
};

const OUTPUTS: OutputCell[] = [
  { sheet: 'S', address: 'A1' },
  { sheet: 'S', address: 'B1' },
  { sheet: 'S', address: 'C1' },
];

function request(inputs: ScenarioRequest['inputs']): ScenarioRequest {
  return { inputs, outputs: OUTPUTS };
}

describe('createInProcessEnginePort', () => {
  it('loads a small workbook and a run returns the expected values', async () => {
    const { port } = await createInProcessEnginePort(MODEL);
    const base = await port.run(request([]));
    expect(base.kind).toBe('outcome');
    if (base.kind !== 'outcome') return;
    expect(base.outcome.results).toEqual([
      { kind: 'value', value: 10 },
      { kind: 'value', value: 20 },
      { kind: 'value', value: 21 },
    ]);

    const changed = await port.run(request([{ sheet: 'S', address: 'A1', value: 5 }]));
    expect(changed.kind).toBe('outcome');
    if (changed.kind !== 'outcome') return;
    expect(changed.outcome.results).toEqual([
      { kind: 'value', value: 5 },
      { kind: 'value', value: 10 },
      { kind: 'value', value: 11 },
    ]);
  });

  it('returns rejected for an invalid request, with the item and its reason', async () => {
    const { port } = await createInProcessEnginePort(MODEL);
    const result = await port.run(request([{ sheet: 'S', address: 'B1', value: 1 }]));
    expect(result.kind).toBe('rejected');
    if (result.kind !== 'rejected') return;
    expect(result.rejection.code).toBe('invalid_request');
    if (result.rejection.code !== 'invalid_request') return;
    expect(result.rejection.items[0].reasons).toContain('formula_cell');
  });

  it('returns rejected for an unknown sheet', async () => {
    const { port } = await createInProcessEnginePort(MODEL);
    const result = await port.run(request([{ sheet: 'Nope', address: 'A1', value: 1 }]));
    expect(result.kind).toBe('rejected');
  });

  it('leaves the workbook unchanged after a run, and after a rejected run', async () => {
    const { port } = await createInProcessEnginePort(MODEL);
    const before = await port.run(request([]));
    await port.run(request([{ sheet: 'S', address: 'A1', value: 999 }]));
    await port.run(request([{ sheet: 'S', address: 'B1', value: 1 }]));
    const after = await port.run(request([]));
    expect(before.kind).toBe('outcome');
    expect(after).toEqual({
      kind: 'outcome',
      outcome: {
        results: before.kind === 'outcome' ? before.outcome.results : [],
        runDurationMs: expect.any(Number) as number,
      },
    });
  });

  it('refuses a workbook that does not load in full', async () => {
    // The host answers `partial` (a stand-in answer, since the shape of a real partial load is not
    // the point here): the helper must not hand out a port for it.
    await expect(
      createInProcessEnginePort(MODEL, {
        onRequest: (message) => ({
          respond: { id: (message as { id: number }).id, type: 'partial', partialLoad: {} },
        }),
      }),
    ).rejects.toThrow('loads in full');
  });
});
