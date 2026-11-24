// The workbook model: plain, serializable data that the Import_Worker produces and
// the Engine_Worker loads. It holds only objects, arrays, strings, finite numbers and
// booleans. Optional fields are omitted, never set to undefined. Cells are sorted by
// row then column, so deep equality is meaningful.

export type SheetVisibility = 'visible' | 'hidden' | 'veryHidden';

export type ErrorLiteral =
  | '#NULL!'
  | '#DIV/0!'
  | '#VALUE!'
  | '#REF!'
  | '#NAME?'
  | '#NUM!'
  | '#N/A'
  | '#GETTING_DATA';

export type ConstantValue =
  | { type: 'number'; value: number }
  | { type: 'text'; value: string }
  | { type: 'boolean'; value: boolean }
  | { type: 'error'; code: ErrorLiteral };

export interface ConstantCellModel {
  /** Canonical A1 text, upper case, no `$`. */
  address: string;
  kind: 'constant';
  value: ConstantValue;
}

export interface FormulaCellModel {
  address: string;
  kind: 'formula';
  /** As SheetJS returns it with xlfn: true. No leading `=`. */
  formula: string;
  /** Present only on an array formula anchor, for example `F1:F2`. */
  arrayRange?: string;
}

export type CellModel = ConstantCellModel | FormulaCellModel;

export interface SheetModel {
  name: string;
  visibility: SheetVisibility;
  /** Non-empty cells only, sorted by row then column. */
  cells: CellModel[];
}

export interface DefinedNameModel {
  name: string;
  /** Sheet name, or null for workbook scope. */
  scope: string | null;
  /** The stored text, for example `Sheet1!$A$1` or `7`. */
  reference: string;
}

export interface ExternalLinkModel {
  /** 1-based, as written in formulas: `[1]`. */
  index: number;
  /** Base name of the target, or null when unknown. */
  file: string | null;
}

export interface WorkbookModel {
  fileName: string;
  date1904: boolean;
  /** File order, hidden sheets included. */
  sheets: SheetModel[];
  names: DefinedNameModel[];
  externalLinks: ExternalLinkModel[];
}
