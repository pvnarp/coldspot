import { describe, expect, it } from 'vitest';
import type { Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { column, f, model, num, sheet } from '../../testing/analysisFixtures';
import { analyze } from '../analyze';
import { loadWorkbook } from '../loadWorkbook';
import type { EngineBuilder } from '../loadWorkbook';
import { createArgEvaluator } from './evaluateArg';
import type { ArgEvaluator } from './evaluateArg';
import { analyzeLookups } from './lookups';

// PR #29 review round 1, Part B decisions (owner decisions of 2026-11-25): computed lookup ranges
// (A), volatile lookup arguments (B) and rectangular lookup modes (C).

function lookupCells(findings: Finding[]): string[] {
  return findings.flatMap((x) => (x.kind === 'lookupWarning' ? [x.cell.address] : []));
}
function analyzed(m: WorkbookModel, build?: EngineBuilder): Finding[] {
  const loaded = loadWorkbook(m, build);
  try {
    return analyze(loaded, m).findings;
  } finally {
    loaded.engine.destroy();
  }
}

describe('PR #29 review round 1, decision A (fact): ARRAYFORMULA in the adapter', () => {
  it('calculateFormula of ARRAYFORMULA(A1:A3*1) returns the same 3-value array as the FILTER argument', () => {
    const m = model([
      sheet('S', [
        ...column('A', [3, 1, 2]),
        ...column('B', [10, 20, 30]),
        f('D1', 'FILTER(B1:B3,B1:B3>=MATCH(2,A1:A3*1,1))'),
      ]),
    ]);
    const loaded = loadWorkbook(m);
    try {
      expect(loaded.engine.calculateFormula('=ARRAYFORMULA(A1:A3*1)', 0)).toEqual({
        matrix: [[3], [1], [2]],
      });
      // Inside FILTER the engine gives MATCH the array, not the scalar 3: the FILTER cell holds
      // values (the plain-cell MATCH on the same text is #N/A).
      expect(loaded.engine.cellValue({ sheet: 0, row: 0, col: 3 })).toBe(10);
      expect(loaded.engine.calculateFormula('=A1:A3*1', 0)).toBe(3);
    } finally {
      loaded.engine.destroy();
    }
  });
});

describe('PR #29 review round 1, decision A: a computed range argument is evaluated as an array', () => {
  const build = (values: number[]): WorkbookModel =>
    model([
      sheet('S', [
        ...column('A', values),
        ...column('B', [10, 20, 30]),
        f('D1', 'FILTER(B1:B3,B1:B3>=MATCH(2,A1:A3*1,1))'),
      ]),
    ]);

  it('PR #29 review round 1, decision A: warns on the unsorted 3,1,2 inside FILTER', () => {
    expect(lookupCells(analyzed(build([3, 1, 2])))).toEqual(['D1']);
  });

  it('PR #29 review round 1, decision A: gives no warning for the sorted 1,2,3', () => {
    expect(lookupCells(analyzed(build([1, 2, 3])))).toEqual([]);
  });

  it('PR #29 review round 1, decision A: a plain reference range is still read as written', () => {
    const m = model([
      sheet('S', [...column('A', [3, 1, 2]), f('C1', 'MATCH(2,A1:A3,1)'), f('C2', 'MATCH(2,A1:A3,0)')]),
    ]);
    expect(lookupCells(analyzed(m))).toEqual(['C1']);
  });
});

describe('PR #29 review round 1, decision B: volatile lookup arguments', () => {
  const m = model([
    sheet('S', [
      ...column('A', [3, 1, 2]),
      f('C1', 'MATCH(2,$A$1:$A$3,RANDBETWEEN(0,1))'),
      f('C2', 'MATCH(2,$A$1:$A$3,RANDBETWEEN(0,1))'),
      f('C3', 'MATCH(2,$A$1:$A$3,RANDBETWEEN(0,1))'),
      f('E1', 'MATCH(2,$A$1:$A$3,1)'),
      f('E2', 'VLOOKUP(2,A1:A3,1,TRUE)'),
    ]),
  ]);

  it('PR #29 review round 1, decision B: no lookup warning on any copy, marks unchanged, other calls still warn', () => {
    // Cover both outcomes of the draw: the old code warned all three copies on a draw of 1.
    for (let run = 0; run < 12; run += 1) {
      const findings = analyzed(m);
      expect(lookupCells(findings)).toEqual(['E1', 'E2']);
      expect(
        findings.flatMap((x) => (x.kind === 'cannotTest' ? [`${x.cell.address}:${x.reason.type}`] : [])),
      ).toEqual(['C1:volatile', 'C2:volatile', 'C3:volatile']);
    }
  });

  it('PR #29 review round 1, decision B: the volatile function can sit in any argument', () => {
    const v = model([sheet('S', [...column('A', [3, 1, 2]), f('C1', 'MATCH(RAND()*0+2,$A$1:$A$3,1)')])]);
    expect(lookupCells(analyzed(v))).toEqual([]);
  });

  it('PR #29 review round 1, decision B: the lookup analysis does not evaluate a volatile argument', () => {
    const loaded = loadWorkbook(m);
    try {
      const inner = createArgEvaluator(loaded);
      const evaluated: string[] = [];
      const spy: ArgEvaluator = (expression, origin) => {
        evaluated.push(expression);
        return inner(expression, origin);
      };
      analyzeLookups(loaded, m, spy);
      expect(evaluated.filter((x) => x.includes('RANDBETWEEN'))).toEqual([]);
    } finally {
      loaded.engine.destroy();
    }
  });
});

describe('PR #29 review round 1, decision D: analyze returns loadContent', () => {
  it('PR #29 review round 1, decision D: result.loadContent is the same object as loaded.loadContent', () => {
    const m = model([sheet('S', [num('A1', 3), f('B1', 'A1+1')])]);
    const loaded = loadWorkbook(m);
    try {
      const result = analyze(loaded, m);
      expect(result.loadContent).toBe(loaded.loadContent);
    } finally {
      loaded.engine.destroy();
    }
  });
});

describe('PR #29 review round 1, decision C: rectangular lookup modes', () => {
  const build = (h2: number, keys: number[]): WorkbookModel =>
    model([
      sheet('S', [
        ...column('A', keys),
        num('H2', h2),
        num('I2', 1),
        num('H3', 1),
        num('I3', 1),
        f('C1', 'MATCH(2,A1:A3,$H$2:$I$3)'),
      ]),
    ]);

  it('PR #29 review round 1, decision C: unsorted keys warn for H2 = 0 and for H2 = 1', () => {
    for (const h2 of [0, 1]) expect(lookupCells(analyzed(build(h2, [1, 3, 2])))).toEqual(['C1']);
  });

  it('PR #29 review round 1, decision C: sorted keys give no warning for H2 = 0 and for H2 = 1', () => {
    for (const h2 of [0, 1]) expect(lookupCells(analyzed(build(h2, [1, 2, 3])))).toEqual([]);
  });
});
