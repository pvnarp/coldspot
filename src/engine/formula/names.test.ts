import { describe, expect, it } from 'vitest';
import type { WorkbookModel } from '../../model/workbook';
import { referenceExpansions } from '../../testing/referenceNameWalk';
import { loadWorkbook } from '../loadWorkbook';
import {
  expandNames,
  indexDefinitions,
  namesUsedBy,
  resolveInDefinition,
  resolveName,
  type NameDefinition,
  type NameExpansion,
} from './names';

const UNSUPPORTED: ReadonlySet<string> = new Set(['LOOKUP', 'INDIRECT']);
const isSupported = (fn: string): boolean => !UNSUPPORTED.has(fn);

function def(name: string, text: string, extra: Partial<NameDefinition> = {}): NameDefinition {
  return { name, scope: null, text, usable: true, ...extra };
}

function expand(formula: string, defs: NameDefinition[], sheet = 'Sheet1'): NameExpansion[] {
  return expandNames(formula, sheet, defs, isSupported);
}

function only(list: NameExpansion[]): NameExpansion {
  expect(list).toHaveLength(1);
  return list[0] as NameExpansion;
}

describe('namesUsedBy', () => {
  it('lists names in order of first appearance, once each', () => {
    expect(namesUsedBy('Rate*Base+rate+Base')).toEqual([{ name: 'Rate' }, { name: 'Base' }]);
  });

  it('skips calls, cell addresses, columns, TRUE and FALSE', () => {
    expect(namesUsedBy('SUM(A1:B2)+$C$3+true+False+A:A+Rate(2)')).toEqual([]);
  });

  it('keeps a name that only looks like a long column', () => {
    expect(namesUsedBy('ZZZ2024+ABCD1')).toEqual([{ name: 'ZZZ2024' }, { name: 'ABCD1' }]);
  });

  it('skips text in strings, quoted sheet names and brackets', () => {
    expect(namesUsedBy('"Rate"&\'Rate\'!A1&[1]Other!B2&[Rate]')).toEqual([]);
  });

  it('reads a sheet qualifier, quoted or not, and does not treat it as a name', () => {
    expect(namesUsedBy("Sheet2!Rate+'My ''Sheet'!Base")).toEqual([
      { name: 'Rate', sheet: 'Sheet2' },
      { name: 'Base', sheet: "My 'Sheet" },
    ]);
  });

  it('reads non-ASCII names', () => {
    expect(namesUsedBy('Taux\u00E9+\u30EC\u30FC\u30C8')).toEqual([
      { name: 'Taux\u00E9' },
      { name: '\u30EC\u30FC\u30C8' },
    ]);
  });
});

describe('resolveName', () => {
  const defs = [
    def('Rate', 'workbook'),
    def('rate', 'sheet one', { scope: 'Sheet1' }),
    def('Only2', 'two', { scope: 'Sheet2' }),
  ];

  it('prefers sheet scope, then workbook scope, ignoring letter case', () => {
    expect(resolveName({ name: 'RATE' }, 'sheet1', defs)?.text).toBe('sheet one');
    expect(resolveName({ name: 'Rate' }, 'Sheet2', defs)?.text).toBe('workbook');
  });

  it('uses the qualifier sheet when written', () => {
    expect(resolveName({ name: 'Only2', sheet: 'Sheet2' }, 'Sheet1', defs)?.text).toBe('two');
    expect(resolveName({ name: 'Only2' }, 'Sheet1', defs)).toBeUndefined();
  });

  it('searches workbook scope only from a workbook-scope definition', () => {
    expect(resolveName({ name: 'Rate' }, null, defs)?.text).toBe('workbook');
    expect(resolveName({ name: 'Only2' }, null, defs)).toBeUndefined();
  });
});

describe('expandNames', () => {
  it('finds a name defined as NOW()', () => {
    const e = only(expand('Stamp', [def('Stamp', 'NOW()')]));
    expect(e).toMatchObject({ name: 'Stamp', volatile: ['NOW'], circular: false, ownUnusable: false });
  });

  it('finds NOW through a name that uses another name', () => {
    const defs = [def('Outer', 'Stamp+1'), def('Stamp', 'NOW()')];
    expect(only(expand('Outer', defs)).volatile).toEqual(['NOW']);
  });

  it('marks two names that use each other as circular', () => {
    const defs = [def('X', 'Y+1'), def('Y', 'X+1')];
    expect(only(expand('X', defs))).toMatchObject({ circular: true, unusable: [] });
  });

  it('marks a name that uses itself as circular', () => {
    expect(only(expand('Z', [def('Z', 'Z+1')])).circular).toBe(true);
  });

  it('marks a name that only leads into a cycle as circular', () => {
    const defs = [def('N', 'A+1'), def('A', 'B+1'), def('B', 'A+1')];
    expect(only(expand('N', defs)).circular).toBe(true);
  });

  it('does not call a diamond circular and finds NOW once', () => {
    const defs = [def('Top', 'L+R'), def('L', 'C+1'), def('R', 'C+2'), def('C', 'NOW()')];
    expect(only(expand('Top', defs))).toMatchObject({ circular: false, volatile: ['NOW'] });
  });

  it('does not call a diamond circular when its shared name is also reached through a cycle', () => {
    // Top uses L and R. Both use C. C is not on a cycle, but D and E are, and L reaches them.
    const defs = [
      def('Top', 'L+R'),
      def('L', 'C+D'),
      def('R', 'C+2'),
      def('C', 'TODAY()'),
      def('D', 'E+1'),
      def('E', 'D+C'),
    ];
    const e = only(expand('Top', defs));
    expect(e.circular).toBe(true);
    expect(e.volatile).toEqual(['TODAY']);
    const diamondOnly = [def('Top', 'L+R'), def('L', 'C+1'), def('R', 'C+2'), def('C', 'D'), def('D', '1')];
    expect(only(expand('Top', diamondOnly)).circular).toBe(false);
  });

  it('reports a refused name used directly as ownUnusable, even when written in a cycle', () => {
    const defs = [def('P', 'Q+1', { usable: false }), def('Q', 'P+1')];
    expect(only(expand('P', defs))).toMatchObject({
      ownUnusable: true,
      circular: false,
      unusable: [],
      unsupported: [],
      volatile: [],
      indexOrOffset: false,
    });
  });

  it('lists a refused name reached through a definition and sets no circular', () => {
    const defs = [def('Outer', 'Bad+1'), def('Bad', 'Outer+1', { usable: false })];
    expect(only(expand('Outer', defs))).toMatchObject({
      ownUnusable: false,
      unusable: ['Bad'],
      circular: false,
    });
  });

  it('keeps every other mark of the walk on a loaded circular name', () => {
    const defs = [
      def('K', 'M+LOOKUP(1,A1:A2)+RAND()+Bad'),
      def('M', 'K+INDEX(A1:A2,1)'),
      def('Bad', '1', { usable: false }),
    ];
    expect(only(expand('K', defs))).toEqual({
      name: 'K',
      ownUnusable: false,
      unsupported: ['LOOKUP'],
      volatile: ['RAND'],
      unusable: ['Bad'],
      circular: true,
      indexOrOffset: true,
    });
  });

  it('continues past a repeated name and a refused name (9.16)', () => {
    const defs = [
      def('Root', 'Loop+Bad+Later'),
      def('Loop', 'Loop+1'),
      def('Bad', 'NOW()', { usable: false }),
      def('Later', 'TODAY()'),
    ];
    expect(only(expand('Root', defs))).toMatchObject({
      circular: true,
      unusable: ['Bad'],
      volatile: ['TODAY'],
    });
  });

  it('finds an unsupported function, also inside IFERROR', () => {
    const defs = [def('Look', 'LOOKUP(1,A1:A3,B1:B3)'), def('Safe', 'IFERROR(LOOKUP(1,A1:A3),0)')];
    expect(only(expand('Look', defs)).unsupported).toEqual(['LOOKUP']);
    expect(only(expand('Safe', defs)).unsupported).toEqual(['LOOKUP']);
  });

  it('removes future-function prefixes and ignores letter case in function names', () => {
    const defs = [def('Look', '_xlfn.lookup(1,A1:A3)+_xlfn.Now()')];
    expect(only(expand('Look', defs))).toMatchObject({ unsupported: ['LOOKUP'], volatile: ['NOW'] });
  });

  it('lists a name that uses a refused name as unusable, and keeps the used name loaded', () => {
    const defs = [def('Top', 'Bad*2'), def('Bad', '1', { usable: false })];
    expect(only(expand('Top', defs))).toMatchObject({ ownUnusable: false, unusable: ['Bad'] });
  });

  it('does not see a sheet-scoped name from a workbook-scope definition', () => {
    const defs = [def('Top', 'Local+NOW()'), def('Local', 'LOOKUP(1,A1:A2)', { scope: 'Sheet1' })];
    expect(only(expand('Top', defs))).toMatchObject({ unsupported: [], volatile: ['NOW'] });
  });

  it('lets a sheet-scope definition see workbook scope, but not a sheet-scope name, from inside its text', () => {
    // Old form: a sheet-scope definition saw its own sheet first and then workbook scope, so
    // expected { unsupported: ['LOOKUP'], volatile: ['RAND'] }. New form: Inner is a sheet-scope
    // name used inside a definition, which resolves at workbook scope only, so LOOKUP is not
    // reached. Why: HyperFormula 3.5.0 reads names inside a definition at workbook scope
    // (PR #28 review round 2, blocking 1, owner decision 2026-11-24).
    const defs = [
      def('Top', 'Inner+Outer', { scope: 'Sheet1' }),
      def('Inner', 'LOOKUP(1,A1:A2)', { scope: 'Sheet1' }),
      def('Outer', 'RAND()'),
    ];
    expect(only(expand('Top', defs))).toMatchObject({ unsupported: [], volatile: ['RAND'] });
  });

  it('does not use a sheet-scoped name on another sheet', () => {
    const defs = [def('Local', 'NOW()', { scope: 'Sheet1' })];
    expect(expand('Local', defs, 'Sheet2')).toEqual([]);
  });

  it('ignores a name inside a string, a quoted sheet name or brackets', () => {
    const defs = [def('Rate', 'NOW()')];
    expect(expand('"Rate"&\'Rate\'!A1&[1]Other!B2&[Rate]', defs)).toEqual([]);
  });

  it('does not report OFFSET as volatile but does report indexOrOffset', () => {
    const e = only(expand('Off', [def('Off', 'OFFSET(A1,1,0)')]));
    expect(e.volatile).toEqual([]);
    expect(e.indexOrOffset).toBe(true);
  });

  it('gives one expansion for a name used twice, sorted A to Z without regard to case', () => {
    const defs = [def('beta', '1'), def('Alpha', '2'), def('Gamma', '3')];
    expect(expand('Gamma+beta+BETA+alpha', defs).map((e) => e.name)).toEqual(['Alpha', 'beta', 'Gamma']);
  });

  it('gives no expansion for a name that resolves nowhere', () => {
    expect(expand('Missing+1', [def('Other', '1')])).toEqual([]);
  });

  it('visits a definition once and terminates on a long chain', () => {
    const defs: NameDefinition[] = [];
    for (let i = 0; i < 300; i += 1) defs.push(def(`N${String(i)}x`, i === 299 ? 'NOW()' : `N${String(i + 1)}x+1`));
    expect(only(expand('N0x', defs)).volatile).toEqual(['NOW']);
  });

  it('PR #22 review round 1, should fix 9: a chain of 20,000 names does not overflow the stack', () => {
    const size = 20000;
    const defs: NameDefinition[] = [];
    for (let i = 0; i < size; i += 1) {
      defs.push(def(`N${String(i)}x`, i === size - 1 ? 'NOW()' : `N${String(i + 1)}x+1`));
    }
    const e = only(expand('N0x', defs));
    expect(e.volatile).toEqual(['NOW']);
    expect(e.circular).toBe(false);
  });

  it('PR #22 review round 1, should fix 9: a long chain closed into a ring is circular and ends', () => {
    const size = 20000;
    const defs: NameDefinition[] = [];
    for (let i = 0; i < size; i += 1) defs.push(def(`N${String(i)}x`, `N${String((i + 1) % size)}x+1`));
    expect(only(expand('N0x', defs)).circular).toBe(true);
  });

  it('PR #22 review round 1, should fix 9: each definition is expanded once', () => {
    // Two paths reach Shared. Its function call is read once, not once per path.
    const defs = [
      def('Top', 'L+R'),
      def('L', 'Shared+1'),
      def('R', 'Shared+2'),
      def('Shared', 'Probe()'),
    ];
    let reads = 0;
    const counting = (fn: string): boolean => {
      if (fn === 'PROBE') reads += 1;
      return true;
    };
    expandNames('Top', 'Sheet1', defs, counting);
    expect(reads).toBe(1);
  });

  it('PR #22 review round 1, should fix 10: refused names that differ only in case keep one spelling, in either operand order', () => {
    // Rule: the spelling that sorts first by UTF-16 code units ("TAX" before "Tax").
    // Old form: Top used `North!Tax` and `South!TAX`, two sheet-scope refused names, and the
    // walk listed one spelling, ['TAX'], in either order. New form: a name inside a definition
    // resolves at workbook scope only, so neither sheet-scope name is reached and the list is
    // empty in either order. Why: PR #28 review round 2, blocking 1 (owner decision 2026-11-24).
    // Names that differ only in case in one scope are one definition, so the same-scope case
    // below is the one that stays reachable.
    const north = def('Tax', '1', { scope: 'North', usable: false });
    const south = def('TAX', '1', { scope: 'South', usable: false });
    const forward = [def('Top', 'North!Tax+South!TAX', { scope: 'Sheet1' }), north, south];
    const backward = [def('Top', 'South!TAX+North!Tax', { scope: 'Sheet1' }), south, north];
    expect(only(expand('Top', forward)).unusable).toEqual([]);
    expect(only(expand('Top', backward)).unusable).toEqual([]);
    const sameScopeOrder = [def('Top', 'A1+Tax+TAX'), def('Tax', '1', { usable: false })];
    expect(only(expand('Top', sameScopeOrder)).unusable).toEqual(['Tax']);
  });
});

describe('namesUsedBy (PR #22 review round 1)', () => {
  it('blocking 6: a name used as a range endpoint is a name unless both ends are columns', () => {
    expect(namesUsedBy('A1:Cap')).toEqual([{ name: 'Cap' }]);
    expect(namesUsedBy('Cap:A1')).toEqual([{ name: 'Cap' }]);
    expect(namesUsedBy('$A$1:Cap')).toEqual([{ name: 'Cap' }]);
    expect(namesUsedBy('Cap : A1')).toEqual([{ name: 'Cap' }]);
    expect(namesUsedBy('Sheet2!A1:Cap')).toEqual([{ name: 'Cap' }]);
    expect(namesUsedBy('A1:Rate2024x')).toEqual([{ name: 'Rate2024x' }]);
  });

  it('blocking 6: two column ends are column references, not names', () => {
    expect(namesUsedBy('A:C')).toEqual([]);
    expect(namesUsedBy('$A:$XFD')).toEqual([]);
    expect(namesUsedBy('A : C')).toEqual([]);
    expect(namesUsedBy('Sheet2!A:Sheet2!C')).toEqual([]);
    expect(namesUsedBy('SUM(Cap:Cap)')).toEqual([]);
  });

  it('blocking 6: a column letter beside a range end that is a name is itself read as a name', () => {
    expect(namesUsedBy('A:Total')).toEqual([{ name: 'A' }, { name: 'Total' }]);
    expect(namesUsedBy('Total:A')).toEqual([{ name: 'Total' }, { name: 'A' }]);
  });

  it('blocking 6: a sheet range qualifier is not a name', () => {
    expect(namesUsedBy('Jan:Dec!A1+Rate')).toEqual([{ name: 'Rate' }]);
  });

  it('blocking 7: a name after an external link is not a name of this workbook', () => {
    expect(namesUsedBy('[1]!BudgetRate')).toEqual([]);
    expect(namesUsedBy("'[1]Sheet'!Name")).toEqual([]);
    expect(namesUsedBy('[2]Sheet1!Name+Rate')).toEqual([{ name: 'Rate' }]);
    expect(namesUsedBy("'[12]My Sheet'!Name*Local")).toEqual([{ name: 'Local' }]);
    expect(namesUsedBy('[1]Jan:Dec!Name')).toEqual([]);
  });

  it('blocking 7: a local name of the same spelling is not reached through the link', () => {
    const defs = [def('BudgetRate', 'NOW()')];
    expect(expand('[1]!BudgetRate', defs)).toEqual([]);
    expect(expand("'[1]Sheet'!BudgetRate", defs)).toEqual([]);
    expect(expand('BudgetRate', defs)).toHaveLength(1);
  });

  it('blocking 5 (names): a digit-leading sheet qualifier is read as one sheet', () => {
    expect(namesUsedBy('2025Q1!Rate')).toEqual([{ name: 'Rate', sheet: '2025Q1' }]);
  });

  it('nit 15: absolute row references are not names', () => {
    expect(namesUsedBy('$1:$2')).toEqual([]);
    expect(namesUsedBy('SUM($1:$2)+Rate')).toEqual([{ name: 'Rate' }]);
  });
});

describe('namesUsedBy and expandNames (PR #22 review round 2)', () => {
  const INDEXED = 'INDEX(Data!$B$1:$B$99,10)';

  it('PR #22 review round 2, blocking 1: a short name before a colon and a call is a name', () => {
    expect(namesUsedBy('Cap:IF(E1,B20,B30)')).toEqual([{ name: 'Cap' }]);
    expect(namesUsedBy('Cap : IF(E1,B20,B30)')).toEqual([{ name: 'Cap' }]);
    expect(namesUsedBy('Cap:Cap2(1)')).toEqual([{ name: 'Cap' }]);
    expect(namesUsedBy('A:C')).toEqual([]);
    const e = only(expand('Cap:IF(E1,B20,B30)', [def('Cap', INDEXED)]));
    expect(e).toMatchObject({ name: 'Cap', indexOrOffset: true });
  });

  it('PR #22 review round 2, blocking 2: two named endpoints around a qualified name', () => {
    expect(namesUsedBy('FirstRow:Limits!LastRow')).toEqual([
      { name: 'FirstRow' },
      { name: 'LastRow', sheet: 'Limits' },
    ]);
    const defs = [def('FirstRow', INDEXED), def('LastRow', INDEXED, { scope: 'Limits' })];
    expect(expand('FirstRow:Limits!LastRow', defs).map((e) => e.name)).toEqual(['FirstRow', 'LastRow']);
    expect(expand('FirstRow:Limits!LastRow', [def('FirstRow', INDEXED)])).toHaveLength(1);
  });

  it('PR #22 review round 2, blocking 2: a sheet range with a split sheet name emits no name', () => {
    expect(namesUsedBy('SUM(Jan:2025Q4!B4)')).toEqual([]);
    expect(namesUsedBy('Jan:Dec!A1')).toEqual([]);
    expect(namesUsedBy("'Jan':'Dec'!A1")).toEqual([]);
    // Changed in round 3, blocking 3: an unquoted first part before a quoted sheet is a name.
    expect(namesUsedBy("Jan:'Dec Plan'!B4")).toEqual([{ name: 'Jan' }]);
    expect(namesUsedBy("'Jan Plan':Dec!B4")).toEqual([]);
    expect(namesUsedBy('Jan:Dec!A:C')).toEqual([]);
    expect(namesUsedBy('Jan:Dec!1:2')).toEqual([]);
    expect(namesUsedBy('SUM(Jan:2025Q4!B4)+Rate')).toEqual([{ name: 'Rate' }]);
    expect(expand('SUM(Jan:2025Q4!B4)', [def('Jan', 'NOW()')])).toEqual([]);
  });

  it('PR #22 review round 2, blocking 3: a dotted, digit-leading sheet name is one sheet', () => {
    expect(namesUsedBy('2025.01.Plan!Rate')).toEqual([{ name: 'Rate', sheet: '2025.01.Plan' }]);
    expect(namesUsedBy('2025.01.Plan!B4+Rate')).toEqual([{ name: 'Rate' }]);
    expect(namesUsedBy('[1]2025.01.Plan!BudgetRate')).toEqual([]);
    expect(namesUsedBy('[1]2025.01.Plan!BudgetRate+Local')).toEqual([{ name: 'Local' }]);
    expect(expand('[1]2025.01.Plan!BudgetRate', [def('BudgetRate', 'NOW()')])).toEqual([]);
  });

  it('PR #22 review round 2, blocking 5: a table header with a year is not a link', () => {
    expect(namesUsedBy('Sales[2025]:Limits!Cutoff')).toEqual([
      { name: 'Sales' },
      { name: 'Cutoff', sheet: 'Limits' },
    ]);
    const e = only(expand('Sales[2025]:Limits!Cutoff', [def('Cutoff', INDEXED, { scope: 'Limits' })]));
    expect(e).toMatchObject({ name: 'Cutoff', indexOrOffset: true });
  });

  it('PR #22 review round 2, blocking 5: link prefixes in each written form emit no name', () => {
    expect(namesUsedBy('[1]!Rate')).toEqual([]);
    expect(namesUsedBy('[1]Sheet1!Rate')).toEqual([]);
    expect(namesUsedBy("'[1]Sheet'!Rate")).toEqual([]);
    expect(namesUsedBy("[2]Jan:'Dec Plan'!Rate")).toEqual([]);
    expect(namesUsedBy("'[2]Jan Plan':'Dec Plan'!Rate")).toEqual([]);
    expect(namesUsedBy('A1:[1]Sheet1!Rate')).toEqual([]);
    expect(namesUsedBy('Table1[1]+Rate')).toEqual([{ name: 'Table1' }, { name: 'Rate' }]);
  });

  it('PR #22 review round 2, should fix 7: an earlier refused definition does not hide a later one that loaded', () => {
    // Rule: among definitions with the same scope and name (letter case ignored), a use resolves to
    // the first one that loaded, as the engine holds that one (a later duplicate is refused as
    // already taken only when an earlier one loaded). When none loaded, the first one is used.
    const refusedFirst = [def('Threshold', 'S1!A1', { usable: false }), def('THRESHOLD', 'NOW()')];
    expect(only(expand('Threshold', refusedFirst))).toMatchObject({ ownUnusable: false, volatile: ['NOW'] });
    expect(resolveName({ name: 'threshold' }, null, refusedFirst)?.text).toBe('NOW()');
    const loadedFirst = [def('Threshold', '1'), def('THRESHOLD', 'NOW()')];
    expect(only(expand('Threshold', loadedFirst)).volatile).toEqual([]);
    const bothRefused = [def('Threshold', '1', { usable: false }), def('THRESHOLD', 'NOW()', { usable: false })];
    expect(only(expand('Threshold', bothRefused))).toMatchObject({ name: 'Threshold', ownUnusable: true });
    const viaOther = [def('Top', 'Threshold+1'), ...refusedFirst];
    expect(only(expand('Top', viaOther))).toMatchObject({ unusable: [], volatile: ['NOW'] });
    const sheetScoped = [
      def('Cap', '1', { scope: 'Sheet1', usable: false }),
      def('CAP', 'TODAY()', { scope: 'sheet1' }),
    ];
    expect(only(expand('Cap', sheetScoped)).volatile).toEqual(['TODAY']);
  });
});

describe('names (PR #22 review round 3)', () => {
  it('PR #22 review round 3, blocking 1: [0]! names the workbook-scope name, even past a sheet-scope one', () => {
    expect(namesUsedBy('[0]!AsOfDate')).toEqual([{ name: 'AsOfDate', workbookScope: true }]);
    expect(namesUsedBy('[1]!AsOfDate')).toEqual([]);
    // The same name written both ways is two uses.
    expect(namesUsedBy('AsOfDate+[0]!AsOfDate')).toEqual([
      { name: 'AsOfDate' },
      { name: 'AsOfDate', workbookScope: true },
    ]);
    // `[0]Sheet1!Rate` is an ordinary sheet-qualified name.
    expect(namesUsedBy('[0]Sheet1!Rate')).toEqual([{ name: 'Rate', sheet: 'Sheet1' }]);

    const defs = [def('AsOfDate', 'TODAY()'), def('AsOfDate', '1', { scope: 'Sheet1' })];
    expect(only(expand('[0]!AsOfDate', defs)).volatile).toEqual(['TODAY']);
    expect(only(expand('AsOfDate', defs)).volatile).toEqual([]);
    expect(expand('[1]!AsOfDate', defs)).toEqual([]);
    expect(resolveName({ name: 'AsOfDate', workbookScope: true }, 'Sheet1', defs)?.text).toBe('TODAY()');
    // With only a sheet-scope definition, `[0]!` finds nothing.
    expect(expand('[0]!AsOfDate', [defs[1] as NameDefinition])).toEqual([]);
  });

  it('PR #22 review round 3, blocking 3: an unquoted name before a quoted sheet is read as a name', () => {
    expect(namesUsedBy("FirstTier:'Rate Card'!$B$50")).toEqual([{ name: 'FirstTier' }]);
    expect(only(expand("FirstTier:'Rate Card'!$B$50", [def('FirstTier', 'INDEX(Rate!A:A,1)')])).indexOrOffset).toBe(
      true,
    );
  });

  it('PR #22 review round 3, should fix 2: the reference walk picks the same duplicate as production', () => {
    interface Spec {
      name: string;
      usable: boolean;
      func: string;
    }
    const check = (specs: Spec[], expectedName: string, expectedOwnUnusable: boolean): void => {
      const defs = specs.map((s) => def(s.name, `${s.func}()`, { usable: s.usable }));
      const refDefs = specs.map((s) => ({
        name: s.name,
        scope: null,
        usable: s.usable,
        refs: [],
        funcs: [s.func],
      }));
      const production = expand('Rate', defs);
      const reference = referenceExpansions(refDefs, [{ name: 'Rate' }], 'Sheet1', isSupported);
      expect(reference).toEqual(production);
      expect(only(production).name).toBe(expectedName);
      expect(only(production).ownUnusable).toBe(expectedOwnUnusable);
    };
    // A refused definition first, a loaded one after it: the loaded one stands.
    check([{ name: 'Rate', usable: false, func: 'RAND' }, { name: 'RATE', usable: true, func: 'NOW' }], 'RATE', false);
    // Both loaded: the first stands. None loaded: the first stands, as an unusable name.
    check([{ name: 'Rate', usable: true, func: 'RAND' }, { name: 'RATE', usable: true, func: 'NOW' }], 'Rate', false);
    check([{ name: 'Rate', usable: false, func: 'RAND' }, { name: 'RATE', usable: false, func: 'NOW' }], 'Rate', true);
  });
});

describe('PR #28 review round 2, blocking 1', () => {
  // HyperFormula 3.5.0 reads a name inside a name's definition at workbook scope (=PayRate on S
  // is 20, see hyperformulaFacts.test.ts), while a name written in a cell stays local first.
  const defs = (workbookBase: string): NameDefinition[] => [
    def('BaseRate', workbookBase),
    def('BaseRate', '1', { scope: 'S' }),
    def('PayRate', 'BaseRate*2', { scope: 'S' }),
  ];
  const baseUse = { name: 'BaseRate' };

  it('a name used inside a definition resolves at workbook scope; a name used in a cell stays local first', () => {
    const all = defs('10');
    expect(resolveInDefinition(baseUse, indexDefinitions(all))?.text).toBe('10');
    expect(resolveName(baseUse, 'S', all)?.text).toBe('1');
  });

  it('with a workbook BaseRate of RAND(), the walk of =PayRate on S reports the volatile call', () => {
    const [expansion] = expandNames('PayRate', 'S', defs('RAND()'), isSupported);
    expect(expansion?.volatile).toEqual(['RAND']);
  });

  it('a workbook BaseRate that is unsupported is reported through a sheet-local PayRate', () => {
    const [expansion] = expandNames('PayRate', 'S', defs('LOOKUP(1,A1:A2)'), isSupported);
    expect(expansion?.unsupported).toEqual(['LOOKUP']);
  });

  it('the walk resolution implies the value the engine computes for =PayRate (20)', () => {
    const all = defs('10');
    const model: WorkbookModel = {
      fileName: 'x.xlsx',
      date1904: false,
      sheets: [{ name: 'S', visibility: 'visible', cells: [{ address: 'A1', kind: 'formula', formula: 'PayRate' }] }],
      names: all.map((d) => ({ name: d.name, scope: d.scope, reference: d.text })),
      externalLinks: [],
    };
    const loaded = loadWorkbook(model);
    const engineValue = loaded.engine.cellValue({ sheet: 0, row: 0, col: 0 });
    loaded.engine.destroy();
    const resolved = resolveInDefinition(baseUse, indexDefinitions(all));
    const impliedValue = Number(resolved?.text) * 2;
    expect(engineValue).toBe(20);
    expect(impliedValue).toBe(engineValue);
  });
});
