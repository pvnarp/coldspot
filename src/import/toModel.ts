import { parseCellAddress } from '../model/address';
import type {
  CellModel,
  ConstantValue,
  DefinedNameModel,
  ErrorLiteral,
  SheetModel,
  SheetVisibility,
  WorkbookModel,
} from '../model/workbook';

// Pure conversion from the object SheetJS returns to the WorkbookModel (design, "What toModel reads").
// The types below describe only the parts of the SheetJS object that are read. This file does not
// import xlsx.

export interface SheetJsDefinedName {
  Name?: unknown;
  Ref?: unknown;
  /** Index into SheetNames for a sheet-local name. */
  Sheet?: unknown;
}

export interface SheetJsWorkbook {
  SheetNames: readonly string[];
  /** Each sheet maps cell addresses to cell objects and keys starting with `!` to metadata. */
  Sheets: Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>;
  Workbook?: {
    WBProps?: { date1904?: unknown };
    Sheets?: readonly ({ Hidden?: unknown } | undefined)[];
    Names?: readonly SheetJsDefinedName[];
  };
}

const ERROR_LITERALS: readonly ErrorLiteral[] = [
  '#NULL!',
  '#DIV/0!',
  '#VALUE!',
  '#REF!',
  '#NAME?',
  '#NUM!',
  '#N/A',
  '#GETTING_DATA',
];

// BIFF error codes, used only when the display text is missing or not an error literal.
const ERROR_BY_CODE: ReadonlyMap<number, ErrorLiteral> = new Map<number, ErrorLiteral>([
  [0x00, '#NULL!'],
  [0x07, '#DIV/0!'],
  [0x0f, '#VALUE!'],
  [0x17, '#REF!'],
  [0x1d, '#NAME?'],
  [0x24, '#NUM!'],
  [0x2a, '#N/A'],
  [0x2b, '#GETTING_DATA'],
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

// Requirement 4.2: each line break in formula text (CRLF, a lone CR or a lone LF) is one LF.
// SheetJS 0.20.3 does this for CRLF in an ordinary formula only.
function oneLineFeed(text: string): string {
  return text.replace(/\r\n|\r/g, '\n');
}

function errorConstant(display: unknown, code: unknown): ConstantValue | undefined {
  if (typeof display === 'string') {
    const literal = ERROR_LITERALS.find((candidate) => candidate === display);
    if (literal !== undefined) return { type: 'error', code: literal };
  }
  if (typeof code === 'number') {
    const literal = ERROR_BY_CODE.get(code);
    if (literal !== undefined) return { type: 'error', code: literal };
  }
  return undefined;
}

// A constant for a cell with no formula, or undefined when the cell is empty or unreadable.
function constantOf(cell: Record<string, unknown>): ConstantValue | undefined {
  switch (cell.t) {
    case 'n':
      return typeof cell.v === 'number' && Number.isFinite(cell.v) ? { type: 'number', value: cell.v } : undefined;
    case 's':
      return typeof cell.v === 'string' ? { type: 'text', value: cell.v } : undefined;
    case 'b':
      return typeof cell.v === 'boolean' ? { type: 'boolean', value: cell.v } : undefined;
    case 'e':
      return errorConstant(cell.w, cell.v);
    default:
      return undefined;
  }
}

interface Box {
  readonly column1: number;
  readonly row1: number;
  readonly column2: number;
  readonly row2: number;
}

function parseBox(text: string): Box | undefined {
  const [first, second, ...rest] = text.split(':');
  if (first === undefined || rest.length > 0) return undefined;
  const a = parseCellAddress(first);
  const b = parseCellAddress(second ?? first);
  if (!a.ok || !b.ok) return undefined;
  return {
    column1: Math.min(a.column, b.column),
    row1: Math.min(a.row, b.row),
    column2: Math.max(a.column, b.column),
    row2: Math.max(a.row, b.row),
  };
}

function inside(box: Box, column: number, row: number): boolean {
  return column >= box.column1 && column <= box.column2 && row >= box.row1 && row <= box.row2;
}

interface Located {
  readonly column: number;
  readonly row: number;
  readonly cell: CellModel;
}

function sheetCells(sheet: Readonly<Record<string, unknown>>): CellModel[] {
  const found: { key: string; column: number; row: number; cell: Record<string, unknown> }[] = [];
  for (const key of Object.keys(sheet)) {
    if (key.startsWith('!')) continue;
    const cell = sheet[key];
    const address = parseCellAddress(key);
    if (!isRecord(cell) || !address.ok) continue;
    found.push({ key: address.canonical, column: address.column, row: address.row, cell });
  }

  // Anchor ranges first, so that a cached array result is never loaded as a constant.
  const anchors = new Map<string, Box>();
  for (const entry of found) {
    if (typeof entry.cell.f === 'string' && entry.cell.f !== '' && typeof entry.cell.F === 'string') {
      const box = parseBox(entry.cell.F.replace(/\$/g, ''));
      if (box !== undefined) anchors.set(entry.key, box);
    }
  }

  const located: Located[] = [];
  for (const entry of found) {
    const box = anchors.get(entry.key);
    if (box !== undefined) {
      located.push({
        column: entry.column,
        row: entry.row,
        cell: {
          address: entry.key,
          kind: 'formula',
          formula: oneLineFeed(entry.cell.f as string),
          arrayRange: (entry.cell.F as string).replace(/\$/g, ''),
        },
      });
      continue;
    }
    if (typeof entry.cell.f === 'string' && entry.cell.f !== '') {
      located.push({
        column: entry.column,
        row: entry.row,
        cell: { address: entry.key, kind: 'formula', formula: oneLineFeed(entry.cell.f) },
      });
      continue;
    }
    let inArray = false;
    for (const other of anchors.values()) {
      if (inside(other, entry.column, entry.row)) {
        inArray = true;
        break;
      }
    }
    if (inArray) continue;
    const value = constantOf(entry.cell);
    if (value !== undefined) {
      located.push({ column: entry.column, row: entry.row, cell: { address: entry.key, kind: 'constant', value } });
    }
  }

  located.sort((a, b) => a.row - b.row || a.column - b.column);
  return located.map((item) => item.cell);
}

function visibilityOf(hidden: unknown): SheetVisibility {
  if (hidden === 1) return 'hidden';
  if (hidden === 2) return 'veryHidden';
  return 'visible';
}

function definedNames(workbook: SheetJsWorkbook): DefinedNameModel[] {
  const result: DefinedNameModel[] = [];
  for (const entry of workbook.Workbook?.Names ?? []) {
    if (typeof entry.Name !== 'string' || typeof entry.Ref !== 'string') continue;
    const lower = entry.Name.toLowerCase();
    if (lower.startsWith('_xlnm.') || lower.startsWith('_xlfn.')) continue;
    if (typeof entry.Sheet === 'number') {
      const scope = workbook.SheetNames[entry.Sheet];
      // A local name whose sheet index points nowhere is dropped rather than given a guessed scope.
      if (scope !== undefined) result.push({ name: entry.Name, scope, reference: entry.Ref });
    } else {
      result.push({ name: entry.Name, scope: null, reference: entry.Ref });
    }
  }
  return result;
}

// External links are filled in by importWorkbook from the package inspection, so none are read here.
export function toModel(workbook: SheetJsWorkbook, fileName: string): WorkbookModel {
  const flag = workbook.Workbook?.WBProps?.date1904;
  const sheets: SheetModel[] = workbook.SheetNames.map((name, index) => ({
    name,
    visibility: visibilityOf(workbook.Workbook?.Sheets?.[index]?.Hidden),
    cells: sheetCells(workbook.Sheets[name] ?? {}),
  }));
  return {
    fileName,
    date1904: flag === true || flag === 1 || flag === '1' || flag === 'true',
    sheets,
    names: definedNames(workbook),
    externalLinks: [],
  };
}
