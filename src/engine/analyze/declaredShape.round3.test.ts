import { describe, expect, it } from 'vitest';
import type { Finding } from '../../model/findings';
import type { DefinedNameModel, WorkbookModel } from '../../model/workbook';
import { f, model, num, sheet } from '../../testing/analysisFixtures';
import { MAX_ROW } from '../../model/address';
import { loadWorkbook } from '../loadWorkbook';
import { analyzeLookups } from './lookups';
import { declaredShape } from './declaredShape';

describe('PR #29 review round 3, blocking 3: a qualifier on both endpoints', () => {
  it('reads whole columns written with a sheet name on both ends', () => {
    expect(declaredShape('Data!A:Data!C')).toEqual({ rows: MAX_ROW, columns: 3 });
    expect(declaredShape("'My Data'!A:'My Data'!C")).toEqual({ rows: MAX_ROW, columns: 3 });
  });

  it('reads bounded ranges and whole rows written with a sheet name on both ends', () => {
    expect(declaredShape('Data!A1:Data!C2')).toEqual({ rows: 2, columns: 3 });
    expect(declaredShape("'My Data'!A1:'My Data'!C2")).toEqual({ rows: 2, columns: 3 });
    expect(declaredShape('Data!2:Data!5')).toEqual({ rows: 4, columns: 16384 });
  });

  it('reads a quoted sheet name that holds a colon', () => {
    expect(declaredShape("'A:B'!A1:'A:B'!C1")).toEqual({ rows: 1, columns: 3 });
  });

  it('still refuses text that is not a plain reference', () => {
    expect(declaredShape('Data!A1:Data!C2:Data!D3')).toBeUndefined();
    expect(declaredShape('Data!A1:Data!')).toBeUndefined();
  });
});

function warned(m: WorkbookModel): string[] {
  const loaded = loadWorkbook(m);
  try {
    return analyzeLookups(loaded, m).findings.flatMap((x: Finding) =>
      x.kind === 'lookupWarning' ? [`${x.cell.sheet}!${x.cell.address}:${x.functions.join('+')}`] : [],
    );
  } finally {
    loaded.engine.destroy();
  }
}

describe('PR #29 review round 3, blocking 3: LOOKUP with both endpoints qualified', () => {
  // Data!A1:C1 holds 2, 3, 4 and Data!A2 holds 1. The declared range is A:C, 3 columns by every
  // row, so the lookup vector is the first column (2, 1), which is not ascending.
  const data = sheet('Data', [num('A1', 2), num('B1', 3), num('C1', 4), num('A2', 1)]);

  it('warns for the range spelled with a sheet name on both endpoints', () => {
    const m = model([data, sheet('Sum', [f('A1', 'LOOKUP(2,Data!A:Data!C)')])]);
    expect(warned(m)).toEqual(['Sum!A1:LOOKUP']);
  });

  it('gives the same answer as the range with one qualifier', () => {
    const m = model([data, sheet('Sum', [f('A1', 'LOOKUP(2,Data!A:C)')])]);
    expect(warned(m)).toEqual(['Sum!A1:LOOKUP']);
  });

  it('warns when a defined name holds the doubly qualified range', () => {
    const names: DefinedNameModel[] = [{ name: 'Band', scope: null, reference: 'Data!$A:Data!$C' }];
    const m = model([data, sheet('Sum', [f('A1', 'LOOKUP(2,Band)')])], names);
    expect(warned(m)).toEqual(['Sum!A1:LOOKUP']);
  });
});
