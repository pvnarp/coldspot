/**
 * Feature: guided-check-ui, Property 6: Testable_Count adds up and matches a separate count
 * Feature: guided-check-ui, Property 7: Marks only lower the testable number
 * Validates: Requirements 9.2, 9.3, 9.5, 9.7, 9.12, 9.13
 *
 * Generator: models with constants, formulas, array anchors, hidden sheets and sheet names that
 * differ only in case, with Findings of every kind on random cells (several marks on one cell).
 * Oracle: a counter written in this file with its own `name lower-cased + "!" + address` key.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cannotTestFinding, type Finding } from '../../model/findings';
import type { CellModel, SheetModel, WorkbookModel } from '../../model/workbook';
import { testableCount } from './testableCount';

const NAMES = ['Data', 'data', 'Tracker', 'Sheet 3'];
const ADDRESSES = ['A1', 'A2', 'B1', 'B2', 'C3', 'D4'];

const arbCell = (address: string): fc.Arbitrary<CellModel> =>
  fc.oneof(
    fc.constant<CellModel>({ address, kind: 'constant', value: { type: 'number', value: 1 } }),
    fc.constant<CellModel>({ address, kind: 'formula', formula: 'A1' }),
    fc.constant<CellModel>({ address, kind: 'formula', formula: 'A1', arrayRange: `${address}:${address}` }),
  );

const arbSheet = (name: string): fc.Arbitrary<SheetModel> =>
  fc
    .tuple(
      fc.subarray(ADDRESSES),
      fc.constantFrom<SheetModel['visibility']>('visible', 'hidden', 'veryHidden'),
    )
    .chain(([addresses, visibility]) =>
      fc.tuple(...addresses.map(arbCell)).map((cells) => ({ name, visibility, cells })),
    );

const arbModel: fc.Arbitrary<WorkbookModel> = fc
  .subarray(NAMES, { minLength: 1 })
  .chain((names) => fc.tuple(...names.map(arbSheet)))
  .map((sheets) => ({ fileName: 'x.xlsx', date1904: false, sheets, names: [], externalLinks: [] }));

const arbFinding: fc.Arbitrary<Finding> = fc
  .tuple(fc.constantFrom(...NAMES, 'Data'.toUpperCase()), fc.constantFrom(...ADDRESSES), fc.nat(7))
  .map(([sheet, address, kind]): Finding => {
    const cell = { sheet, address };
    switch (kind) {
      case 0:
        return cannotTestFinding(cell, 'A1', { type: 'unparsable' });
      case 1:
        return cannotTestFinding(cell, 'A1', { type: 'volatile', functions: ['NOW'] });
      case 2:
        return { kind: 'errorValue', cell, formula: 'A1', code: '#DIV/0!', message: 'm' };
      case 3:
        return { kind: 'lookupWarning', cell, formula: 'A1', functions: ['VLOOKUP'], message: 'm' };
      case 4:
        // Requirement 9.5: a circular reference lowers no count, whatever the cells it names.
        return {
          kind: 'circularReference',
          cells: [
            { cell, formula: 'A1' },
            { cell: { sheet, address: 'B2' }, formula: 'A1' },
          ],
          message: 'm',
        };
      case 5:
        return { kind: 'nameConflict', name: 'TRUE', scope: null, message: 'm' };
      case 6:
        return { kind: 'outOfScope', feature: 'macros', message: 'm' };
      default:
        return { kind: 'outOfScope', feature: 'externalLink', sheet, message: 'm' };
    }
  });

// The test's own oracle: the formula cells of each sheet and the marked ones, by its own key.
function oracle(model: WorkbookModel, findings: readonly Finding[]): { n: number; t: number }[] {
  const marked = new Set<string>();
  for (const f of findings) if (f.kind === 'cannotTest') marked.add(`${f.cell.sheet.toLowerCase()}!${f.cell.address}`);
  return model.sheets.map((sheet) => {
    const formulas = sheet.cells.filter((c) => 'formula' in c);
    const bad = formulas.filter((c) => marked.has(`${sheet.name.toLowerCase()}!${c.address}`));
    return { n: formulas.length, t: formulas.length - bad.length };
  });
}

describe('Feature: guided-check-ui, Property 6: Testable_Count adds up and matches a separate count', () => {
  it('has t + marked = n, 0 <= t <= n, totals as sums, and equals the separate count', () => {
    fc.assert(
      fc.property(arbModel, fc.array(arbFinding, { maxLength: 12 }), (model, findings) => {
        const count = testableCount(model, findings);
        const expected = oracle(model, findings);
        expect(count.sheets.map((s) => s.pair)).toEqual(expected);
        expect(count.sheets.map((s) => s.name)).toEqual(model.sheets.map((s) => s.name));
        for (const s of count.sheets) {
          expect(s.pair.t).toBeGreaterThanOrEqual(0);
          expect(s.pair.t).toBeLessThanOrEqual(s.pair.n);
        }
        expect(count.total.n).toBe(expected.reduce((a, b) => a + b.n, 0));
        expect(count.total.t).toBe(expected.reduce((a, b) => a + b.t, 0));
      }),
      { numRuns: 200 },
    );
  });
});

describe('Feature: guided-check-ui, Property 7: Marks only lower the testable number', () => {
  it('keeps n, never raises t, and only a cannot-test Finding on a formula cell lowers it', () => {
    fc.assert(
      fc.property(arbModel, fc.array(arbFinding, { maxLength: 8 }), arbFinding, (model, findings, extra) => {
        const before = testableCount(model, findings);
        const after = testableCount(model, [...findings, extra]);
        expect(after.total.n).toBe(before.total.n);
        expect(after.total.t).toBeLessThanOrEqual(before.total.t);
        if (extra.kind !== 'cannotTest') expect(after).toEqual(before);
      }),
      { numRuns: 200 },
    );
  });
});
