import { parseCellAddress } from '../model/address';
import type { FailedSheet } from '../model/summary';
import type { SheetModel, WorkbookModel } from '../model/workbook';
import { readArrayRange } from './cellKinds';

// Most array slots one sheet may need (design, "Load limits").
export const MAX_ALLOCATION = 2_000_000;

export interface LoadPlan {
  loadable: SheetModel[];
  failed: FailedSheet[];
}

// The key HyperFormula uses to compare sheet names (design, "Sheet key").
function sheetKey(name: string): string {
  return name.toLowerCase();
}

// Reads an address and returns its corner cell. Returns null when it is not a cell inside the
// limits of 8.2.
function readCorners(text: string): { column: number; row: number }[] | null {
  const corners: { column: number; row: number }[] = [];
  for (const part of text.split(':')) {
    const parsed = parseCellAddress(part);
    if (!parsed.ok) return null;
    corners.push({ column: parsed.column, row: parsed.row });
  }
  return corners;
}

// Allocation of a dense array: one slot per row up to the last used row, plus the length of
// every used row (its last used column). Returns null when a cell address is outside the limits.
function allocationOf(sheet: SheetModel): number | null {
  const rowLengths = new Map<number, number>();
  let lastRow = 0;
  for (const cell of sheet.cells) {
    const corners = readCorners(cell.address);
    if (corners === null || corners.length !== 1) return null;
    const corner = corners[0];
    if (corner === undefined) return null;
    if (cell.kind === 'formula' && cell.arrayRange !== undefined && readArrayRange(cell.arrayRange) === null) {
      // The design gives one reason for an unreadable array range, out_of_range. A range of three
      // endpoints is unreadable in the same way. (PR #28 review round 5, should fix.)
      return null;
    }
    lastRow = Math.max(lastRow, corner.row);
    rowLengths.set(corner.row, Math.max(rowLengths.get(corner.row) ?? 0, corner.column));
  }
  let slots = lastRow;
  for (const length of rowLengths.values()) slots += length;
  return slots;
}

// Which sheets can load, decided before anything is built. A sheet gets one reason. A sheet
// with an address outside the limits is `out_of_range` (its allocation has no meaning). Then
// `duplicate_name` (every sheet that shares a key fails, so the key map stays one to one), then
// `too_large`. The design does not rank the reasons; this is how it is read.
export function planLoad(model: WorkbookModel): LoadPlan {
  const keyCounts = new Map<string, number>();
  for (const sheet of model.sheets) {
    const key = sheetKey(sheet.name);
    keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
  }
  const loadable: SheetModel[] = [];
  const failed: FailedSheet[] = [];
  for (const sheet of model.sheets) {
    const allocation = allocationOf(sheet);
    if (allocation === null) {
      failed.push({ name: sheet.name, reason: 'out_of_range' });
    } else if ((keyCounts.get(sheetKey(sheet.name)) ?? 0) > 1) {
      failed.push({ name: sheet.name, reason: 'duplicate_name' });
    } else if (allocation > MAX_ALLOCATION) {
      failed.push({ name: sheet.name, reason: 'too_large' });
    } else {
      loadable.push(sheet);
    }
  }
  return { loadable, failed };
}
