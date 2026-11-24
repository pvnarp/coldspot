import { DenseSparseChooseBasedOnThreshold, DetailedCellError, HyperFormula } from 'hyperformula';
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
  calculateFormula(formula: string, sheet: number): EngineValue;
  dependents(node: EngineNode): EngineNode[];
  precedents(node: EngineNode): EngineNode[];
  // Which address mapping the built engine picks for a sheet that is `fill` full (0 to 1).
  // 'unexpected' means the engine's policy is not the threshold policy.
  addressMappingChoice(fill: number): 'dense' | 'sparse' | 'unexpected';
  destroy(): void;
}

export function registeredFunctionNames(): string[] {
  return HyperFormula.getRegisteredFunctionNames('enGB');
}

function toValue(raw: unknown): EngineValue {
  if (raw instanceof DetailedCellError) return { errorType: raw.type };
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' || typeof raw === 'string' || typeof raw === 'boolean') return raw;
  // An array result (a spill) is not a scalar the callers read.
  return { errorType: 'SPILL' };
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
    calculateFormula: (formula, sheet) => {
      return toValue(hf.calculateFormula(formula, sheet));
    },
    dependents: (node) => hf.getCellDependents(toNode(node)).map(fromNode),
    precedents: (node) => hf.getCellPrecedents(toNode(node)).map(fromNode),
    addressMappingChoice: (fill) => {
      const policy = hf.getConfig().chooseAddressMappingPolicy;
      if (!(policy instanceof DenseSparseChooseBasedOnThreshold)) return 'unexpected';
      return policy.call(fill).name === 'DenseStrategy' ? 'dense' : 'sparse';
    },
    destroy: () => {
      hf.destroy();
    },
  };
}

export function buildEngine(
  sheets: EngineSheets,
  config: EngineConfig,
  namedExpressions: readonly EngineNamedExpression[],
): EngineInstance {
  const { addressMapping, ...libraryOptions } = config;
  const hf = HyperFormula.buildFromSheets(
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
  return wrap(hf);
}
