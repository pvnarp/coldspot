import {
  AlwaysDense,
  AlwaysSparse,
  DenseSparseChooseBasedOnThreshold,
  DetailedCellError,
  HyperFormula,
} from 'hyperformula';
import type { RawCellContent, SimpleCellAddress, SimpleCellRange } from 'hyperformula';
import type { EngineConfig } from './config';

// The only src/ file that imports 'hyperformula'. Everything it takes and returns is plain data.

export type EngineContent = number | string | boolean | null;

export interface EngineAddress {
  sheet: number;
  row: number;
  col: number;
}

export interface EngineRange {
  start: EngineAddress;
  end: EngineAddress;
}

// A dependency node is a cell or a range. A named expression node has sheet -1.
export type EngineNode = ({ kind: 'cell' } & EngineAddress) | ({ kind: 'range' } & EngineRange);

// An error value carries the library's error type name only. The library's message text is not
// copied.
export type EngineValue = number | string | boolean | null | { errorType: string };

// The result of a standalone formula: a scalar, or a matrix when the formula gives a range. Each
// element of a matrix is converted like a scalar.
export interface EngineMatrix {
  matrix: EngineValue[][];
}

export type EngineResult = EngineValue | EngineMatrix;

export type EngineSheets = Record<string, EngineContent[][]>;

export interface EngineNamedExpression {
  name: string;
  expression: EngineContent;
  scope?: number;
}

export interface EngineInstance {
  sheetId(name: string): number | undefined;
  cellValue(address: EngineAddress): EngineValue;
  cellSerialized(address: EngineAddress): EngineContent;
  setCells(writes: readonly { address: EngineAddress; content: EngineContent }[]): void;
  addNamedExpression(name: string, expression: string, scope?: number): void;
  namedExpressionFormula(name: string, scope?: number): string | undefined;
  calculateFormula(formula: string, sheet: number): EngineResult;
  dependents(node: EngineNode): EngineNode[];
  precedents(node: EngineNode): EngineNode[];
  destroy(): void;
}

// The library's own error object at a cell. Only tests read it.
export interface EngineErrorDetail {
  type: string;
  value: string;
  message: string;
}

// Facts about the library that only tests read, from `buildEngineForTests`. Production code builds
// with `buildEngine` and never gets this type.
export interface TestEngineInstance extends EngineInstance {
  // Which address mapping the built engine picks for a sheet that is `fill` full (0 to 1).
  // 'unexpected' means the engine's policy is not the threshold policy.
  addressMappingChoice(fill: number): 'dense' | 'sparse' | 'unexpected';
  // The error object at a cell, or undefined when the cell does not hold an error.
  cellError(address: EngineAddress): EngineErrorDetail | undefined;
  // The library's value type name at a cell, for example 'STRING' or 'NUMBER'.
  cellValueType(address: EngineAddress): string;
}

export function registeredFunctionNames(): string[] {
  return HyperFormula.getRegisteredFunctionNames('enGB');
}

function toValue(raw: unknown): EngineValue {
  if (raw instanceof DetailedCellError) return { errorType: raw.type };
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    // HyperFormula 3.5.0 reads some finite stored numbers back as NaN or infinity (below about
    // 1e-290, and 1.8e308). A non-finite number is not plain data, so it is the NUM error.
    return Number.isFinite(raw) ? raw : { errorType: 'NUM' };
  }
  if (typeof raw === 'string' || typeof raw === 'boolean') return raw;
  // Anything else is not a value the callers read.
  return { errorType: 'SPILL' };
}

function toResult(raw: unknown): EngineResult {
  if (!Array.isArray(raw)) return toValue(raw);
  return {
    matrix: raw.map((row: unknown) => (Array.isArray(row) ? row.map(toValue) : [toValue(row)])),
  };
}

function toContent(raw: RawCellContent | undefined): EngineContent {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'number' || typeof raw === 'string' || typeof raw === 'boolean') return raw;
  return null;
}

function toAddress(address: EngineAddress): SimpleCellAddress {
  return { sheet: address.sheet, row: address.row, col: address.col };
}

function fromNode(node: SimpleCellAddress | SimpleCellRange): EngineNode {
  if ('start' in node) {
    return {
      kind: 'range',
      start: { sheet: node.start.sheet, row: node.start.row, col: node.start.col },
      end: { sheet: node.end.sheet, row: node.end.row, col: node.end.col },
    };
  }
  return { kind: 'cell', sheet: node.sheet, row: node.row, col: node.col };
}

function toNode(node: EngineNode): SimpleCellAddress | SimpleCellRange {
  if (node.kind === 'range') return { start: toAddress(node.start), end: toAddress(node.end) };
  return toAddress(node);
}

function wrap(hf: HyperFormula): EngineInstance {
  return {
    sheetId: (name) => hf.getSheetId(name),
    cellValue: (address) => toValue(hf.getCellValue(toAddress(address))),
    cellSerialized: (address) => toContent(hf.getCellSerialized(toAddress(address))),
    setCells: (writes) => {
      hf.batch(() => {
        for (const write of writes) hf.setCellContents(toAddress(write.address), write.content);
      });
    },
    addNamedExpression: (name, expression, scope) => {
      hf.addNamedExpression(name, expression, scope);
    },
    namedExpressionFormula: (name, scope) => hf.getNamedExpressionFormula(name, scope),
    calculateFormula: (formula, sheet) => toResult(hf.calculateFormula(formula, sheet)),
    dependents: (node) => hf.getCellDependents(toNode(node)).map(fromNode),
    precedents: (node) => hf.getCellPrecedents(toNode(node)).map(fromNode),
    destroy: () => {
      hf.destroy();
    },
  };
}

function wrapForTests(hf: HyperFormula): TestEngineInstance {
  return {
    ...wrap(hf),
    addressMappingChoice: (fill) => {
      const policy = hf.getConfig().chooseAddressMappingPolicy;
      if (!(policy instanceof DenseSparseChooseBasedOnThreshold)) return 'unexpected';
      // The strategy classes are not exported, so compare with what the two fixed policies return.
      const chosen = policy.call(fill);
      if (chosen === new AlwaysDense().call()) return 'dense';
      return chosen === new AlwaysSparse().call() ? 'sparse' : 'unexpected';
    },
    cellError: (address) => {
      const raw = hf.getCellValue(toAddress(address));
      if (!(raw instanceof DetailedCellError)) return undefined;
      return { type: raw.type, value: raw.value, message: raw.message };
    },
    cellValueType: (address) => hf.getCellValueType(toAddress(address)),
  };
}

function buildLibraryEngine(
  sheets: EngineSheets,
  config: EngineConfig,
  namedExpressions: readonly EngineNamedExpression[],
): HyperFormula {
  const { addressMapping, ...libraryOptions } = config;
  return HyperFormula.buildFromSheets(
    sheets,
    {
      ...libraryOptions,
      chooseAddressMappingPolicy: new DenseSparseChooseBasedOnThreshold(addressMapping.threshold),
    },
    namedExpressions.map((entry) => ({
      name: entry.name,
      expression: entry.expression,
      ...(entry.scope === undefined ? {} : { scope: entry.scope }),
    })),
  );
}

export function buildEngine(
  sheets: EngineSheets,
  config: EngineConfig,
  namedExpressions: readonly EngineNamedExpression[],
): EngineInstance {
  return wrap(buildLibraryEngine(sheets, config, namedExpressions));
}

// The same engine as `buildEngine`, with the probes that only tests use.
export function buildEngineForTests(
  sheets: EngineSheets,
  config: EngineConfig,
  namedExpressions: readonly EngineNamedExpression[],
): TestEngineInstance {
  return wrapForTests(buildLibraryEngine(sheets, config, namedExpressions));
}
