import type {
  CellModel,
  DefinedNameModel,
  ErrorLiteral,
  SheetModel,
  WorkbookModel,
} from '../model/workbook';
import { buildEngine } from '../engine/hyperformulaAdapter';
import type { EngineInstance } from '../engine/hyperformulaAdapter';
import type { EngineBuilder } from '../engine/loadWorkbook';

// Small model builders and an engine wrapper shared by the analysis tests.

export function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
export function err(address: string, code: ErrorLiteral): CellModel {
  return { address, kind: 'constant', value: { type: 'error', code } };
}
export function f(address: string, formula: string): CellModel {
  return { address, kind: 'formula', formula };
}
export function column(letter: string, values: number[]): CellModel[] {
  return values.map((v, i) => num(`${letter}${i + 1}`, v));
}
export function sheet(name: string, cells: CellModel[]): SheetModel {
  return { name, visibility: 'visible', cells };
}
export function model(sheets: SheetModel[], names: DefinedNameModel[] = []): WorkbookModel {
  return { fileName: 'x.xlsx', date1904: false, sheets, names, externalLinks: [] };
}

// An engine builder whose engine replaces some methods. `patch` gets the real engine, so a
// replacement can count a call and then go on to the real method.
export function patching(patch: (engine: EngineInstance) => Partial<EngineInstance>): EngineBuilder {
  return (sheets, config, builtIn) => {
    const engine = buildEngine(sheets, config, builtIn);
    return { ...engine, ...patch(engine) };
  };
}

// Calls `run` and returns what it threw, or undefined when it did not throw.
export function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}
