import { describe, expect, it } from 'vitest';
import { sheetJsShape } from '../testing/sheetjsShape';
import { toModel } from './toModel';

function one(cells: Record<string, Record<string, unknown>>): ReturnType<typeof toModel>['sheets'][number]['cells'] {
  const model = toModel(sheetJsShape([{ name: 'S', cells }]), 'f.xlsx');
  return model.sheets[0]?.cells ?? [];
}

describe('toModel', () => {
  it('reads constants of every type and ignores cached values of formulas', () => {
    expect(
      one({
        A1: { t: 'n', v: 4 },
        A2: { t: 's', v: 'hi' },
        A3: { t: 'b', v: true },
        A4: { t: 'e', v: 42, w: '#N/A' },
        A5: { t: 'n', v: 99, f: 'A1*2' },
      }),
    ).toEqual([
      { address: 'A1', kind: 'constant', value: { type: 'number', value: 4 } },
      { address: 'A2', kind: 'constant', value: { type: 'text', value: 'hi' } },
      { address: 'A3', kind: 'constant', value: { type: 'boolean', value: true } },
      { address: 'A4', kind: 'constant', value: { type: 'error', code: '#N/A' } },
      { address: 'A5', kind: 'formula', formula: 'A1*2' },
    ]);
  });

  it('reads an error constant from its code when the display text is missing', () => {
    expect(one({ A1: { t: 'e', v: 7 } })).toEqual([
      { address: 'A1', kind: 'constant', value: { type: 'error', code: '#DIV/0!' } },
    ]);
  });

  it('keeps expanded shared formulas, _xlfn. prefixes and trailing commas unchanged', () => {
    expect(
      one({
        B1: { t: 'n', f: 'A1*2+Rate' },
        B2: { t: 'n', f: 'A2*2+Rate' },
        C1: { t: 'n', f: '_xlfn.XLOOKUP(1,A1:A3,B1:B3)' },
        C2: { t: 'n', f: 'MATCH(2,A1:A3,)' },
      }).map((cell) => (cell.kind === 'formula' ? cell.formula : null)),
    ).toEqual(['A1*2+Rate', '_xlfn.XLOOKUP(1,A1:A3,B1:B3)', 'A2*2+Rate', 'MATCH(2,A1:A3,)']);
  });

  it('keeps a formula cell with no value and skips an empty styled cell', () => {
    expect(one({ A1: { t: 'z', f: 'B1+1' }, A2: { t: 'z' } })).toEqual([
      { address: 'A1', kind: 'formula', formula: 'B1+1' },
    ]);
  });

  it('keeps a formula holding a line break as it is', () => {
    expect(one({ A1: { t: 's', f: 'IF(B1,\n1,2)' } })).toEqual([
      { address: 'A1', kind: 'formula', formula: 'IF(B1,\n1,2)' },
    ]);
  });

  it('PR #26 review round 1, blocking 9: normalizes CRLF, a lone CR and a lone LF to one LF, array formulas too', () => {
    expect(
      one({
        A1: { t: 's', f: 'IF(B1,\r\n1,\r2,\n3)' },
        A2: { t: 'n', v: 1, f: 'SUM(B1,\r\n2)', F: 'A2:A3' },
        A3: { t: 'n', v: 1, f: 'B1\r\r\nB2' },
      }),
    ).toEqual([
      { address: 'A1', kind: 'formula', formula: 'IF(B1,\n1,\n2,\n3)' },
      { address: 'A2', kind: 'formula', formula: 'SUM(B1,\n2)', arrayRange: 'A2:A3' },
      { address: 'A3', kind: 'formula', formula: 'B1\n\nB2' },
    ]);
  });

  it('sorts cells by row then column', () => {
    expect(one({ B1: { t: 'n', v: 1 }, A2: { t: 'n', v: 2 }, A1: { t: 'n', v: 3 } }).map((cell) => cell.address)).toEqual(
      ['A1', 'B1', 'A2'],
    );
  });

  it('keeps the anchor of an array formula with its range and drops the range cells', () => {
    expect(
      one({
        D1: { t: 'n', v: 1, f: 'SUM(A1:A2)', F: 'D1:D2' },
        D2: { t: 'n', v: 2, F: 'D1:D2' },
        D3: { t: 'n', v: 3 },
      }),
    ).toEqual([
      { address: 'D1', kind: 'formula', formula: 'SUM(A1:A2)', arrayRange: 'D1:D2' },
      { address: 'D3', kind: 'constant', value: { type: 'number', value: 3 } },
    ]);
  });

  it('reads hidden and very hidden sheets and the date system', () => {
    const model = toModel(
      sheetJsShape(
        [
          { name: 'V', cells: { A1: { t: 'n', v: 1 } } },
          { name: 'H', hidden: 1, cells: {} },
          { name: 'X', hidden: 2, cells: {} },
        ],
        { date1904: true },
      ),
      'f.xlsx',
    );
    expect(model.sheets.map((sheet) => [sheet.name, sheet.visibility])).toEqual([
      ['V', 'visible'],
      ['H', 'hidden'],
      ['X', 'veryHidden'],
    ]);
    expect(model.date1904).toBe(true);
    expect(model.fileName).toBe('f.xlsx');
  });

  it('reads defined names, keeps local scope and skips _xlnm. and _xlfn. names', () => {
    const model = toModel(
      sheetJsShape([{ name: 'A', cells: {} }, { name: 'B', cells: {} }], {
        names: [
          { Name: 'Rate', Ref: 'A!$A$1' },
          { Name: 'Local', Ref: '7', Sheet: 1 },
          { Name: '_xlnm.Print_Area', Ref: 'A!$A$1:$B$2', Sheet: 0 },
          { Name: '_xlfn.SOMETHING', Ref: '#NAME?' },
          { Name: 'Lost', Ref: '1', Sheet: 9 },
        ],
      }),
      'f.xlsx',
    );
    expect(model.names).toEqual([
      { name: 'Rate', scope: null, reference: 'A!$A$1' },
      { name: 'Local', scope: 'B', reference: '7' },
    ]);
  });
});
