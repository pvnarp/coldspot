import { describe, expect, it } from 'vitest';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { column, f, model, num, patching, sheet } from '../../testing/analysisFixtures';
import { loadWorkbook } from '../loadWorkbook';
import type { EngineBuilder, LoadedWorkbook } from '../loadWorkbook';
import { analyzeMarks, markKey } from './marks';

// A spill with the keys 1, 2, 3 in A1:A3 and one formula in B1. The engine maps the array vertex
// over B1:B3 before it evaluates, so `isArrayCell` reports B1 to B3 as members for every case
// below, whatever the result later shrinks to (observed with HyperFormula 3.5.0, pinned here).
function spill(formula: string): WorkbookModel {
  return model([sheet('S', [...column('A', [1, 2, 3]), f('B1', formula)])]);
}

interface Report {
  isArray: boolean[];
  extentEnd: (number | undefined)[];
}

function reportOf(m: WorkbookModel, rows: number): Report {
  const loaded = loadWorkbook(m);
  try {
    const sheetId = loaded.engine.sheetId('S') as number;
    const report: Report = { isArray: [], extentEnd: [] };
    for (let row = 0; row < rows; row += 1) {
      const at = { sheet: sheetId, row, col: 1 };
      report.isArray.push(loaded.engine.isArrayCell(at));
      report.extentEnd.push(loaded.engine.arrayExtent(at)?.range.end.row);
    }
    return report;
  } finally {
    loaded.engine.destroy();
  }
}

function arrayRows(m: WorkbookModel, build?: EngineBuilder): string[] {
  const loaded = loadWorkbook(m, build);
  try {
    return analyzeMarks(loaded, m).findings.flatMap((x) =>
      x.kind === 'cannotTest' && x.reason.type === 'arrayFormula' ? [`${x.cell.sheet}!${x.cell.address}`] : [],
    );
  } finally {
    loaded.engine.destroy();
  }
}

const MEMBERS = ['S!B1', 'S!B2', 'S!B3'];

describe('PR #29 review round 3, blocking 1 and 2: the adapter reports for a FILTER spill', () => {
  // The mapped members are B1 to B3 in all six cases. The extent's end row is the predicted height
  // (the whole column gives Infinity with no match) or the shrunken result (one or two matches),
  // so it is not the membership.
  const cases: [string, string, (number | undefined)[]][] = [
    ['whole column, no match', 'FILTER(A:A,A:A>99)', [Infinity, Infinity, Infinity, undefined, undefined]],
    ['whole column, one match', 'FILTER(A:A,A:A>2)', [0, 0, 0, undefined, undefined]],
    ['whole column, two matches', 'FILTER(A:A,A:A>1)', [1, 1, 1, undefined, undefined]],
    ['bounded, no match', 'FILTER(A1:A3,A1:A3>99)', [2, 2, 2, undefined, undefined]],
    ['bounded, one match', 'FILTER(A1:A3,A1:A3>2)', [2, 2, 2, undefined, undefined]],
    ['bounded, two matches', 'FILTER(A1:A3,A1:A3>1)', [2, 2, 2, undefined, undefined]],
  ];
  for (const [label, formula, extentEnd] of cases) {
    it(`${label}: isArrayCell holds for B1 to B3 only, and arrayExtent reports ${JSON.stringify(extentEnd)}`, () => {
      const report = reportOf(spill(formula), 5);
      expect(report.isArray).toEqual([true, true, true, false, false]);
      expect(report.extentEnd).toEqual(extentEnd);
    });
  }
});

describe('PR #29 review round 3, blocking 1: a whole-column FILTER with no match', () => {
  it('finishes, and marks exactly the engine members B1 to B3', () => {
    expect(arrayRows(spill('FILTER(A:A,A:A>99)'))).toEqual(MEMBERS);
  }, 20000);

  it('keeps every box inside the sheet limits', () => {
    const m = spill('FILTER(A:A,A:A>99)');
    const loaded = loadWorkbook(m);
    try {
      const { marks } = analyzeMarks(loaded, m);
      expect(marks.has(markKey('S', 'B3'))).toBe(true);
      expect(marks.has(markKey('S', 'B4'))).toBe(false);
      expect(marks.has(markKey('S', 'B1048576'))).toBe(false);
    } finally {
      loaded.engine.destroy();
    }
  }, 20000);
});

describe('PR #29 review round 3, blocking 2: the box agrees with public membership', () => {
  const formulas: [string, string][] = [
    ['whole column, one match', 'FILTER(A:A,A:A>2)'],
    ['whole column, two matches', 'FILTER(A:A,A:A>1)'],
    ['bounded, no match', 'FILTER(A1:A3,A1:A3>99)'],
    ['bounded, one match', 'FILTER(A1:A3,A1:A3>2)'],
    ['bounded, two matches', 'FILTER(A1:A3,A1:A3>1)'],
  ];
  for (const [label, formula] of formulas) {
    it(`${label}: a Finding at every member the engine reports, and at no other cell`, () => {
      const m = spill(formula);
      expect(arrayRows(m)).toEqual(MEMBERS);
    }, 20000);

    it(`${label}: the mark table agrees with isArrayCell on B1 to B6`, () => {
      const m = spill(formula);
      const loaded = loadWorkbook(m);
      try {
        const { marks } = analyzeMarks(loaded, m);
        const sheetId = loaded.engine.sheetId('S') as number;
        for (let row = 1; row <= 6; row += 1) {
          const member = loaded.engine.isArrayCell({ sheet: sheetId, row: row - 1, col: 1 });
          expect(marks.has(markKey('S', `B${row}`))).toBe(member);
        }
      } finally {
        loaded.engine.destroy();
      }
    }, 20000);
  }

  it('a spill that is wider than one column is boxed by its members, not by a shrunken extent', () => {
    const m = model([
      sheet('S', [
        ...column('A', [1, 2, 3]),
        ...column('B', [4, 5, 6]),
        f('D1', 'FILTER(A1:B3,A1:A3>2)'),
      ]),
    ]);
    const rows = arrayRows(m);
    expect(rows).toEqual(['S!D1', 'S!E1', 'S!D2', 'S!E2', 'S!D3', 'S!E3']);
  }, 20000);

  it('adjacent spills keep their own members when one of them shrinks', () => {
    const m = model([
      sheet('S', [...column('A', [1, 2, 3]), f('B1', 'FILTER(A:A,A:A>2)'), f('C1', 'SEQUENCE(1,2)')]),
    ]);
    const loaded = loadWorkbook(m);
    try {
      const { marks } = analyzeMarks(loaded, m);
      const sheetId = loaded.engine.sheetId('S') as number;
      for (const address of ['B1', 'B2', 'B3', 'C1', 'D1', 'C2', 'D2', 'E1']) {
        const col = address.charCodeAt(0) - 65;
        const row = Number(address.slice(1)) - 1;
        expect(marks.has(markKey('S', address))).toBe(loaded.engine.isArrayCell({ sheet: sheetId, row, col }));
      }
    } finally {
      loaded.engine.destroy();
    }
  }, 20000);
});

describe('PR #29 review round 3, should fix: copied two-cell legacy arrays', () => {
  it('compares each precedent with the boxes through an index, not with every box', () => {
    const rows = 1500;
    const cells: CellModel[] = [];
    for (let i = 1; i <= rows; i += 1) {
      cells.push(num(`C${i}`, i));
      cells.push({ address: `A${i}`, kind: 'formula', formula: `C${i}*2`, arrayRange: `A${i}:B${i}` });
    }
    const m = model([sheet('S', cells)]);
    const loaded = loadWorkbook(m);
    // Every read of a box property is one comparison step of the old scan.
    const reads = { count: 0 };
    const counted = (box: { column1: number; row1: number; column2: number; row2: number }) => ({
      get column1(): number {
        reads.count += 1;
        return box.column1;
      },
      get row1(): number {
        reads.count += 1;
        return box.row1;
      },
      get column2(): number {
        reads.count += 1;
        return box.column2;
      },
      get row2(): number {
        reads.count += 1;
        return box.row2;
      },
    });
    const kinds = loaded.cellKinds.get('S');
    if (kinds === undefined) throw new Error('no kinds');
    const wrapped: LoadedWorkbook = {
      ...loaded,
      cellKinds: new Map([['S', { cells: kinds.cells, arrays: kinds.arrays.map(counted) }]]),
    };
    try {
      const { marks, findings } = analyzeMarks(wrapped, m);
      expect(marks.has(markKey('S', 'B1'))).toBe(true);
      expect(findings.filter((x) => x.kind === 'cannotTest').length).toBeGreaterThanOrEqual(2 * rows);
      // The scan made rows * rows steps of at least 2 reads each (4.5 million here). A box index
      // reads each box a few times and each query touches few boxes.
      expect(reads.count).toBeLessThanOrEqual(200 * rows);
    } finally {
      loaded.engine.destroy();
    }
  }, 120000);
});

describe('PR #29 review round 3, should fix: an ordinary sheetId throw in the mark pass', () => {
  it('loses only the sheet whose lookup threw, not the Findings of the other sheet', () => {
    const m = model([sheet('One', [f('A1', 'NOW()')]), sheet('Two', [f('A1', 'NOW()'), f('B1', 'A1+1')])]);
    const state = { armed: false, thrown: false };
    const build = patching((engine) => ({
      sheetId: (name) => {
        if (state.armed && !state.thrown && name === 'One') {
          state.thrown = true;
          throw new Error('boom');
        }
        return engine.sheetId(name);
      },
    }));
    const loaded = loadWorkbook(m, build);
    try {
      state.armed = true;
      const { findings, marks } = analyzeMarks(loaded, m);
      expect(state.thrown).toBe(true);
      expect(marks.has(markKey('Two', 'A1'))).toBe(true);
      expect(marks.has(markKey('Two', 'B1'))).toBe(true);
      expect(findings.some((x) => x.kind === 'cannotTest' && x.cell.sheet === 'Two')).toBe(true);
    } finally {
      loaded.engine.destroy();
    }
  });
});
