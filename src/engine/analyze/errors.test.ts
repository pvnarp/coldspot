import { describe, expect, it } from 'vitest';
import type { Finding } from '../../model/findings';
import { isPlainData } from '../../model/isPlainData';
import type {
  CellModel,
  DefinedNameModel,
  ErrorLiteral,
  SheetModel,
  WorkbookModel,
} from '../../model/workbook';
import { loadWorkbook } from '../loadWorkbook';
import { analyzeErrors } from './errors';
import { analyzeMarks } from './marks';

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function err(address: string, code: ErrorLiteral): CellModel {
  return { address, kind: 'constant', value: { type: 'error', code } };
}
function f(address: string, formula: string): CellModel {
  return { address, kind: 'formula', formula };
}
function sheet(name: string, cells: CellModel[]): SheetModel {
  return { name, visibility: 'visible', cells };
}
function model(sheets: SheetModel[], names: DefinedNameModel[] = []): WorkbookModel {
  return { fileName: 'x.xlsx', date1904: false, sheets, names, externalLinks: [] };
}
function run(m: WorkbookModel): Finding[] {
  const loaded = loadWorkbook(m);
  try {
    const { marks } = analyzeMarks(loaded, m);
    return analyzeErrors(loaded, m, marks).findings;
  } finally {
    loaded.engine.destroy();
  }
}
function errorValues(findings: Finding[]): Extract<Finding, { kind: 'errorValue' }>[] {
  return findings.filter((x): x is Extract<Finding, { kind: 'errorValue' }> => x.kind === 'errorValue');
}
function circles(findings: Finding[]): Extract<Finding, { kind: 'circularReference' }>[] {
  return findings.filter(
    (x): x is Extract<Finding, { kind: 'circularReference' }> => x.kind === 'circularReference',
  );
}
function summary(findings: Finding[]): string[] {
  return errorValues(findings).map((x) => `${x.cell.address}:${x.code}`);
}

describe('analyzeErrors: error values', () => {
  it('reports each code the engine gives for an unmarked formula cell, with its exact message', () => {
    const findings = run(
      model([
        sheet('S', [
          num('A1', 0),
          f('B1', '1/A1'),
          f('B2', '1+"x"'),
          f('B3', 'Nope!A1'),
          f('B4', 'NA()'),
          f('B5', 'SQRT(-1)'),
          f('B6', 'UnknownName'),
        ]),
      ]),
    );
    expect(summary(findings)).toEqual([
      'B1:#DIV/0!',
      'B2:#VALUE!',
      'B3:#REF!',
      'B4:#N/A',
      'B5:#NUM!',
      'B6:#NAME?',
    ]);
    expect(errorValues(findings)[0]).toEqual({
      kind: 'errorValue',
      cell: { sheet: 'S', address: 'B1' },
      formula: '1/A1',
      code: '#DIV/0!',
      message:
        'This cell shows #DIV/0!, which means this cell or a cell it depends on has a division by zero error.',
    });
    expect(isPlainData(findings)).toBe(true);
    expect(circles(findings)).toEqual([]);
  });

  it('gives a marked cell none, whatever its engine value', () => {
    const findings = run(model([sheet('S', [f('A1', 'FOOBAR(1)'), f('A2', 'A1+1')])]));
    expect(errorValues(findings)).toEqual([]);
  });

  it('gives a cell with an upstream mark only none', () => {
    const findings = run(model([sheet('S', [f('A1', 'NOW()'), f('B1', 'A1/0')])]));
    expect(errorValues(findings)).toEqual([]);
  });

  it('reports a cell that reads an error cell, with the same text for the code', () => {
    const findings = run(model([sheet('S', [f('A1', '1/0'), f('B1', 'A1')])]));
    expect(summary(findings)).toEqual(['A1:#DIV/0!', 'B1:#DIV/0!']);
    const [a, b] = errorValues(findings);
    expect(a?.message).toBe(b?.message);
  });

  it('reports a formula that reads an imported error constant, and not the constant', () => {
    const findings = run(model([sheet('S', [err('A1', '#DIV/0!'), f('B1', 'A1')])]));
    expect(summary(findings)).toEqual(['B1:#DIV/0!']);
  });

  it('gives no Finding to IFERROR over that constant, because its own value is not an error', () => {
    const findings = run(model([sheet('S', [err('A1', '#DIV/0!'), f('B1', 'IFERROR(A1,0)')])]));
    expect(findings).toEqual([]);
  });

  it('reports the formula =#CYCLE! outside any cycle as an error value and not a circular reference', () => {
    const findings = run(model([sheet('S', [f('A1', '#CYCLE!')])]));
    expect(summary(findings)).toEqual(['A1:#CYCLE!']);
    expect(errorValues(findings)[0]?.message).toBe(
      'This cell shows #CYCLE!, which means this cell or a cell it depends on has a cycle error, such as a formula that uses its own result, directly or through other cells.',
    );
    expect(circles(findings)).toEqual([]);
  });

  it('loads every other cell when a cycle exists', () => {
    const findings = run(
      model([sheet('S', [f('A1', 'B1'), f('B1', 'A1'), num('C1', 2), f('C2', 'C1*2'), f('C3', '1/0')])]),
    );
    expect(summary(findings)).toEqual(['C3:#DIV/0!']);
    expect(circles(findings)).toHaveLength(1);
  });
});

describe('analyzeErrors: cycles', () => {
  it('names a two-cell cycle once, in order, and gives neither cell an error value', () => {
    const findings = run(model([sheet('S', [f('A1', 'B1'), f('B1', 'A1')])]));
    expect(findings).toEqual([
      {
        kind: 'circularReference',
        cells: [
          { cell: { sheet: 'S', address: 'A1' }, formula: 'B1' },
          { cell: { sheet: 'S', address: 'B1' }, formula: 'A1' },
        ],
        message:
          'These cells refer to each other in a circle: S!A1 and S!B1. Change their formulas until none of these cells uses its own result, directly or through the others.',
      },
    ]);
  });

  it('treats a cell that reads a one-cell self-reference as a dependent, not a member', () => {
    const findings = run(
      model([
        sheet('S', [
          f('A1', 'A1'),
          f('B1', 'A1+1'),
          f('C1', 'IFERROR(A1,0)'),
          f('D1', 'IFERROR(A1,NA())'),
        ]),
      ]),
    );
    const groups = circles(findings);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.cells.map((c) => c.cell.address)).toEqual(['A1']);
    expect(groups[0]?.message).toBe(
      'S!A1 refers to itself. Change its formula so that it no longer uses its own result.',
    );
    expect(summary(findings)).toEqual(['B1:#CYCLE!', 'D1:#N/A']);
    expect(errorValues(findings)[1]?.message).toBe(
      'This cell shows #N/A, which means a value is not available in this cell or in a cell it depends on, for example because a search found nothing.',
    );
  });

  it('reports a group of two cells that each refer to themselves once, with no error value', () => {
    const findings = run(model([sheet('S', [f('A1', 'A1+B1'), f('B1', 'A1+B1')])]));
    expect(errorValues(findings)).toEqual([]);
    expect(circles(findings).map((g) => g.cells.map((c) => c.cell.address))).toEqual([['A1', 'B1']]);
  });

  it('reports two separate cycles as two Findings', () => {
    const findings = run(
      model([sheet('S', [f('A1', 'A1'), f('C3', 'D3'), f('D3', 'C3')])]),
    );
    expect(circles(findings).map((g) => g.cells.map((c) => c.cell.address))).toEqual([
      ['A1'],
      ['C3', 'D3'],
    ]);
  });

  it('names a marked cell in its group and gives it no error value', () => {
    const findings = run(model([sheet('S', [f('A1', 'B1+NOW()'), f('B1', 'A1')])]));
    expect(errorValues(findings)).toEqual([]);
    expect(circles(findings).map((g) => g.cells.map((c) => c.cell.address))).toEqual([['A1', 'B1']]);
  });

  it('follows a cycle through a range', () => {
    const findings = run(model([sheet('S', [f('A1', 'SUM(B1:B2)'), f('B2', 'A1')])]));
    expect(circles(findings).map((g) => g.cells.map((c) => c.cell.address))).toEqual([['A1', 'B2']]);
  });

  it('follows a cycle through a defined name and names exactly the workbook cell', () => {
    const findings = run(
      model([sheet('Sheet1', [f('A1', 'LoopCell')])], [
        { name: 'LoopCell', scope: null, reference: 'Sheet1!$A$1' },
      ]),
    );
    expect(findings).toEqual([
      {
        kind: 'circularReference',
        cells: [{ cell: { sheet: 'Sheet1', address: 'A1' }, formula: 'LoopCell' }],
        message:
          'Sheet1!A1 refers to itself. Change its formula so that it no longer uses its own result.',
      },
    ]);
  });

  it('lists the cells in tab order and then row and column, not engine sheet id or column text', () => {
    // The engine numbers "2026" first; the tab order puts "Ops' Q1" first.
    const ops = "'Ops'' Q1'";
    const findings = run(
      model([
        sheet("Ops' Q1", [
          f('B4', `${ops}!Z4`),
          f('Z4', `${ops}!AA4`),
          f('AA4', `${ops}!B10`),
          f('B10', '\'2026\'!A1'),
        ]),
        sheet('2026', [f('A1', `${ops}!B4`)]),
      ]),
    );
    const groups = circles(findings);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.cells.map((c) => `${c.cell.sheet}!${c.cell.address}`)).toEqual([
      "Ops' Q1!B4",
      "Ops' Q1!Z4",
      "Ops' Q1!AA4",
      "Ops' Q1!B10",
      '2026!A1',
    ]);
    expect(groups[0]?.message).toBe(
      "These cells refer to each other in a circle: Ops' Q1!B4, Ops' Q1!Z4, Ops' Q1!AA4, Ops' Q1!B10 and 2026!A1. Change their formulas until none of these cells uses its own result, directly or through the others.",
    );
    expect(errorValues(findings)).toEqual([]);
  });
});
