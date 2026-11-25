import {
  AlwaysDense,
  AlwaysSparse,
  CellError,
  DenseSparseChooseBasedOnThreshold,
  DetailedCellError,
  ErrorType,
  HyperFormula,
  NamedExpressionNameIsAlreadyTakenError,
  NamedExpressionNameIsInvalidError,
  NoRelativeAddressesAllowedError,
} from 'hyperformula';
import type { RawCellContent, SimpleCellAddress, SimpleCellRange } from 'hyperformula';
import type { EngineConfig } from './config';
import { EngineFaultError } from './cellResult';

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

// The engine's own footprint of an array (spill) formula: the cell that holds the formula and the
// rectangle the engine reserves for its result. A blocked spill has the anchor cell only.
export interface EngineArrayExtent {
  anchor: EngineAddress;
  range: EngineRange;
}

export interface EngineInstance {
  sheetId(name: string): number | undefined;
  // The array footprint that a cell belongs to, as the engine reports it (the anchor or any
  // member), or undefined when the cell is not part of an array.
  arrayExtent(address: EngineAddress): EngineArrayExtent | undefined;
  // True when the engine could not parse the formula at the cell. A readable formula that returns
  // `#ERROR!` (the error literal, or a reader of such a cell) is not a parse failure: the engine
  // gives only a parse failure a message that starts with "Parsing error".
  isParseFailure(address: EngineAddress): boolean;
  cellValue(address: EngineAddress): EngineValue;
  cellSerialized(address: EngineAddress): EngineContent;
  // True when the cell is part of an array (spill) formula, as the engine reports it.
  isArrayCell(address: EngineAddress): boolean;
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
  // The number the library returns at a cell before the adapter converts it, or undefined when
  // that value is not a number. A test uses it to tell a real NaN or infinity read from a finite
  // read, so a conversion to the NUM error cannot hide a wrong result.
  cellRawNumber(address: EngineAddress): number | undefined;
}

export function registeredFunctionNames(): string[] {
  return HyperFormula.getRegisteredFunctionNames('enGB');
}

// The library refused to define a name: the name is already taken or not valid, or the definition
// holds a relative address (the three errors `addNamedExpression` documents for a name that cannot
// be added, HyperFormula 3.5.0 typings). Any other error from the library is not a refusal.
export class EngineNameRefusedError extends Error {
  constructor() {
    super('name refused');
    this.name = 'EngineNameRefusedError';
  }
}

function isNameRefusal(error: unknown): boolean {
  return (
    error instanceof NamedExpressionNameIsAlreadyTakenError ||
    error instanceof NamedExpressionNameIsInvalidError ||
    error instanceof NoRelativeAddressesAllowedError
  );
}

// Converts what the library returns at one cell to a plain value. Exported so that a test can pass
// a hand-built raw value (the engine never produces #LIC! under a key that loads).
export function convertRawValue(raw: unknown): EngineValue {
  if (raw instanceof DetailedCellError) {
    // A license error means the engine is not usable, so it is a fault wherever it is read.
    if (raw.type === ErrorType.LIC) throw new EngineFaultError('license');
    return { errorType: raw.type };
  }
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

export function convertRawResult(raw: unknown): EngineResult {
  if (!Array.isArray(raw)) return convertRawValue(raw);
  return {
    matrix: raw.map((row: unknown) =>
      Array.isArray(row) ? row.map(convertRawValue) : [convertRawValue(row)],
    ),
  };
}

// A raw value of the kind the library returns for a license error, for tests of the fault path.
export function licenseErrorRawForTests(): unknown {
  return new DetailedCellError(new CellError(ErrorType.LIC), '#LIC!');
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

// The library's array vertex class is not exported, so its type comes from the array mapping and
// a vertex is recognized by the methods only an array vertex has.
type ArrayVertex = NonNullable<ReturnType<HyperFormula['arrayMapping']['getArrayByCorner']>>;

function isArrayVertex(vertex: unknown): vertex is ArrayVertex {
  return (
    typeof vertex === 'object' &&
    vertex !== null &&
    'getRangeOrUndef' in vertex &&
    typeof vertex.getRangeOrUndef === 'function' &&
    'leftCorner' in vertex
  );
}

function readArrayExtent(hf: HyperFormula, address: EngineAddress): EngineArrayExtent | undefined {
  const vertex: unknown = hf.dependencyGraph.getCell(toAddress(address));
  if (!isArrayVertex(vertex)) return undefined;
  const corner = vertex.leftCorner;
  const anchor: EngineAddress = { sheet: corner.sheet, row: corner.row, col: corner.col };
  const range = vertex.getRangeOrUndef();
  if (range === undefined) return { anchor, range: { start: anchor, end: anchor } };
  return {
    anchor,
    range: {
      start: { sheet: range.start.sheet, row: range.start.row, col: range.start.col },
      end: { sheet: range.end.sheet, row: range.end.row, col: range.end.col },
    },
  };
}

function wrap(hf: HyperFormula): EngineInstance {
  return {
    arrayExtent: (address) => readArrayExtent(hf, address),
    isParseFailure: (address) => {
      const raw: unknown = hf.getCellValue(toAddress(address));
      return (
        raw instanceof DetailedCellError &&
        raw.type === ErrorType.ERROR &&
        raw.message.startsWith('Parsing error') &&
        // A readable formula that reads a parse failure inherits its message, and it has precedents.
        hf.getCellPrecedents(toAddress(address)).length === 0
      );
    },
    sheetId: (name) => hf.getSheetId(name),
    cellValue: (address) => convertRawValue(hf.getCellValue(toAddress(address))),
    cellSerialized: (address) => toContent(hf.getCellSerialized(toAddress(address))),
    isArrayCell: (address) => hf.isCellPartOfArray(toAddress(address)),
    setCells: (writes) => {
      hf.batch(() => {
        for (const write of writes) hf.setCellContents(toAddress(write.address), write.content);
      });
    },
    addNamedExpression: (name, expression, scope) => {
      try {
        hf.addNamedExpression(name, expression, scope);
      } catch (error) {
        if (isNameRefusal(error)) throw new EngineNameRefusedError();
        throw error;
      }
    },
    namedExpressionFormula: (name, scope) => hf.getNamedExpressionFormula(name, scope),
    calculateFormula: (formula, sheet) => convertRawResult(hf.calculateFormula(formula, sheet)),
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
    cellRawNumber: (address) => {
      const raw: unknown = hf.getCellValue(toAddress(address));
      return typeof raw === 'number' ? raw : undefined;
    },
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
