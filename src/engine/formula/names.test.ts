import { describe, expect, it } from 'vitest';
import {
  expandNames,
  namesUsedBy,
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
      def('E', 'D+1'),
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

  it('lets a sheet-scope definition see its own sheet first and then workbook scope', () => {
    const defs = [
      def('Top', 'Inner+Outer', { scope: 'Sheet1' }),
      def('Inner', 'LOOKUP(1,A1:A2)', { scope: 'Sheet1' }),
      def('Outer', 'RAND()'),
    ];
    expect(only(expand('Top', defs))).toMatchObject({ unsupported: ['LOOKUP'], volatile: ['RAND'] });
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
});
