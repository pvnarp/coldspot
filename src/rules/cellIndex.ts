import { parseCellAddress } from '../model/address';
import type { ConstantValue, WorkbookModel } from '../model/workbook';
import { buildSheetCellKinds, inAnnotatedArray } from '../engine/cellKinds';
import type { SheetCellKinds } from '../engine/cellKinds';

export type CellEntry =
  | { kind: 'constant'; value: ConstantValue }
  | { kind: 'formula' }
  | { kind: 'empty' };

export interface CellIndex {
  // Model sheet names, in model order.
  readonly sheetNames: readonly string[];
  // The model name for a sheet key, or undefined when the sheet is unknown.
  sheetNameOf(key: string): string | undefined;
  // What the model holds at a canonical address. Undefined only for an unknown sheet. A cell
  // inside an array formula range is a formula, and a cell the model does not list is empty.
  entryAt(key: string, canonical: string): CellEntry | undefined;
}

// The sheet comparison key. It is the lower-cased name, the comparison the engine uses.
export function sheetKey(name: string): string {
  return name.toLowerCase();
}

interface SheetIndex {
  name: string;
  kinds: SheetCellKinds;
  constants: Map<string, ConstantValue>;
}

// Builds a read-only index of the cells of a workbook model. The model is not changed. When two
// sheet names collide under lower-casing, the later sheet answers for the key.
export function buildCellIndex(model: WorkbookModel): CellIndex {
  const sheets = new Map<string, SheetIndex>();
  for (const sheet of model.sheets) {
    const constants = new Map<string, ConstantValue>();
    for (const cell of sheet.cells) {
      if (cell.kind !== 'constant') continue;
      const parsed = parseCellAddress(cell.address);
      if (parsed.ok) constants.set(parsed.canonical, cell.value);
    }
    sheets.set(sheetKey(sheet.name), { name: sheet.name, kinds: buildSheetCellKinds(sheet), constants });
  }
  const sheetNames = model.sheets.map((sheet) => sheet.name);
  return {
    sheetNames,
    sheetNameOf(key: string): string | undefined {
      return sheets.get(key)?.name;
    },
    entryAt(key: string, canonical: string): CellEntry | undefined {
      const sheet = sheets.get(key);
      if (sheet === undefined) return undefined;
      const parsed = parseCellAddress(canonical);
      if (!parsed.ok) return { kind: 'empty' };
      if (inAnnotatedArray(sheet.kinds, parsed.canonical)) return { kind: 'formula' };
      const kind = sheet.kinds.cells.get(parsed.canonical);
      if (kind === 'formula') return { kind: 'formula' };
      const value = sheet.constants.get(parsed.canonical);
      return value === undefined ? { kind: 'empty' } : { kind: 'constant', value };
    },
  };
}
