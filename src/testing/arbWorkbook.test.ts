import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatColumn, parseCellAddress } from '../model/address';
import type { CellModel } from '../model/workbook';
import { arbWorkbookModel, reserveArrayRanges } from './arbWorkbook';

// Addresses a cell's array range covers, other than the anchor itself.
function coveredAddresses(cell: CellModel): string[] {
  if (cell.kind !== 'formula' || cell.arrayRange === undefined) return [];
  const [from, to] = cell.arrayRange.split(':');
  const a = parseCellAddress(from);
  const b = parseCellAddress(to);
  if (!a.ok || !b.ok) throw new Error(`bad array range ${cell.arrayRange}`);
  const out: string[] = [];
  for (let row = a.row; row <= b.row; row += 1) {
    for (let column = a.column; column <= b.column; column += 1) {
      const parsed = parseCellAddress(`${columnLetters(column)}${row}`);
      if (parsed.ok && parsed.canonical !== cell.address) out.push(parsed.canonical);
    }
  }
  return out;
}

function columnLetters(column: number): string {
  return formatColumn(column);
}

describe('reserveArrayRanges', () => {
  const constant = (address: string): CellModel => ({
    address,
    kind: 'constant',
    value: { type: 'number', value: 1 },
  });
  const array = (address: string, arrayRange: string): CellModel => ({
    address,
    kind: 'formula',
    formula: 'SUM(A1:A3)',
    arrayRange,
  });

  it('drops the array range of an anchor whose covered address holds another cell, and keeps the cells', () => {
    const result = reserveArrayRanges([array('A1', 'A1:A2'), constant('A2')]);
    expect(result).toEqual([
      { address: 'A1', kind: 'formula', formula: 'SUM(A1:A3)' },
      constant('A2'),
    ]);
  });

  it('keeps an array range whose covered address is free', () => {
    const cells = [array('A1', 'A1:A2'), constant('B1')];
    expect(reserveArrayRanges(cells)).toEqual(cells);
  });
});

describe('arbWorkbookModel array ranges', () => {
  // Feature: workbook-import-formula-runner, generator (5.1): no generated cell lies inside another cell's array range except the anchor
  it('Feature: workbook-import-formula-runner, generator (5.1): no generated cell lies inside another cell array range except the anchor', () => {
    fc.assert(
      fc.property(arbWorkbookModel, (model) => {
        for (const sheet of model.sheets) {
          const addresses = new Set(sheet.cells.map((cell) => cell.address));
          expect(addresses.size).toBe(sheet.cells.length);
          const covered = new Set<string>();
          for (const cell of sheet.cells) {
            for (const address of coveredAddresses(cell)) {
              expect(addresses.has(address)).toBe(false);
              expect(covered.has(address)).toBe(false);
              covered.add(address);
            }
          }
        }
      }),
      { numRuns: 300 },
    );
  });
});
