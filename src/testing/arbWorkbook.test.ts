// The property tests in this file are supplementary checks: the design assigns them no property
// number, so they carry the tag "generator (5.1)" and no "Property N".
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
    const result = reserveArrayRanges(cells);
    expect(result).toEqual(cells);
    expect(result[0]).toMatchObject({ address: 'A1', arrayRange: 'A1:A2' });
  });

  it('drops a longer range when a middle address holds another cell', () => {
    const result = reserveArrayRanges([array('A1', 'A1:A3'), constant('A2')]);
    expect(result[0]).toEqual({ address: 'A1', kind: 'formula', formula: 'SUM(A1:A3)' });
    expect(result[1]).toEqual(constant('A2'));
  });

  it('drops a rectangular range when any covered address holds another cell', () => {
    const result = reserveArrayRanges([array('A1', 'A1:B2'), constant('B1')]);
    expect(result[0]).toEqual({ address: 'A1', kind: 'formula', formula: 'SUM(A1:A3)' });
  });

  it('reserves every address a kept rectangular range covers against a later range', () => {
    const result = reserveArrayRanges([array('A2', 'A2:B3'), array('B1', 'B1:B2')]);
    expect(result[0]).toMatchObject({ address: 'A2', arrayRange: 'A2:B3' });
    expect(result[1]).toEqual({ address: 'B1', kind: 'formula', formula: 'SUM(A1:A3)' });
  });
});

describe('arbWorkbookModel array ranges', () => {
  // Supplementary check: the design assigns the generator no property number (tag "generator (5.1)").
  // Feature: workbook-import-formula-runner, generator (5.1): no generated cell lies inside another cell's array range except the anchor
  it('Feature: workbook-import-formula-runner, generator (5.1): no generated cell lies inside another cell array range except the anchor', () => {
    let runsWithArrayRange = 0;
    fc.assert(
      fc.property(arbWorkbookModel, (model) => {
        let hasArrayRange = false;
        for (const sheet of model.sheets) {
          const addresses = new Set(sheet.cells.map((cell) => cell.address));
          expect(addresses.size).toBe(sheet.cells.length);
          const covered = new Set<string>();
          for (const cell of sheet.cells) {
            if (cell.kind === 'formula' && cell.arrayRange !== undefined) hasArrayRange = true;
            for (const address of coveredAddresses(cell)) {
              expect(addresses.has(address)).toBe(false);
              expect(covered.has(address)).toBe(false);
              covered.add(address);
            }
          }
        }
        if (hasArrayRange) runsWithArrayRange += 1;
      }),
      { numRuns: 300 },
    );
    // The check above means nothing if no run holds an array range.
    expect(runsWithArrayRange).toBeGreaterThan(0);
  });
});
