import { describe, expect, it } from 'vitest';
import { parseCellAddress } from '../model/address';
import { nameConflictFinding } from '../model/findings';
import type {
  CellModel,
  DefinedNameModel,
  ErrorLiteral,
  SheetModel,
  WorkbookModel,
} from '../model/workbook';
import { buildSheetCellKinds, cellKindAt } from './cellKinds';
import { buildEngine, EngineNameRefusedError } from './hyperformulaAdapter';
import { loadWorkbook } from './loadWorkbook';
import type { EngineBuilder, LoadedWorkbook } from './loadWorkbook';

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function text(address: string, value: string): CellModel {
  return { address, kind: 'constant', value: { type: 'text', value } };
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
function value(loaded: LoadedWorkbook, sheetName: string, row: number, col: number): unknown {
  const id = loaded.engine.sheetId(sheetName);
  if (id === undefined) throw new Error('no sheet');
  return loaded.engine.cellValue({ sheet: id, row, col });
}

describe('loadWorkbook: bare TRUE and FALSE', () => {
  it('evaluates bare TRUE and FALSE as booleans in operands and function arguments', () => {
    const loaded = loadWorkbook(
      model([
        sheet('S', [
          num('A1', 1),
          num('A2', 2),
          num('A3', 3),
          num('B1', 10),
          num('B2', 20),
          num('B3', 30),
          f('D1', 'TRUE'),
          f('D2', 'false'),
          f('D3', 'IF(TRUE,1,2)'),
          f('D4', 'AND(TRUE,false)'),
          f('D5', 'MATCH(2,A1:A3,FALSE)'),
          f('D6', 'VLOOKUP(2,A1:B3,2,false)'),
        ]),
      ]),
    );
    expect([0, 1, 2, 3, 4, 5].map((r) => value(loaded, 'S', r, 3))).toEqual([
      true,
      false,
      1,
      false,
      2,
      20,
    ]);
  });
});

describe('loadWorkbook: workbook names TRUE and FALSE (6.3)', () => {
  it('skips the definitions, reports each, and keeps the built-in values in dependents', () => {
    const cells = [f('A1', 'TRUE'), f('A2', 'IF(TRUE,1,2)'), f('A3', 'A1'), f('A4', 'NOT(FALSE)')];
    const loaded = loadWorkbook(
      model(
        [sheet('S', cells)],
        [
          { name: 'TRUE', scope: null, reference: '0' },
          { name: 'false', scope: 'S', reference: '1' },
        ],
      ),
    );
    expect([0, 1, 2, 3].map((r) => value(loaded, 'S', r, 0))).toEqual([true, 1, true, true]);
    expect(loaded.findings).toEqual([nameConflictFinding('TRUE', null), nameConflictFinding('FALSE', 'S')]);
    expect(loaded.names).toEqual([]);
  });
});

describe('loadWorkbook: constants', () => {
  it('reads text back unchanged, including text that looks like other things', () => {
    const texts = ['123', '007', 'TRUE', '=1+1', '1/2/2020', '#N/A', '', "'lead"];
    const loaded = loadWorkbook(model([sheet('S', texts.map((t, i) => text('A' + String(i + 1), t)))]));
    expect(texts.map((_, i) => value(loaded, 'S', i, 0))).toEqual(texts);
  });

  it('keeps numbers, booleans and typed errors', () => {
    const loaded = loadWorkbook(
      model([
        sheet('S', [
          num('A1', 0.1 + 0.2),
          { address: 'A2', kind: 'constant', value: { type: 'boolean', value: true } },
          err('A3', '#N/A'),
        ]),
      ]),
    );
    expect(value(loaded, 'S', 0, 0)).toBeCloseTo(0.3, 10);
    expect(value(loaded, 'S', 1, 0)).toBe(true);
    expect(value(loaded, 'S', 2, 0)).toEqual({ errorType: 'NA' });
  });

  it('observed: typed #NULL! and #GETTING_DATA constants load as their own text', () => {
    const loaded = loadWorkbook(model([sheet('S', [err('A1', '#NULL!'), err('A2', '#GETTING_DATA')])]));
    expect(value(loaded, 'S', 0, 0)).toBe('#NULL!');
    expect(value(loaded, 'S', 1, 0)).toBe('#GETTING_DATA');
  });
});

describe('loadWorkbook: sheets', () => {
  it('keeps the right ids for sheet-scoped names when sheet names are integer-like', () => {
    const order = ['b', '2020', 'a', '1'];
    const loaded = loadWorkbook(
      model(
        order.map((n, i) => sheet(n, [num('A1', (i + 1) * 100), f('B1', 'Local')])),
        order.map((n) => ({ name: 'Local', scope: n, reference: `'${n}'!$A$1` })),
      ),
    );
    order.forEach((n, i) => {
      expect(value(loaded, n, 0, 1)).toBe((i + 1) * 100);
    });
    expect(loaded.names.every((n) => n.usable)).toBe(true);
  });

  it('finds sheets by lower-cased name', () => {
    const loaded = loadWorkbook(model([sheet('Sheet1', []), sheet('Éa', []), sheet('straße', [])]));
    expect(loaded.sheetKeys.get('sheet1')).toBe('Sheet1');
    expect(loaded.sheetKeys.get('éa')).toBe('Éa');
    expect(loaded.sheetKeys.get('STRASSE'.toLowerCase())).toBeUndefined();
    expect(loaded.engine.sheetId('sheet1')).toBeDefined();
  });

  it('records cell kinds, with every cell of an array range as a formula', () => {
    const array: CellModel = { address: 'F1', kind: 'formula', formula: 'A1:A2', arrayRange: 'F1:F2' };
    const loaded = loadWorkbook(model([sheet('S', [num('A1', 1), array])]));
    const kinds = loaded.cellKinds.get('S');
    if (kinds === undefined) throw new Error('no kinds for S');
    expect(kinds.cells).toEqual(
      new Map([
        ['A1', 'constant'],
        ['F1', 'formula'],
      ]),
    );
    expect(['A1', 'F1', 'F2', 'F3', 'G1'].map((a) => cellKindAt(kinds, a))).toEqual([
      'constant',
      'formula',
      'formula',
      undefined,
      undefined,
    ]);
  });
});

describe('PR #28 review round 1, blocking 2', () => {
  function serialized(loaded: LoadedWorkbook, address: string): unknown {
    const id = loaded.engine.sheetId('S');
    const at = parseCellAddress(address);
    if (id === undefined || !at.ok) throw new Error('bad test address');
    return loaded.engine.cellSerialized({ sheet: id, row: at.row - 1, col: at.column - 1 });
  }

  it('keeps the exact load content of every constant, and a typed #NULL! differs from the text #NULL!', () => {
    const cells: CellModel[] = [
      err('A1', '#NULL!'),
      text('A2', '#NULL!'),
      err('A3', '#GETTING_DATA'),
      text('A4', '#GETTING_DATA'),
      err('A5', '#N/A'),
      text('A6', '#N/A'),
      num('A7', 0.1 + 0.2),
      { address: 'A8', kind: 'constant', value: { type: 'boolean', value: false } },
      text('A9', ''),
      f('B1', 'A1'),
    ];
    const loaded = loadWorkbook(model([sheet('S', cells)]));
    const expected = [
      '#NULL!',
      "'#NULL!",
      '#GETTING_DATA',
      "'#GETTING_DATA",
      '#N/A',
      "'#N/A",
      0.1 + 0.2,
      false,
      "'",
    ];
    const content = loaded.loadContent.get('S');
    if (content === undefined) throw new Error('no load content for S');
    const addresses = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9'];
    expect(addresses.map((a) => content.get(a))).toEqual(expected);
    expect(addresses.map((a) => serialized(loaded, a))).toEqual(expected);
    expect(content.has('B1')).toBe(false);
  });
});

describe('PR #28 review round 1, blocking 4', () => {
  it('keeps one range entry, not one entry per cell, for a two-column array range over 1048576 rows', () => {
    const array: CellModel = { address: 'A1', kind: 'formula', formula: 'C1:D2', arrayRange: 'A1:B1048576' };
    const loaded = loadWorkbook(model([sheet('S', [array, num('E1', 1)])]));
    const kinds = loaded.cellKinds.get('S');
    if (kinds === undefined) throw new Error('no kinds for S');
    expect(kinds.cells.size).toBe(2);
    expect(kinds.arrays).toHaveLength(1);
    for (const address of ['A1', 'B1', 'A2', 'B524288', 'A1048576', 'B1048576']) {
      expect(cellKindAt(kinds, address)).toBe('formula');
    }
    for (const address of ['C1', 'C1048576', 'XFD1']) {
      expect(cellKindAt(kinds, address)).toBeUndefined();
    }
    expect(cellKindAt(kinds, 'E1')).toBe('constant');
  });
});

describe('PR #28 review round 1, blocking 6', () => {
  it('passes TRUE and FALSE at build time as boolean values, not formulas', () => {
    const loaded = loadWorkbook(model([sheet('S', [f('A1', 'TRUE'), f('A2', 'NOT(FALSE)')])]));
    expect(loaded.engine.namedExpressionFormula('TRUE')).toBeUndefined();
    expect(loaded.engine.namedExpressionFormula('FALSE')).toBeUndefined();
    expect([0, 1].map((r) => value(loaded, 'S', r, 0))).toEqual([true, true]);
  });

  it('binds sheet-local names by the position of the sheet in the object that is built', () => {
    const order = ['b', '2020', 'a', '1'];
    const loaded = loadWorkbook(
      model(
        order.map((n, i) => sheet(n, [num('A1', (i + 1) * 100), f('B1', 'Local')])),
        order.map((n) => ({ name: 'Local', scope: n, reference: `'${n}'!$A$1` })),
      ),
    );
    order.forEach((n, i) => {
      expect(value(loaded, n, 0, 1)).toBe((i + 1) * 100);
    });
  });
});

describe('PR #28 review round 1, should fix 8', () => {
  it('agrees with the engine on non-ASCII sheet names', () => {
    const loaded = loadWorkbook(model([sheet('Sheet1', []), sheet('Éa', []), sheet('straße', [])]));
    const id = loaded.engine.sheetId('Éa');
    expect(id).toBeDefined();
    expect(loaded.engine.sheetId('ÉA')).toBe(id);
    expect(loaded.sheetKeys.get('ÉA'.toLowerCase())).toBe('Éa');
    expect(loaded.engine.sheetId('STRASSE')).toBeUndefined();
    expect(loaded.sheetKeys.get('STRASSE'.toLowerCase())).toBeUndefined();
    expect(loaded.engine.sheetId('straße')).toBeDefined();
  });

  it('stores a definition that refers to a missing sheet exactly as written (9.10)', () => {
    const loaded = loadWorkbook(
      model(
        [sheet('Sheet1', [num('A1', 5), f('B1', 'Rate*2')])],
        [{ name: 'Rate', scope: null, reference: 'Nope!$A$1' }],
      ),
    );
    expect(loaded.engine.namedExpressionFormula('Rate')).toBe('=Nope!$A$1');
    expect(loaded.names[0]).toEqual({ name: 'Rate', scope: null, text: 'Nope!$A$1', usable: true });
  });

  it('skips a sheet-local TRUE, reports it, and keeps the built-in value', () => {
    const loaded = loadWorkbook(
      model([sheet('S', [f('A1', 'TRUE'), f('A2', 'A1')])], [{ name: 'TRUE', scope: 'S', reference: '0' }]),
    );
    expect([0, 1].map((r) => value(loaded, 'S', r, 0))).toEqual([true, true]);
    expect(loaded.findings).toEqual([nameConflictFinding('TRUE', 'S')]);
    expect(loaded.names).toEqual([]);
  });
});

describe('PR #28 review round 1, should fix 9', () => {
  it('loads a sheet named __proto__ with its cells and its local names', () => {
    const loaded = loadWorkbook(
      model(
        [sheet('__proto__', [num('A1', 5), f('B1', 'Local*2')]), sheet('Other', [num('A1', 1)])],
        [{ name: 'Local', scope: '__proto__', reference: "'__proto__'!$A$1" }],
      ),
    );
    expect(loaded.engine.sheetId('__proto__')).toBeDefined();
    expect(value(loaded, '__proto__', 0, 0)).toBe(5);
    expect(value(loaded, '__proto__', 0, 1)).toBe(10);
    expect(loaded.names.map((n) => n.usable)).toEqual([true]);
    expect(loaded.cellKinds.has('__proto__')).toBe(true);
  });
});

describe('PR #28 review round 1, should fix 10', () => {
  it('disposes of the candidate and propagates when reading a stored name definition throws', () => {
    let destroyed = 0;
    const failingRead: EngineBuilder = (sheets, config, names) => {
      const real = buildEngine(sheets, config, names);
      return {
        ...real,
        namedExpressionFormula: () => {
          throw new Error('read fault');
        },
        destroy: () => {
          destroyed += 1;
          real.destroy();
        },
      };
    };
    expect(() =>
      loadWorkbook(
        model([sheet('S', [num('A1', 1)])], [{ name: 'Rate', scope: null, reference: 'S!$A$1' }]),
        failingRead,
      ),
    ).toThrow('read fault');
    expect(destroyed).toBe(1);
  });

  it('still treats a refused add as an unusable name, without disposing of the candidate', () => {
    let destroyed = 0;
    const counting: EngineBuilder = (sheets, config, names) => {
      const real = buildEngine(sheets, config, names);
      return {
        ...real,
        destroy: () => {
          destroyed += 1;
          real.destroy();
        },
      };
    };
    const loaded = loadWorkbook(
      model([sheet('S', [])], [{ name: '1abc', scope: null, reference: 'S!$A$1' }]),
      counting,
    );
    expect(loaded.names.map((n) => n.usable)).toEqual([false]);
    expect(destroyed).toBe(0);
  });
});

describe('PR #28 review round 2, should fix 5: only a known refusal makes a name unusable', () => {
  const withRate = (): WorkbookModel =>
    model([sheet('S', [num('A1', 1)])], [{ name: 'Rate', scope: null, reference: 'S!$A$1' }]);

  it('destroys the candidate and propagates when an unexpected error follows the insertion', () => {
    let destroyed = 0;
    let inserted = 0;
    const throwingAfterInsert: EngineBuilder = (sheets, config, names) => {
      const real = buildEngine(sheets, config, names);
      return {
        ...real,
        addNamedExpression: (name, expression, scope) => {
          real.addNamedExpression(name, expression, scope);
          inserted += 1;
          throw new Error('recompute fault');
        },
        destroy: () => {
          destroyed += 1;
          real.destroy();
        },
      };
    };
    expect(() => loadWorkbook(withRate(), throwingAfterInsert)).toThrow('recompute fault');
    expect(inserted).toBe(1);
    expect(destroyed).toBe(1);
  });

  it('destroys the candidate and propagates when the engine throws an error that is not a known refusal', () => {
    let destroyed = 0;
    const failing: EngineBuilder = (sheets, config, names) => {
      const real = buildEngine(sheets, config, names);
      return {
        ...real,
        addNamedExpression: () => {
          throw new TypeError('unexpected');
        },
        destroy: () => {
          destroyed += 1;
          real.destroy();
        },
      };
    };
    expect(() => loadWorkbook(withRate(), failing)).toThrow('unexpected');
    expect(destroyed).toBe(1);
  });

  it('treats a refusal of the engine as an unusable name and keeps the candidate', () => {
    let destroyed = 0;
    const refusing: EngineBuilder = (sheets, config, names) => {
      const real = buildEngine(sheets, config, names);
      return {
        ...real,
        addNamedExpression: () => {
          throw new EngineNameRefusedError();
        },
        destroy: () => {
          destroyed += 1;
          real.destroy();
        },
      };
    };
    const loaded = loadWorkbook(withRate(), refusing);
    expect(loaded.names.map((n) => n.usable)).toEqual([false]);
    expect(destroyed).toBe(0);
  });

  it('marks a taken name, an invalid name and a relative address unusable with the real engine', () => {
    const loaded = loadWorkbook(
      model(
        [sheet('S', [num('A1', 1)])],
        [
          { name: 'Rate', scope: null, reference: 'S!$A$1' },
          { name: 'RATE', scope: null, reference: 'S!$A$1' },
          { name: '1abc', scope: null, reference: 'S!$A$1' },
          { name: 'Relative', scope: null, reference: 'S!A1' },
        ],
      ),
    );
    expect(loaded.names.map((n) => n.usable)).toEqual([true, false, false, false]);
  });
});

describe('loadWorkbook: defined names', () => {
  const base = [num('A1', 5), f('B1', 'Rate*2')];

  it('adds names after the build and re-evaluates the cells that use them', () => {
    const loaded = loadWorkbook(model([sheet('Sheet1', base)], [{ name: 'Rate', scope: null, reference: 'Sheet1!$A$1' }]));
    expect(value(loaded, 'Sheet1', 0, 1)).toBe(10);
    expect(loaded.names).toEqual([{ name: 'Rate', scope: null, text: 'Sheet1!$A$1', usable: true }]);
  });

  it('does not load a definition that does not parse or a name the engine refuses', () => {
    const loaded = loadWorkbook(
      model(
        [sheet('Sheet1', base)],
        [
          { name: 'Broken', scope: null, reference: '1+' },
          { name: '1abc', scope: null, reference: 'Sheet1!$A$1' },
        ],
      ),
    );
    expect(loaded.names.map((n) => n.usable)).toEqual([false, false]);
  });

  it('loads a definition that refers to a missing sheet, and its value is #REF!', () => {
    const loaded = loadWorkbook(
      model([sheet('Sheet1', base)], [{ name: 'Rate', scope: null, reference: 'Nope!$A$1' }]),
    );
    expect(loaded.names[0]?.usable).toBe(true);
    expect(value(loaded, 'Sheet1', 0, 1)).toEqual({ errorType: 'REF' });
  });

  it('refuses a name that differs only in letter case from an earlier one', () => {
    const loaded = loadWorkbook(
      model(
        [sheet('Sheet1', base)],
        [
          { name: 'Rate', scope: null, reference: 'Sheet1!$A$1' },
          { name: 'rate', scope: null, reference: 'Sheet1!$A$1' },
        ],
      ),
    );
    expect(loaded.names.map((n) => n.usable)).toEqual([true, false]);
  });

  it('does not load a name scoped to a sheet that is not in the workbook', () => {
    const loaded = loadWorkbook(
      model([sheet('Sheet1', base)], [{ name: 'Rate', scope: 'Gone', reference: 'Sheet1!$A$1' }]),
    );
    expect(loaded.names[0]?.usable).toBe(false);
  });
});

describe('PR #28 review round 1, blocking 5: a name definition gets the same _xlfn. rule as a cell formula', () => {
  it('uses a name defined as _xlfn.XLOOKUP(...) and gives the same value as the call in a cell', () => {
    const loaded = loadWorkbook(
      model(
        [
          sheet('S', [
            num('A1', 1),
            num('A2', 2),
            num('B1', 10),
            num('B2', 20),
            f('C1', 'Pick'),
            f('C2', '_xlfn.XLOOKUP(2,A1:A2,B1:B2)'),
          ]),
        ],
        [{ name: 'Pick', scope: null, reference: '_xlfn.XLOOKUP(2,S!$A$1:$A$2,S!$B$1:$B$2)' }],
      ),
    );
    expect(loaded.names[0]?.usable).toBe(true);
    expect(loaded.engine.namedExpressionFormula('Pick')).toBe('=XLOOKUP(2,S!$A$1:$A$2,S!$B$1:$B$2)');
    expect(value(loaded, 'S', 1, 2)).toBe(20);
    expect(value(loaded, 'S', 0, 2)).toBe(20);
    loaded.engine.destroy();
  });
});

describe('loadWorkbook: formulas', () => {
  it('strips _xlfn. from function names before loading', () => {
    const loaded = loadWorkbook(
      model([sheet('S', [num('A1', 1), num('A2', 2), f('B1', '_xlfn.XLOOKUP(2,A1:A2,A1:A2)')])]),
    );
    expect(value(loaded, 'S', 0, 1)).toBe(2);
  });

  it('uses the 1904 date system when the model says so', () => {
    const m = { ...model([sheet('S', [f('A1', 'DATE(2020,1,1)')])]), date1904: true };
    expect(value(loadWorkbook(m), 'S', 0, 0)).toBe(42369);
  });
});

describe('PR #28 review round 2, blocking 2', () => {
  // C1 = 2 is the local cutoff cell, A2:A4 = 1, 3, 5, and the array formula is anchored at B2.
  // The right result for a cutoff of 2 is 3 then 5, and for a cutoff of 4 it is 5 alone.
  function cutoffSheet(formula: string, arrayRange: string | undefined): SheetModel {
    const anchor: CellModel =
      arrayRange === undefined
        ? f('B2', formula)
        : { address: 'B2', kind: 'formula', formula, arrayRange };
    return sheet('S', [num('C1', 2), num('A2', 1), num('A3', 3), num('A4', 5), anchor]);
  }
  const cutoffNames: DefinedNameModel[] = [
    { name: 'Cutoff', scope: null, reference: '100' },
    { name: 'Cutoff', scope: 'S', reference: 'S!$C$1' },
  ];
  function columnB(loaded: LoadedWorkbook): unknown[] {
    return [1, 2, 3].map((row) => value(loaded, 'S', row, 1));
  }
  function setC1(loaded: LoadedWorkbook, content: number): void {
    loaded.engine.setCells([{ address: { sheet: 0, row: 0, col: 2 }, content }]);
  }

  it('a multi-row array FILTER over a sheet-local name gives 3 and 5 on load, and 5 alone after C1 becomes 4', () => {
    const loaded = loadWorkbook(model([cutoffSheet('FILTER(A2:A4,A2:A4>Cutoff)', 'B2:B3')], cutoffNames));
    expect(columnB(loaded)).toEqual([3, 5, null]);
    setC1(loaded, 4);
    expect(columnB(loaded)).toEqual([5, null, null]);
    loaded.engine.destroy();
  });

  it('a scalar SUM(FILTER(...)) still gives 8 and then 5, as an array formula and as an ordinary one', () => {
    for (const arrayRange of ['B2', undefined]) {
      const loaded = loadWorkbook(model([cutoffSheet('SUM(FILTER(A2:A4,A2:A4>Cutoff))', arrayRange)], cutoffNames));
      expect(value(loaded, 'S', 1, 1)).toBe(8);
      setC1(loaded, 4);
      expect(value(loaded, 'S', 1, 1)).toBe(5);
      loaded.engine.destroy();
    }
  });

  // The build wrapper records every address that load writes through setCells.
  function recordingBuilder(written: { sheet: number; row: number; col: number }[]): EngineBuilder {
    return (sheets, config, namedExpressions) => {
      const engine = buildEngine(sheets, config, namedExpressions);
      return {
        ...engine,
        setCells: (writes) => {
          for (const write of writes) written.push(write.address);
          engine.setCells(writes);
        },
      };
    };
  }
  const unrelatedName: DefinedNameModel = { name: 'Unrelated', scope: null, reference: '7' };

  it('an array formula that uses no name is re-set when the workbook has an unrelated name, keeps its value, and still follows its inputs', () => {
    // Old form: the workbook had no name, so the re-set did not run and the test proved nothing
    // about it. New form: an unrelated ordinary name makes the re-set run, and the anchor is in
    // the batch with its value unchanged. (PR #28 review round 3, should fix.)
    const written: { sheet: number; row: number; col: number }[] = [];
    const loaded = loadWorkbook(
      model([cutoffSheet('FILTER(A2:A4,A2:A4>2)', 'B2:B4')], [unrelatedName]),
      recordingBuilder(written),
    );
    expect(written).toEqual([{ sheet: 0, row: 1, col: 1 }]);
    expect(columnB(loaded)).toEqual([3, 5, null]);
    loaded.engine.setCells([{ address: { sheet: 0, row: 1, col: 0 }, content: 4 }]);
    expect(columnB(loaded)).toEqual([4, 3, 5]);
    loaded.engine.destroy();
  });

  it('PR #28 review round 3, blocking 1: a multi-row FILTER stored without array-range metadata is re-set, gives 3 and 5 on load, and 5 alone after C1 becomes 4', () => {
    const written: { sheet: number; row: number; col: number }[] = [];
    const loaded = loadWorkbook(
      model([cutoffSheet('FILTER(A2:A4,A2:A4>Cutoff)', undefined)], cutoffNames),
      recordingBuilder(written),
    );
    expect(written).toEqual([{ sheet: 0, row: 1, col: 1 }]);
    expect(columnB(loaded)).toEqual([3, 5, null]);
    setC1(loaded, 4);
    expect(columnB(loaded)).toEqual([5, null, null]);
    loaded.engine.destroy();
  });

  it('PR #28 review round 3, blocking 1: a scalar formula is not re-set, so the re-set stays bounded to array formulas', () => {
    const written: { sheet: number; row: number; col: number }[] = [];
    const loaded = loadWorkbook(
      model([cutoffSheet('SUM(FILTER(A2:A4,A2:A4>Cutoff))', undefined)], cutoffNames),
      recordingBuilder(written),
    );
    expect(written).toEqual([]);
    loaded.engine.destroy();
  });

  it('the re-set leaves the anchor content, loadContent and cellKinds as loaded', () => {
    const s = cutoffSheet('FILTER(A2:A4,A2:A4>Cutoff)', 'B2:B3');
    const loaded = loadWorkbook(model([s], cutoffNames));
    expect(loaded.engine.cellSerialized({ sheet: 0, row: 1, col: 1 })).toBe('=FILTER(A2:A4,A2:A4>Cutoff)');
    expect(loaded.loadContent.get('S')).toEqual(
      new Map([
        ['C1', 2],
        ['A2', 1],
        ['A3', 3],
        ['A4', 5],
      ]),
    );
    expect(loaded.cellKinds.get('S')).toEqual(buildSheetCellKinds(s));
    loaded.engine.destroy();
  });
});

describe('PR #28 review round 4', () => {
  const cutoff: DefinedNameModel[] = [
    { name: 'Cutoff', scope: null, reference: '100' },
    { name: 'Cutoff', scope: 'S', reference: 'S!$C$1' },
  ];
  function fixture(formula: string, arrayRange: string | undefined): SheetModel {
    const anchor: CellModel =
      arrayRange === undefined ? f('B2', formula) : { address: 'B2', kind: 'formula', formula, arrayRange };
    return sheet('S', [num('C1', 2), num('A2', 1), num('A3', 3), num('A4', 5), anchor]);
  }
  function recorder(written: { sheet: number; row: number; col: number }[]): EngineBuilder {
    return (sheets, config, namedExpressions) => {
      const engine = buildEngine(sheets, config, namedExpressions);
      return {
        ...engine,
        setCells: (writes) => {
          for (const write of writes) written.push(write.address);
          engine.setCells(writes);
        },
      };
    };
  }

  it('PR #28 review round 4, blocking 1: an unannotated spill is a formula on every cell the engine reports, and nowhere else', () => {
    // Old form: `cellKindAt` on `loaded.cellKinds` gave formula for B2 and B3, undefined for B4,
    // and the loader added one box (`arrays.length` 1), sized by evaluating the formula alone.
    // New form: `loaded.cellKind` gives formula for B2, B3 and B4, and the model keeps no box
    // (`arrays.length` 0). Why: the owner decision of 2026-11-24 ("Spill cells come from the
    // engine"). The engine reports the whole three-row footprint of the FILTER (observed in
    // hyperformulaFacts.test.ts, round 6), so the empty B4 inside it reads as a formula.
    for (const names of [cutoff, []]) {
      const loaded = loadWorkbook(model([fixture('FILTER(A2:A4,A2:A4>2)', undefined)], names));
      expect(loaded.cellKind('S', 'B2')).toBe('formula');
      expect(loaded.cellKind('S', 'B3')).toBe('formula');
      expect(loaded.cellKind('S', 'B4')).toBe('formula');
      expect(loaded.cellKind('S', 'B5')).toBeUndefined();
      expect(loaded.cellKind('S', 'C2')).toBeUndefined();
      expect(loaded.cellKind('S', 'A2')).toBe('constant');
      expect(loaded.cellKinds.get('S')?.arrays).toEqual([]);
      loaded.engine.destroy();
    }
  });

  it('PR #28 review round 4, blocking 1: a scalar formula adds no array box', () => {
    const loaded = loadWorkbook(model([fixture('SUM(FILTER(A2:A4,A2:A4>2))', undefined)], cutoff));
    expect(loaded.cellKinds.get('S')?.arrays).toEqual([]);
    loaded.engine.destroy();
  });

  it('PR #28 review round 4, blocking 2: a scalar SUM(FILTER(...)) writes nothing, annotated or not', () => {
    for (const arrayRange of ['B2', undefined]) {
      const written: { sheet: number; row: number; col: number }[] = [];
      const loaded = loadWorkbook(
        model([fixture('SUM(FILTER(A2:A4,A2:A4>Cutoff))', arrayRange)], cutoff),
        recorder(written),
      );
      expect(written).toEqual([]);
      loaded.engine.destroy();
    }
  });

  it('PR #28 review round 4, blocking 2: a real annotated multi-row array is still re-set', () => {
    const written: { sheet: number; row: number; col: number }[] = [];
    const loaded = loadWorkbook(
      model([fixture('FILTER(A2:A4,A2:A4>Cutoff)', 'B2:B3')], cutoff),
      recorder(written),
    );
    expect(written).toEqual([{ sheet: 0, row: 1, col: 1 }]);
    loaded.engine.destroy();
  });
});

describe('PR #28 review round 5', () => {
  // A2:A4 = 1, 3, 5 and an unannotated or annotated array formula in B2.
  function sheetOf(formula: string, extra: CellModel[] = [], arrayRange?: string): SheetModel {
    const anchor: CellModel =
      arrayRange === undefined ? f('B2', formula) : { address: 'B2', kind: 'formula', formula, arrayRange };
    return sheet('S', [num('A2', 1), num('A3', 3), num('A4', 5), anchor, ...extra]);
  }
  function kindOf(loaded: LoadedWorkbook, address: string): string | undefined {
    return loaded.cellKind('S', address);
  }
  function holdsArray(loaded: LoadedWorkbook, address: string): boolean {
    return loaded.holdsArrayFormula('S', address);
  }

  it('PR #28 review round 5, blocking 1: a blocked spill keeps an explicit constant in B3 a constant', () => {
    const loaded = loadWorkbook(model([sheetOf('FILTER(A2:A4,A2:A4>2)', [num('B3', 99)])]));
    expect(kindOf(loaded, 'B2')).toBe('formula');
    expect(kindOf(loaded, 'B3')).toBe('constant');
    expect(kindOf(loaded, 'B4')).toBeUndefined();
    expect(holdsArray(loaded, 'B3')).toBe(false);
    loaded.engine.destroy();
  });

  it('PR #28 review round 5, blocking 2: a ROW()-dependent spill in D3 covers D4 and D5', () => {
    const cells = [num('A1', 1), num('A2', 2), num('A3', 3), f('D3', 'FILTER($A$1:$A$3,$A$1:$A$3<=ROW())')];
    const loaded = loadWorkbook(model([sheet('S', cells)]));
    expect(['D3', 'D4', 'D5'].map((a) => kindOf(loaded, a))).toEqual(['formula', 'formula', 'formula']);
    expect(['D3', 'D4', 'D5'].map((a) => holdsArray(loaded, a))).toEqual([true, true, true]);
    expect(kindOf(loaded, 'D6')).toBeUndefined();
    expect(kindOf(loaded, 'D2')).toBeUndefined();
    loaded.engine.destroy();
  });

  it('PR #28 review round 5, blocking 3: a one-cell array annotation does not hide the rest of the spill', () => {
    const loaded = loadWorkbook(model([sheetOf('FILTER(A2:A4,A2:A4>2)', [], 'B2')]));
    expect(value(loaded, 'S', 2, 1)).toBe(5);
    expect(kindOf(loaded, 'B2')).toBe('formula');
    expect(kindOf(loaded, 'B3')).toBe('formula');
    expect(holdsArray(loaded, 'B2')).toBe(true);
    expect(holdsArray(loaded, 'B3')).toBe(true);
    loaded.engine.destroy();
  });

  it('PR #28 review round 5, blocking 4: an unannotated array keeps its array status with one match and with no match', () => {
    for (const cutoff of [4, 100]) {
      const loaded = loadWorkbook(model([sheetOf('FILTER(A2:A4,A2:A4>C1)', [num('C1', cutoff)])]));
      expect(kindOf(loaded, 'B2')).toBe('formula');
      expect(holdsArray(loaded, 'B2')).toBe(true);
      expect(holdsArray(loaded, 'C1')).toBe(false);
      loaded.engine.destroy();
    }
  });

  it('PR #28 review round 5, blocking 4: a scalar formula holds no array formula unless annotated, and a constant never does', () => {
    for (const arrayRange of [undefined, 'B2']) {
      const loaded = loadWorkbook(model([sheetOf('SUM(FILTER(A2:A4,A2:A4>2))', [], arrayRange)]));
      expect(holdsArray(loaded, 'B2')).toBe(arrayRange !== undefined);
      expect(holdsArray(loaded, 'A2')).toBe(false);
      expect(holdsArray(loaded, 'B3')).toBe(false);
      loaded.engine.destroy();
    }
  });

  it('PR #28 review round 5, blocking 2: after a scenario-style setCells grows, shrinks and empties the result, the queries follow the engine', () => {
    // The size of the result follows C1. The footprint the engine reports is three rows each time
    // (hyperformulaFacts.test.ts, round 6, (f)), so B2 to B4 stay formulas and B5 stays empty.
    const loaded = loadWorkbook(model([sheetOf('FILTER(A2:A4,A2:A4>C1)', [num('C1', 4)])]));
    const setC1 = (content: number): void =>
      loaded.engine.setCells([{ address: { sheet: 0, row: 0, col: 2 }, content }]);
    const kinds = (): (string | undefined)[] => [2, 3, 4, 5].map((r) => kindOf(loaded, `B${r}`));
    expect(kinds()).toEqual(['formula', 'formula', 'formula', undefined]);
    setC1(0);
    expect([1, 2, 3].map((r) => value(loaded, 'S', r, 1))).toEqual([1, 3, 5]);
    expect(kinds()).toEqual(['formula', 'formula', 'formula', undefined]);
    expect([2, 3, 4].map((r) => holdsArray(loaded, `B${r}`))).toEqual([true, true, true]);
    setC1(100);
    expect(kinds()).toEqual(['formula', 'formula', 'formula', undefined]);
    expect(holdsArray(loaded, 'B2')).toBe(true);
    loaded.engine.destroy();
  });

  it('PR #28 review round 6, should fix 2: the queries read the live engine, so membership of an unlisted address changes both answers between two reads', () => {
    // D9 is in no model cell and no annotated range. The injected engine changes whether it reports
    // D9 as part of an array. A load-time snapshot would give the first answer both times.
    let member = false;
    const toggling: EngineBuilder = (sheets, config, names) => {
      const real = buildEngine(sheets, config, names);
      return {
        ...real,
        isArrayCell: (address) =>
          address.sheet === 0 && address.row === 8 && address.col === 3 ? member : real.isArrayCell(address),
      };
    };
    const loaded = loadWorkbook(model([sheet('S', [num('A1', 1)])]), toggling);
    expect(kindOf(loaded, 'D9')).toBeUndefined();
    expect(holdsArray(loaded, 'D9')).toBe(false);
    member = true;
    expect(kindOf(loaded, 'D9')).toBe('formula');
    expect(holdsArray(loaded, 'D9')).toBe(true);
    member = false;
    expect(kindOf(loaded, 'D9')).toBeUndefined();
    expect(holdsArray(loaded, 'D9')).toBe(false);
    loaded.engine.destroy();
  });

  it('PR #28 review round 5, blocking 1: the kind of a blocking constant is its load-time kind after a scenario clears it', () => {
    // Observed: HyperFormula 3.5.0 does not re-spill after the blocking cell is cleared (the anchor
    // stays #SPILL!), so the query is not asserted against a spill that the engine does not make.
    const loaded = loadWorkbook(model([sheetOf('FILTER(A2:A4,A2:A4>2)', [num('B3', 99)])]));
    expect(value(loaded, 'S', 2, 1)).toBe(99);
    loaded.engine.setCells([{ address: { sheet: 0, row: 2, col: 1 }, content: null }]);
    expect(kindOf(loaded, 'B3')).toBe('constant');
    expect(holdsArray(loaded, 'B3')).toBe(false);
    loaded.engine.destroy();
  });
});

// Owner decision "Sheet-scoped names with OFFSET" (2026-11-25, design `load` steps 3 and 5).
describe('loadWorkbook: formulas that call OFFSET and use a sheet-scoped name', () => {
  function formula(address: string, text: string): CellModel {
    return { address, kind: 'formula', formula: text };
  }
  const cells: CellModel[] = [
    num('A1', 1),
    num('A2', 2),
    formula('B1', 'Rate+OFFSET(A1,1,0)'), // deferred
    formula('B2', 'Sheet1!rate*offset (A1,0,0)'), // deferred: qualified, lower case, space before (
    formula('B3', '"Rate"&OFFSET(A1,1,0)'), // built: the name is only text
    formula('B4', 'Rate+INDEX(A1:A2,2)'), // built: no OFFSET call
    formula('B5', 'Glob+OFFSET(A1,1,0)'), // built: Glob has no sheet-scoped definition
    formula('B6', 'Rate+"OFFSET(A1,1,0)"'), // built: OFFSET is only text
  ];
  const model: WorkbookModel = {
    fileName: 'deferred.xlsx',
    date1904: false,
    sheets: [{ name: 'Sheet1', visibility: 'visible', cells }],
    names: [
      { name: 'Rate', scope: 'Sheet1', reference: '5' },
      { name: 'Glob', scope: null, reference: '7' },
    ],
    externalLinks: [],
  };

  it('builds exactly those cells empty, then writes them after the names with their load content', () => {
    let built: (string | number | boolean | null)[] = [];
    const writes: unknown[] = [];
    const build: EngineBuilder = (sheets, config, names) => {
      built = (sheets['Sheet1'] ?? []).map((row) => row[1] ?? null);
      const engine = buildEngine(sheets, config, names);
      return {
        ...engine,
        setCells: (w) => {
          writes.push(w);
          engine.setCells(w);
        },
      };
    };
    const loaded = loadWorkbook(model, build);
    try {
      expect(built).toEqual([
        null,
        null,
        '="Rate"&OFFSET(A1,1,0)',
        '=Rate+INDEX(A1:A2,2)',
        '=Glob+OFFSET(A1,1,0)',
        '=Rate+"OFFSET(A1,1,0)"',
      ]);
      expect(writes[0]).toEqual([
        { address: { sheet: 0, row: 0, col: 1 }, content: '=Rate+OFFSET(A1,1,0)' },
        { address: { sheet: 0, row: 1, col: 1 }, content: '=Sheet1!rate*offset (A1,0,0)' },
      ]);
      expect(loaded.engine.cellValue({ sheet: 0, row: 0, col: 1 })).toBe(7);
      expect(loaded.engine.cellValue({ sheet: 0, row: 4, col: 1 })).toBe(9);
    } finally {
      loaded.engine.destroy();
    }
  });

  it('writes the deferred cells when the only scoped name is refused', () => {
    const refused: WorkbookModel = { ...model, names: [{ name: 'Rate', scope: 'Sheet1', reference: '1+' }] };
    const loaded = loadWorkbook(refused);
    try {
      // The engine stores OFFSET with literal arguments as the range it names (`=Rate+A2`).
      expect(loaded.engine.cellSerialized({ sheet: 0, row: 0, col: 1 })).toBe('=Rate+A2');
    } finally {
      loaded.engine.destroy();
    }
  });
});
