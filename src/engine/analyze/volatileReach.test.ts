import { describe, expect, it } from 'vitest';
import type { CannotTestReason, Finding } from '../../model/findings';
import type { DefinedNameModel, WorkbookModel } from '../../model/workbook';
import { column, f, model, sheet } from '../../testing/analysisFixtures';
import { analyze } from '../analyze';
import { loadWorkbook } from '../loadWorkbook';
import type { NameDefinition } from '../formula/names';
import { analyzeLookups } from './lookups';
import { createVolatileReach, volatileNameCheck } from './volatileReach';

// PR #30 review round 2, blocking 1, and the owner decisions of 2026-11-25 "Lookup arguments that
// read volatile cells" and "Lookup arguments that use volatile names" (design, Components,
// "Volatile reach"). A lookup argument that reads a cell with volatile reach, or uses a name whose
// definition chain calls a volatile function, is not evaluated: no order check, no warning and no
// matchEmptyText mark. `RAND()<2` is always true, so each draw gives the same value and a test that
// evaluates the argument sees the same answer on every load.

interface Result {
  reasons: CannotTestReason[];
  warned: boolean;
}

function analyzeCell(m: WorkbookModel, address: string): Result {
  const loaded = loadWorkbook(m);
  try {
    const { findings, marks } = analyze(loaded, m);
    const at = (x: Finding): boolean => 'cell' in x && x.cell.sheet === 'S' && x.cell.address === address;
    return {
      reasons: [...(marks.get(`S!${address}`) ?? [])],
      warned: findings.some((x) => x.kind === 'lookupWarning' && at(x)),
    };
  } finally {
    loaded.engine.destroy();
  }
}

const sorted = column('A', [1, 2, 3]);
const unsorted = column('A', [3, 1, 2]);
const name = (n: string, reference: string): DefinedNameModel => ({ name: n, scope: null, reference });

describe('volatile reach: the MATCH match type', () => {
  it('the design example: H1 = IF(RAND()<0.5,"",0) gives B1 exactly the upstream reason naming H1', () => {
    // Drawn 12 times, each draw is "" or 0 with equal chance, so the old rule gave matchEmptyText
    // on some loads and not on others.
    for (let i = 0; i < 12; i += 1) {
      const m = model([sheet('S', [...sorted, f('H1', 'IF(RAND()<0.5,"",0)'), f('B1', 'MATCH(2,A1:A3,H1)')])]);
      expect(analyzeCell(m, 'B1').reasons).toEqual([{ type: 'upstream', upstream: { sheet: 'S', address: 'H1' } }]);
    }
  });

  it('a mode cell whose draw always gives "" gets no matchEmptyText mark', () => {
    const m = model([sheet('S', [...sorted, f('H1', 'IF(RAND()<2,"",0)'), f('B1', 'MATCH(2,A1:A3,H1)')])]);
    expect(analyzeCell(m, 'B1').reasons.map((r) => r.type)).toEqual(['upstream']);
  });

  it('a chain of plain cells after the volatile cell still counts', () => {
    const m = model([
      sheet('S', [...sorted, f('H1', 'IF(RAND()<2,"",0)'), f('H2', 'H1&""'), f('B1', 'MATCH(2,A1:A3,H2)')]),
    ]);
    expect(analyzeCell(m, 'B1').reasons.map((r) => r.type)).toEqual(['upstream']);
  });

  it('a name whose definition reads the volatile cell counts', () => {
    const m = model(
      [sheet('S', [...sorted, f('H1', 'IF(RAND()<2,"",0)'), f('B1', 'MATCH(2,A1:A3,Mode)')])],
      [name('Mode', 'S!$H$1')],
    );
    expect(analyzeCell(m, 'B1').reasons.map((r) => r.type)).toEqual(['upstream']);
  });

  it('the design example M: a name that calls RAND gives volatileViaName and no matchEmptyText', () => {
    const m = model([sheet('S', [...sorted, f('B1', 'MATCH(2,A1:A3,M)')])], [name('M', 'IF(RAND()<2,"",0)')]);
    expect(analyzeCell(m, 'B1').reasons).toEqual([{ type: 'volatileViaName', name: 'M', functions: ['RAND'] }]);
  });

  it('a name that reaches RAND through another name counts', () => {
    const m = model(
      [sheet('S', [...sorted, f('B1', 'MATCH(2,A1:A3,Outer)')])],
      [name('Outer', 'Inner&""'), name('Inner', 'IF(RAND()<2,"",0)')],
    );
    expect(analyzeCell(m, 'B1').reasons.map((r) => r.type)).toEqual(['volatileViaName']);
  });

  it('control: the same mode cell with no volatile call still gets matchEmptyText', () => {
    const m = model([sheet('S', [...sorted, f('H1', 'IF(1<2,"",0)'), f('B1', 'MATCH(2,A1:A3,H1)')])]);
    expect(analyzeCell(m, 'B1').reasons.map((r) => r.type)).toEqual(['matchEmptyText']);
  });
});

describe('volatile reach: the lookup order check', () => {
  it('a mode cell with volatile reach removes the warning over unsorted keys', () => {
    const m = model([sheet('S', [...unsorted, f('H1', 'IF(RAND()<2,1,1)'), f('B1', 'MATCH(2,A1:A3,H1)')])]);
    expect(analyzeCell(m, 'B1').warned).toBe(false);
  });

  it('a key cell with volatile reach inside the range removes the warning', () => {
    const keys = [...unsorted.filter((c) => c.address !== 'A2'), f('A2', '1+0*RAND()')];
    const m = model([sheet('S', [...keys, f('B1', 'MATCH(2,A1:A3,1)')])]);
    expect(analyzeCell(m, 'B1').warned).toBe(false);
  });

  it('a range over the spill of a volatile array formula removes the warning', () => {
    const m = model([
      sheet('S', [...unsorted, f('H1', 'SORT(A1:A3+0*RAND(),1,-1)'), f('B1', 'MATCH(2,H2:H3,1)')]),
    ]);
    expect(analyzeCell(m, 'B1').warned).toBe(false);
  });

  it('a name that calls RAND in the mode removes the warning', () => {
    const m = model([sheet('S', [...unsorted, f('B1', 'MATCH(2,A1:A3,M)')])], [name('M', 'IF(RAND()<2,1,1)')]);
    expect(analyzeCell(m, 'B1').warned).toBe(false);
  });

  it('control: a volatile cell outside every lookup argument leaves the warning in place', () => {
    const m = model([sheet('S', [...unsorted, f('H1', 'RAND()'), f('B1', 'MATCH(2,A1:A3,1)+0*H1')])]);
    expect(analyzeCell(m, 'B1').warned).toBe(true);
  });

  it('control: the same calls with no volatile call warn', () => {
    const mode = model([sheet('S', [...unsorted, f('H1', 'IF(1<2,1,1)'), f('B1', 'MATCH(2,A1:A3,H1)')])]);
    expect(analyzeCell(mode, 'B1').warned).toBe(true);
    const named = model([sheet('S', [...unsorted, f('B1', 'MATCH(2,A1:A3,M)')])], [name('M', 'IF(1<2,1,1)')]);
    expect(analyzeCell(named, 'B1').warned).toBe(true);
  });
});

describe('PR #30 review round 3', () => {
  it('blocking 1: a refused name does not lead the walk to a volatile cell', () => {
    // A name with a relative address is refused, so IFERROR gives stable empty text and the
    // mode and order checks must run.
    const m = model(
      [sheet('S', [...unsorted, f('H1', 'NOW()'), f('B1', 'MATCH(2,A1:A3,IFERROR(Mode,""))')])],
      [name('Mode', 'S!H1')],
    );
    const result = analyzeCell(m, 'B1');
    expect(result.reasons.map((r) => r.type)).toEqual(['unusableName', 'matchEmptyText']);
    expect(result.warned).toBe(true);
  });

  it('blocking 2: a reference written with a zero-padded row reads the cell', () => {
    const m = model([sheet('S', [...sorted, f('H1', 'IF(RAND()<2,"",0)'), f('B1', 'MATCH(2,A1:A3,H01)')])]);
    expect(analyzeCell(m, 'B1').reasons).toEqual([{ type: 'upstream', upstream: { sheet: 'S', address: 'H1' } }]);
  });
});

describe('PR #30 review round 3, should fix 3: analyzeLookups called on its own', () => {
  it('skips a range that holds a cell with volatile reach, as analyze does', () => {
    const keys = [...unsorted.filter((c) => c.address !== 'A2'), f('A2', '1+0*RAND()')];
    const m = model([sheet('S', [...keys, f('B1', 'MATCH(2,A1:A3,1)')])]);
    const loaded = loadWorkbook(m);
    try {
      expect(analyzeLookups(loaded, m).findings).toEqual([]);
    } finally {
      loaded.engine.destroy();
    }
  });
});

describe('PR #30 review round 3, should fix 4: the volatile-name check per argument', () => {
  it('reads the definitions once, not once for each argument', () => {
    const defs: NameDefinition[] = [{ name: 'Stamp', scope: null, text: 'NOW()', usable: true }];
    for (let i = 0; i < 1000; i += 1) {
      defs.push({ name: `Keys_${i}`, scope: null, text: `S!$A$1:$A$${i + 2}`, usable: true });
    }
    const state = { reads: 0 };
    const counted = new Proxy(defs, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) state.reads += 1;
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    const volatileName = volatileNameCheck(counted);
    const reach = createVolatileReach(new Map(), counted, volatileName);
    for (let i = 0; i < 1000; i += 1) {
      expect(reach.argumentIsVolatile(`Keys_${i}`, 'S')).toBe(false);
      expect(volatileName(`Keys_${i}`, 'S')).toBe(false);
    }
    expect(reach.argumentIsVolatile('Stamp', 'S')).toBe(true);
    // A pass to index the definitions and one to look for a volatile call. A check that rebuilt
    // the index for each argument would read about two million.
    expect(state.reads).toBeLessThanOrEqual(5 * defs.length);
  });
});
