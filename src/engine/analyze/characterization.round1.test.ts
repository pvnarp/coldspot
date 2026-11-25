import { describe, expect, it } from 'vitest';
import type { Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { column, f, model, num, patching, sheet } from '../../testing/analysisFixtures';
import { analyze } from '../analyze';
import type { EngineValue } from '../hyperformulaAdapter';
import { loadWorkbook } from '../loadWorkbook';
import type { EngineBuilder, LoadedWorkbook } from '../loadWorkbook';

// Part B of PR #29 review round 1: these tests pin what HyperFormula 3.5.0 and the current analyzer
// do today, through the adapter. They change no rule and the owner decides the rules.

function lookupCells(findings: Finding[]): string[] {
  return findings.flatMap((x) => (x.kind === 'lookupWarning' ? [x.cell.address] : []));
}
function withAnalysis<T>(
  m: WorkbookModel,
  body: (loaded: LoadedWorkbook, findings: Finding[]) => T,
  build?: EngineBuilder,
): T {
  const loaded = loadWorkbook(m, build);
  try {
    return body(loaded, analyze(loaded, m).findings);
  } finally {
    loaded.engine.destroy();
  }
}
function valueAt(loaded: LoadedWorkbook, address: string): EngineValue {
  const column1 = address.charCodeAt(0) - 'A'.charCodeAt(0);
  const row = Number(address.slice(1)) - 1;
  return loaded.engine.cellValue({ sheet: 0, row, col: column1 });
}

describe('PR #29 review round 1, blocking 5 (characterization): array arithmetic in a nested lookup', () => {
  const m = model([
    sheet('S', [
      ...column('A', [3, 1, 2]),
      ...column('B', [10, 20, 30]),
      f('D1', 'FILTER(B1:B3,B1:B3>=MATCH(2,A1:A3*1,1))'),
      f('G1', 'MATCH(2,A1:A3*1,1)'),
    ]),
  ]);

  it('the engine reads the nested A1:A3*1 as an array inside FILTER and as one value in a plain cell', () => {
    withAnalysis(m, (loaded) => {
      expect([valueAt(loaded, 'D1'), valueAt(loaded, 'D2'), valueAt(loaded, 'D3')]).toEqual([10, 20, 30]);
      // The same MATCH in a plain cell reads the one value 3 (implicit intersection): not found.
      expect(valueAt(loaded, 'G1')).toEqual({ errorType: 'NA' });
      // A standalone evaluation of the argument is the scalar 3, not the three-row array.
      expect(loaded.engine.calculateFormula('=A1:A3*1', 0)).toBe(3);
    });
  });

  it('the analyzer judges the vector as the single value 3, so the unsorted array gets no warning at D1 or G1', () => {
    withAnalysis(m, (_loaded, findings) => {
      expect(lookupCells(findings)).toEqual([]);
      expect(
        findings.flatMap((x) => (x.kind === 'cannotTest' ? [`${x.cell.address}:${x.reason.type}`] : [])),
      ).toEqual(['D1:arrayFormula', 'D2:arrayFormula', 'D3:arrayFormula']);
    });
  });
});

describe('PR #29 review round 1, should fix: volatile arguments (characterization)', () => {
  const m = model([
    sheet('S', [
      ...column('A', [3, 1, 2]),
      f('C1', 'MATCH(2,$A$1:$A$3,RANDBETWEEN(0,1))'),
      f('C2', 'MATCH(2,$A$1:$A$3,RANDBETWEEN(0,1))'),
      f('C3', 'MATCH(2,$A$1:$A$3,RANDBETWEEN(0,1))'),
    ]),
  ]);

  it('draws the volatile mode once for the copied cells and gives all three the same verdict', () => {
    const seen: string[] = [];
    const build = patching((engine) => ({
      calculateFormula: (formula, sheetId) => {
        seen.push(formula);
        return engine.calculateFormula(formula, sheetId);
      },
    }));
    withAnalysis(
      m,
      (_loaded, findings) => {
        expect(seen.filter((x) => x.includes('RANDBETWEEN'))).toHaveLength(1);
        // Mode 1 (approximate over unsorted keys) warns every copy, mode 0 (exact) warns none.
        const warned = lookupCells(findings);
        expect(warned.length === 0 || warned.join() === 'C1,C2,C3').toBe(true);
        // The volatile mark does not switch the lookup analysis off.
        expect(
          findings.flatMap((x) => (x.kind === 'cannotTest' ? [`${x.cell.address}:${x.reason.type}`] : [])),
        ).toEqual(['C1:volatile', 'C2:volatile', 'C3:volatile']);
      },
      build,
    );
  });
});

describe('PR #29 review round 1, should fix: matrix-valued mode (characterization)', () => {
  const build = (h2: number): WorkbookModel =>
    model([
      sheet('S', [
        ...column('A', [1, 3, 2]),
        num('H2', h2),
        num('I2', 1),
        num('H3', 1),
        num('I3', 1),
        f('C1', 'MATCH(2,A1:A3,$H$2:$I$3)'),
      ]),
    ]);

  it('the engine gives #VALUE! for a rectangular mode, whatever its top-left value is', () => {
    for (const h2 of [0, 1]) {
      withAnalysis(build(h2), (loaded) => {
        expect(valueAt(loaded, 'C1')).toEqual({ errorType: 'VALUE' });
        expect(loaded.engine.calculateFormula('=$H$2:$I$3', 0)).toEqual({
          matrix: [
            [h2, 1],
            [1, 1],
          ],
        });
      });
    }
  });

  it('the analyzer reads the top-left value: 0 is exact (no warning), 1 is approximate (warning)', () => {
    expect(withAnalysis(build(0), (_l, findings) => lookupCells(findings))).toEqual([]);
    expect(withAnalysis(build(1), (_l, findings) => lookupCells(findings))).toEqual(['C1']);
  });
});

describe('PR #29 review round 1, should fix: AnalysisResult omits loadContent (characterization)', () => {
  it('analyze returns no loadContent, and the loaded workbook holds it', () => {
    const m = model([sheet('S', [num('A1', 3), f('B1', 'A1+1')])]);
    const loaded = loadWorkbook(m);
    try {
      const result = analyze(loaded, m);
      expect(Object.keys(result).sort()).toEqual([
        'cellKind',
        'cellKinds',
        'findings',
        'holdsArrayFormula',
        'marks',
        'sheetKeys',
      ]);
      expect('loadContent' in result).toBe(false);
      expect(loaded.loadContent.get('S')?.get('A1')).toBe(3);
      expect(loaded.loadContent.get('S')?.has('B1')).toBe(false);
    } finally {
      loaded.engine.destroy();
    }
  });
});
