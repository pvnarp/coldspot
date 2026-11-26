// PR #52 review round 1: the generated samples checked cell by cell and through the real importer
// and formula engine (blocking 3, should fix 2). These are jsdom-free unit checks: the browser runs
// of tasks 28.x are still to come.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FormulaEngine } from '../engine/FormulaEngine';
import { importWorkbook } from '../import/importWorkbook';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { roundDecimalString } from '../rules/number/plain';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');

function modelOf(path: string): WorkbookModel {
  const outcome = importWorkbook(new Uint8Array(readFileSync(resolve(root, path))), path.split('/').pop() ?? path);
  if (!outcome.ok) throw new Error(`${path} did not import`);
  return outcome.model;
}

function sampleModel(file: string): WorkbookModel {
  return modelOf(`public/samples/${file}`);
}

function cellOf(model: WorkbookModel, sheet: string, address: string): CellModel | undefined {
  return model.sheets.find((s) => s.name === sheet)?.cells.find((c) => c.address === address);
}

function engineFor(file: string): FormulaEngine {
  const engine = new FormulaEngine();
  expect(engine.load(sampleModel(file)).status).toBe('loaded');
  return engine;
}

function valueOf(engine: FormulaEngine, inputs: [string, string, number][], sheet: string, address: string): number {
  const outcome = engine.run({
    inputs: inputs.map(([s, a, value]) => ({ sheet: s, address: a, value })),
    outputs: [{ sheet, address }],
  });
  const result = outcome.results[0];
  if (result?.kind !== 'value' || typeof result.value !== 'number') throw new Error(JSON.stringify(result));
  return result.value;
}

const months = (a: number, b: number, c: number): [string, string, number][] => [
  ['Tracker', 'B19', a],
  ['Tracker', 'B20', b],
  ['Tracker', 'B21', c],
];
const deal = (amount: number): [string, string, number][] => [['Deals', 'B13', amount]];

describe('PR #52 review round 1, blocking 3: the correct sheet has no top-band maximum', () => {
  // Above the band end in F15 (10^15). The engine keeps about ten significant digits, so a pay near
  // 10^12 is rounded to hundreds: the step is 10^12 and the check is on the ratio, to six places so
  // that the unrounded rate B6/B5 (a ratio of about 1.0000038) fails (PR #52 review round 2).
  it('pays 3.00 times the printed rate on revenue above the AI-built sheet cap', () => {
    const engine = engineFor('commission-correct.xlsx');
    const step = 1e12;
    const low = valueOf(engine, months(1.1e15, 0, 0), 'Tracker', 'M21');
    const high = valueOf(engine, months(1.1e15 + step, 0, 0), 'Tracker', 'M21');
    expect((high - low) / (step * 3 * 0.00067019)).toBeCloseTo(1, 6);
  });
});

// The value rounded to the cent, half away from zero, on its decimal text. Pay here is positive.
function toCent(value: number): number {
  if (!(value >= 0)) throw new Error(`toCent expects a non-negative number, got ${String(value)}`);
  return Number(roundDecimalString(String(value), 2));
}

describe('PR #52 review round 1, should fix 2: the samples hold what the task says, cell by cell', () => {
  it('the correct sheet pays the plan figure 6,701.90 with and without the refund and rebooking', () => {
    const engine = engineFor('commission-correct.xlsx');
    expect(valueOf(engine, months(10_000_000, 0, 0), 'Tracker', 'M21')).toBeCloseTo(6701.9, 6);
    expect(valueOf(engine, months(10_000_000, -5_000_000, 5_000_000), 'Tracker', 'M21')).toBeCloseTo(6701.9, 6);
  });

  // Requirement 18, criteria 7, 8 and 19 give 6,701.93 and 10,052.89, met when the value rounded to
  // the cent equals the figure (owner's call "to the cent", docs/decisions.md, 2026-11-26). The
  // sheet's unrounded values are 6,701.9257 and 10,052.8886. `toBeCloseTo(x, 2)` rejects a value
  // that rounds up from a half cent, so the check rounds the value (PR #54 review round 1).
  it('rounds to the cent half away from zero, so a half cent meets the figure above it', () => {
    expect(toCent(6701.925)).toBe(6701.93);
    expect(toCent(6701.924999)).toBe(6701.92);
    expect(toCent(10052.888559)).toBe(10052.89);
  });

  it('the AI-built sheet pays 6,701.93 and 10,052.89 to the cent', () => {
    const engine = engineFor('commission-ai-built.xlsx');
    expect(toCent(valueOf(engine, months(10_000_000, 0, 0), 'Tracker', 'M21'))).toBe(6701.93);
    expect(toCent(valueOf(engine, months(10_000_000, -5_000_000, 5_000_000), 'Tracker', 'M21'))).toBe(10052.89);
  });

  it('the AI-built sheet keeps every formula and constant of the source, except the inputs B19 to B30', () => {
    const inputs = new Set(Array.from({ length: 12 }, (_, i) => `B${19 + i}`));
    const strip = (model: WorkbookModel): CellModel[] =>
      (model.sheets.find((s) => s.name === 'Tracker')?.cells ?? []).filter((c) => !inputs.has(c.address));
    const built = sampleModel('commission-ai-built.xlsx');
    expect(built.sheets.map((s) => s.name)).toEqual(['Tracker']);
    expect(strip(built)).toEqual(strip(modelOf('scripts/samples/ai-built-commission.xlsx')));
  });

  it('loads both commission sheets with month 1 at 10,000,000 and months 2 to 12 at 0, and pays in M21', () => {
    for (const file of ['commission-ai-built.xlsx', 'commission-correct.xlsx']) {
      const model = sampleModel(file);
      for (let row = 19; row <= 30; row++) {
        expect(cellOf(model, 'Tracker', `B${row}`), `${file} B${row}`).toEqual({
          address: `B${row}`,
          kind: 'constant',
          value: { type: 'number', value: row === 19 ? 10_000_000 : 0 },
        });
      }
      expect(cellOf(model, 'Tracker', 'M21'), file).toEqual({ address: 'M21', kind: 'formula', formula: 'SUM($K$19:K21)' });
    }
    expect(cellOf(sampleModel('commission-correct.xlsx'), 'Tracker', 'B7')).toEqual({
      address: 'B7',
      kind: 'constant',
      value: { type: 'number', value: 0.00067019 },
    });
  });

  it('gives R07 one Closed Won deal of 97,500 in Deals row 13 of both planted copies', () => {
    for (const file of ['planted-more-sales-less-pay.xlsx', 'planted-clean.xlsx']) {
      const model = sampleModel(file);
      const rows = model.sheets.find((s) => s.name === 'Deals')?.cells.filter((c) => c.kind === 'constant' && c.value.type === 'text' && c.value.value === 'R07');
      expect(rows?.map((c) => c.address), file).toEqual(['A13']);
      expect(cellOf(model, 'Deals', 'B13')).toEqual({ address: 'B13', kind: 'constant', value: { type: 'number', value: 97_500 } });
      expect(cellOf(model, 'Deals', 'C13')).toEqual({ address: 'C13', kind: 'constant', value: { type: 'text', value: 'Closed Won' } });
      expect(cellOf(model, 'Statement', 'A8')).toEqual({ address: 'A8', kind: 'constant', value: { type: 'text', value: 'R07' } });
    }
  });

  // The pay figures alone would accept a rate typed into the formula in place of the Plan cell
  // (PR #52 review round 2).
  it('reads every tier from the Plan sheet in R07 pay, and only the planted copy leaves out Plan!$E$4', () => {
    const lower = 'IF(B8<=Plan!$C$2,B8*Plan!$D$2,IF(B8<=Plan!$C$3,Plan!$E$3+(B8-Plan!$B$3)*Plan!$D$3,';
    const formulaOf = (file: string): CellModel | undefined => cellOf(sampleModel(file), 'Statement', 'C8');
    expect(formulaOf('planted-clean.xlsx')).toEqual({
      address: 'C8',
      kind: 'formula',
      formula: `${lower}Plan!$E$4+(B8-Plan!$B$4)*Plan!$D$4))`,
    });
    expect(formulaOf('planted-more-sales-less-pay.xlsx')).toEqual({
      address: 'C8',
      kind: 'formula',
      formula: `${lower}(B8-Plan!$B$4)*Plan!$D$4))`,
    });
  });

  it('pays R07 the figures of Requirement 18, criteria 10 and 12, in Statement!C8', () => {
    const planted = engineFor('planted-more-sales-less-pay.xlsx');
    const clean = engineFor('planted-clean.xlsx');
    const pay = (engine: FormulaEngine, amount: number): number => valueOf(engine, deal(amount), 'Statement', 'C8');
    expect(pay(planted, 97_500)).toBeCloseTo(8750, 6);
    expect(pay(planted, 102_500)).toBeCloseTo(300, 6);
    expect(pay(clean, 102_500)).toBeCloseTo(9300, 6);
    expect(pay(planted, 100_000)).toBeCloseTo(9000, 6);
    expect(pay(clean, 100_000)).toBeCloseTo(9000, 6);
    expect(pay(planted, 100_001)).toBeCloseTo(0.12, 6);
    expect(pay(clean, 100_001)).toBeCloseTo(9000.12, 6);
  });
});
