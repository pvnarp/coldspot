import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { FormulaEngine } from './FormulaEngine';
import * as validation from './validateRequest';

// PR #30 review round 1, should fix 2: a run through the facade validates the request once (design,
// `run` step 1), not once in the facade and again in `runScenario`.
vi.mock('./validateRequest', async (importOriginal) => {
  const original = await importOriginal<typeof import('./validateRequest')>();
  return { ...original, validateRequest: vi.fn(original.validateRequest) };
});

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
const MODEL: WorkbookModel = {
  fileName: 'once.xlsx',
  date1904: false,
  sheets: [{ name: 'Sheet1', visibility: 'visible', cells: [num('A1', 1), { address: 'B1', kind: 'formula', formula: 'A1+1' }] }],
  names: [],
  externalLinks: [],
};

afterEach(() => {
  vi.mocked(validation.validateRequest).mockClear();
});

describe('FormulaEngine.run validation', () => {
  it('validates a valid request once', () => {
    const engine = new FormulaEngine();
    engine.load(MODEL);
    vi.mocked(validation.validateRequest).mockClear();
    const outcome = engine.run({
      inputs: [{ sheet: 'Sheet1', address: 'A1', value: 5 }],
      outputs: [{ sheet: 'Sheet1', address: 'B1' }],
    });
    expect(outcome.results).toEqual([{ kind: 'value', value: 6 }]);
    expect(validation.validateRequest).toHaveBeenCalledTimes(1);
  });

  it('validates once with no workbook and rejects with no_workbook', () => {
    const engine = new FormulaEngine();
    expect(() => engine.run({ inputs: [], outputs: [] })).toThrow(validation.ScenarioRejectedError);
    expect(validation.validateRequest).toHaveBeenCalledTimes(1);
  });
});
