import { describe, expect, it } from 'vitest';
import { findFunctionCalls } from './calls';
import type { NameDefinition } from './names';
import { isOneCellLookup, tableShape, type TableShape } from './tableShape';
import { tokenizeFormula } from './tokenize';

function def(name: string, text: string, extra: Partial<NameDefinition> = {}): NameDefinition {
  return { name, scope: null, text, usable: true, ...extra };
}

function shape(text: string, defs: NameDefinition[] = []): TableShape {
  return tableShape(text, 'Sheet1', defs);
}

describe('tableShape: one cell', () => {
  it.each([
    'A1:A1',
    'A1',
    '$A$1',
    'a1',
    'Sheet2!A1',
    "'My Sheet'!$B$2",
    '$A$1:a1',
    'Sheet2!$B$2:B2',
    '  A1  ',
  ])('%s is oneCell', (text) => {
    expect(shape(text)).toBe('oneCell');
  });

  // PR #32 review round 1, blocking 1: formula text may pad the row with zeros, and HyperFormula
  // reads `H01` as `H1`, so the table is one cell (9.12).
  it.each(['H01', '$H$001', 'H01:H1', 'Sheet2!H0001', 'H01:$H$01'])('%s, a row with leading zeros, is oneCell', (text) => {
    expect(shape(text)).toBe('oneCell');
  });

  // PR #32 review round 2, blocking: only the second corner is qualified.
  it.each(['H01:Sheet1!$H$1', '$H$01:Sheet1!H1'])('%s, a padded first corner, is oneCell', (text) => {
    expect(shape(text)).toBe('oneCell');
  });

  it('a name whose definition pads the row is a name for one cell', () => {
    expect(shape('Pad', [def('Pad', 'Sheet1!$H$01')])).toBe('oneCell');
  });

  it.each(['H0', 'H00', 'H01:H2'])('%s is not oneCell', (text) => {
    expect(shape(text)).not.toBe('oneCell');
  });

  it('reads a name for one cell', () => {
    expect(shape('OneCell', [def('OneCell', 'Sheet1!$A$1:$A$1')])).toBe('oneCell');
  });

  it('follows a chain of names to one cell', () => {
    const defs = [def('ChainA', 'ChainB'), def('ChainB', 'Data!$C$3')];
    expect(shape('ChainA', defs)).toBe('oneCell');
  });

  it('does not mark a circular chain', () => {
    const defs = [def('P', 'Q'), def('Q', 'P')];
    expect(shape('P', defs)).toBe('other');
  });

  it('does not follow a refused name', () => {
    expect(shape('Gone', [def('Gone', 'A1', { usable: false })])).toBe('other');
  });

  it('resolves the next name inside a definition at workbook scope, not on the definition sheet', () => {
    // Old form: the next name was read in the scope of each definition, so Top (Sheet1) reached
    // the Sheet1 Inner (B2) and the expectation was 'oneCell'. New form: a name inside a
    // definition resolves at workbook scope, so Top reaches the workbook Inner (A1:B2) and the
    // expectation is 'other'. Why: HyperFormula 3.5.0 reads names inside a definition at
    // workbook scope (PR #28 review round 2, blocking 1, owner decision 2026-11-24).
    // Round 5, should fix: the definitions are now ones the engine loads (sheet-qualified absolute
    // references; it refuses a relative `B2` or `A1:B2`, 9.10), and the reverse case is added.
    const defs = [
      def('Top', 'Inner', { scope: 'Sheet1' }),
      def('Inner', 'Sheet1!$B$2', { scope: 'Sheet1' }),
      def('Inner', 'Sheet1!$A$1:$B$2'),
    ];
    expect(shape('Top', defs)).toBe('other');
  });

  it('reverse: when the workbook definition is one cell and the sheet-local one is a block, following the workbook definition gives oneCell', () => {
    // A reader that stopped at the sheet-local alias, or read Inner locally, would give 'other'.
    const defs = [
      def('Top', 'Inner', { scope: 'Sheet1' }),
      def('Inner', 'Sheet1!$A$1:$B$2', { scope: 'Sheet1' }),
      def('Inner', 'Sheet1!$B$2'),
    ];
    expect(shape('Top', defs)).toBe('oneCell');
  });
});

describe('tableShape: INDEX and OFFSET', () => {
  it.each([
    'INDEX(A1:C3,1,1)',
    'OFFSET(A1,0,0,1,1)',
    'OFFSET(A1,0,0,3,1)',
    'index (A1:C3,1,1)',
    '_xlfn.INDEX(A1:C3,1,1)',
    'A1:INDEX(A1:A5,3)',
    'INDEX(A:A,1):INDEX(A:A,5)',
    'OFFSET(A1,0,0,3,1):A5',
    'A1:OFFSET(A1,2,0)',
    'IF(x,INDEX(A1:C3,1,1),A1)',
    'N(OFFSET(A1,0,0,1,1))',
    'INDEX(A1:C3,1,1)+0',
  ])('%s is containsIndexOrOffset', (text) => {
    expect(shape(text)).toBe('containsIndexOrOffset');
  });

  it('marks a name defined as an INDEX or OFFSET call', () => {
    expect(shape('Idx', [def('Idx', 'INDEX(A1:C3,1,1)')])).toBe('containsIndexOrOffset');
    expect(shape('Off', [def('Off', 'OFFSET(A1,0,0,3,1)')])).toBe('containsIndexOrOffset');
  });

  it('marks a name used inside the argument', () => {
    const defs = [def('Idx', 'INDEX(A1:C3,1,1)')];
    expect(shape('IF(x,Idx,A1)', defs)).toBe('containsIndexOrOffset');
    expect(shape('Idx+0', defs)).toBe('containsIndexOrOffset');
  });

  it('marks a name whose chain ends in such a call', () => {
    const defs = [def('A', 'B'), def('B', 'OFFSET(A1,0,0,1,1)')];
    expect(shape('A', defs)).toBe('containsIndexOrOffset');
  });

  it('marks a call hidden inside a longer definition', () => {
    expect(shape('Wrap', [def('Wrap', 'IF(TRUE,INDEX(A1:B2,1,1),A1)')])).toBe('containsIndexOrOffset');
  });

  it('does not mark a refused name whose stored text has an OFFSET call', () => {
    expect(shape('Bad', [def('Bad', 'OFFSET(A1,0,0,1,1)', { usable: false })])).toBe('other');
  });

  it('ignores a circular chain even when a definition holds the call', () => {
    const defs = [def('P', 'Q'), def('Q', 'P+OFFSET(A1,0,0,1,1)')];
    expect(shape('P', defs)).toBe('other');
  });

  it('does not read INDEX( inside a string, or a name called Index with no parenthesis', () => {
    expect(shape('"INDEX(A1)"')).toBe('other');
    expect(shape("'INDEX(x)'!A1:B2")).toBe('other');
    expect(shape('Index', [def('Index', 'Sheet1!$A$1:$B$2')])).toBe('other');
  });
});

describe('tableShape: other', () => {
  it.each(['A1:B1', 'A1:A3', 'A:A', '1:1', 'Sheet1!$A$1:$B$2', '7', 'IF(TRUE,A1,A1)', '(A1)', '[1]Sheet1!A1', 'A1 A1'])(
    '%s is other',
    (text) => {
      expect(shape(text)).toBe('other');
    },
  );

  it('does not mark a name for several cells, a literal, or an expression', () => {
    const defs = [def('Block', 'Sheet1!$A$1:$B$2'), def('Seven', '7'), def('Rate', 'Sheet1!$A$1*2')];
    expect(shape('Block', defs)).toBe('other');
    expect(shape('Seven', defs)).toBe('other');
    expect(shape('Rate*2', defs)).toBe('other');
    expect(shape('Rate', defs)).toBe('other');
  });

  it('does not mark an unknown name', () => {
    expect(shape('Nope')).toBe('other');
  });

  it('does not mark an empty argument', () => {
    expect(shape('')).toBe('other');
  });
});

describe('tableShape (PR #22 review round 1)', () => {
  it.each([
    "'[1]Sales Plan'!A1",
    "'[12]Sales Plan'!A1:A1",
    '[1]Sheet1!A1',
    '[1]!A1',
    "'Jan:Dec'!A1",
    'Jan:Dec!A1',
    "'Jan':'Dec'!A1",
    "'Jan:Dec'!A1:A1",
  ])('blocking 4: %s is other, not a one-cell table', (text) => {
    expect(shape(text)).toBe('other');
  });

  it('blocking 4: a cell with an external-reference table gets no oneCellLookup', () => {
    const call = findFunctionCalls(tokenizeFormula("VLOOKUP(D1,'[1]Sales Plan'!A1,1,0)"))[0];
    if (call === undefined) throw new Error('no call');
    expect(isOneCellLookup(call, 'Sheet1', [])).toBe(false);
  });

  it.each([
    '2025Q1!B4',
    '2025Q1!$B$4:B4',
    '1Q!A1',
    "'2025Q1'!B4",
    'A1 : A1',
    'A1: A1',
    'A1 :A1',
    '  $A$1 \t:\t $a$1 ',
    'Data!A1:Data!A1',
    "Data!A1:'Data'!A1",
    "'My Sheet'!A1:'My Sheet'!$A$1",
    'data!A1:DATA!A1',
    '2025Q1!B4:2025Q1!B4',
    'Data!A1 : Data!A1',
    'Data!A1:A1',
  ])('blocking 5: %s is oneCell', (text) => {
    expect(shape(text)).toBe('oneCell');
  });

  it.each(['Data!A1:Other!A1', 'Data!A1:Data!A2', 'A1:Data!A1', '2025Q1!B4:2025Q2!B4', 'A1 B1', 'A1 : B1'])(
    'blocking 5: %s is other (different qualifier, different cell or no range operator)',
    (text) => {
      expect(shape(text)).toBe('other');
    },
  );

  it('blocking 5: a digit-leading qualifier works for a name and for a chain', () => {
    const defs = [def('Cap', '2025Q1!B4'), def('Outer', '2025Q1!Cap'), def('Wide', '2025Q1!B4:C5')];
    expect(shape('Cap', defs)).toBe('oneCell');
    expect(shape('Outer', defs)).toBe('oneCell');
    expect(shape('Wide', defs)).toBe('other');
  });

  it('blocking 7 (table): a name after an external link is not resolved here', () => {
    const defs = [def('BudgetRate', 'INDEX(A1:A5,2)')];
    expect(shape('[1]!BudgetRate', defs)).toBe('other');
    expect(shape("'[1]Sheet'!BudgetRate", defs)).toBe('other');
    expect(shape('BudgetRate', defs)).toBe('containsIndexOrOffset');
  });

  it('blocking 6 (table): a name used as a range end that holds INDEX is found', () => {
    const defs = [def('Cap', 'INDEX(Data!$B$1:$B$99,10)')];
    expect(shape('A1:Cap', defs)).toBe('containsIndexOrOffset');
    expect(shape('Cap:A1', defs)).toBe('containsIndexOrOffset');
  });

  it.each(['A$$1', '$$A1', 'A1$', '$A$$1', 'A$1$', '$A:$A'])('should fix 13: %s is not one cell', (text) => {
    expect(shape(text)).toBe('other');
  });

  it('should fix 13: legal dollar placements are still one cell', () => {
    for (const text of ['A1', '$A1', 'A$1', '$A$1', '$A$1:A$1']) expect(shape(text)).toBe('oneCell');
  });
});

describe('isOneCellLookup', () => {
  function firstCall(formula: string): ReturnType<typeof findFunctionCalls>[number] {
    const call = findFunctionCalls(tokenizeFormula(formula))[0];
    if (call === undefined) throw new Error('no call');
    return call;
  }

  it('marks VLOOKUP and HLOOKUP over a one-cell table, whatever the other arguments are', () => {
    expect(isOneCellLookup(firstCall('VLOOKUP(5,A1:A1,1,FALSE)'), 'Sheet1', [])).toBe(true);
    expect(isOneCellLookup(firstCall('HLOOKUP(5,$A$1,1)'), 'Sheet1', [])).toBe(true);
    expect(isOneCellLookup(firstCall('VLOOKUP(,A1,)'), 'Sheet1', [])).toBe(true);
  });

  it('marks a table with an INDEX or OFFSET call', () => {
    expect(isOneCellLookup(firstCall('VLOOKUP(5,OFFSET(A1,0,0,3,1),1)'), 'Sheet1', [])).toBe(true);
  });

  it('does not mark a larger table, an empty table slot or a missing one', () => {
    expect(isOneCellLookup(firstCall('VLOOKUP(5,A1:B3,2,FALSE)'), 'Sheet1', [])).toBe(false);
    expect(isOneCellLookup(firstCall('VLOOKUP(5,,2)'), 'Sheet1', [])).toBe(false);
    expect(isOneCellLookup(firstCall('VLOOKUP(5)'), 'Sheet1', [])).toBe(false);
  });

  it('never marks LOOKUP, MATCH or XLOOKUP', () => {
    expect(isOneCellLookup(firstCall('MATCH(5,A1:A1,0)'), 'Sheet1', [])).toBe(false);
    expect(isOneCellLookup(firstCall('XLOOKUP(5,A1:A1,A1:A1)'), 'Sheet1', [])).toBe(false);
    expect(isOneCellLookup(firstCall('LOOKUP(5,A1:A1)'), 'Sheet1', [])).toBe(false);
    expect(isOneCellLookup(firstCall('MATCH(5,OFFSET(A1,0,0,1,1),0)'), 'Sheet1', [])).toBe(false);
  });
});

describe('tableShape (PR #22 review round 2)', () => {
  const INDEXED = 'INDEX(Data!$B$1:$B$99,10)';

  function shapeOn(sheet: string, text: string, defs: NameDefinition[] = []): TableShape {
    return tableShape(text, sheet, defs);
  }

  it('PR #22 review round 2, blocking 1: Cap:IF(...) keeps the mark of a name defined with INDEX', () => {
    const defs = [def('Cap', INDEXED)];
    expect(shape('Cap:IF(E1,B20,B30)', defs)).toBe('containsIndexOrOffset');
    const call = findFunctionCalls(tokenizeFormula('VLOOKUP(D1,Cap:IF(E1,B20,B30),1,0)'))[0];
    if (call === undefined) throw new Error('no call');
    expect(isOneCellLookup(call, 'Sheet1', defs)).toBe(true);
  });

  it('PR #22 review round 2, blocking 2: named endpoints around a qualified name are found', () => {
    expect(shape('FirstRow:Limits!LastRow', [def('FirstRow', INDEXED)])).toBe('containsIndexOrOffset');
    expect(shape('FirstRow:Limits!LastRow', [def('LastRow', INDEXED, { scope: 'Limits' })])).toBe(
      'containsIndexOrOffset',
    );
    expect(shape('FirstRow:Limits!LastRow', [def('LastRow', '1')])).toBe('other');
  });

  it('PR #22 review round 2, blocking 2: a sheet range is other, and its sheet names are not uses', () => {
    const defs = [def('Jan', INDEXED), def('Dec', INDEXED)];
    expect(shape('Jan:2025Q4!B4', defs)).toBe('other');
    expect(shape('Jan:Dec!B4', defs)).toBe('other');
    expect(shape('Jan:2025Q4!B4:B4', defs)).toBe('other');
  });

  it.each([
    '2025.01.Plan!B4',
    "'2025.01.Plan'!B4",
    '2025.01.Plan!B4:2025.01.Plan!B4',
    '2025.01.Plan!B4:B4',
    '2025.01.Plan!$B$4 : 2025.01.Plan!b4',
  ])('PR #22 review round 2, blocking 3: %s is oneCell', (text) => {
    expect(shape(text)).toBe('oneCell');
  });

  it('PR #22 review round 2, blocking 3: a dotted sheet name in a link and a different dotted sheet', () => {
    expect(shape('[1]2025.01.Plan!BudgetRate', [def('BudgetRate', INDEXED)])).toBe('other');
    expect(shape('[1]2025.01.Plan!B4')).toBe('other');
    expect(shape('2025.01.Plan!B4:2025.02.Plan!B4')).toBe('other');
    expect(shape('2025.01.Plan!B4:B5')).toBe('other');
  });

  it('PR #22 review round 2, blocking 4: an unqualified corner means the formula sheet', () => {
    expect(shapeOn('Sales Plan', "$A$1 : 'Sales Plan'!$A$1")).toBe('oneCell');
    expect(shapeOn('Sales Plan', "$A$1:'Sales Plan'!$A$1")).toBe('oneCell');
    expect(shapeOn('Sales Plan', "A1:'Sales Plan'!a1")).toBe('oneCell');
    expect(shapeOn('sales plan', "A1 : 'SALES PLAN'!A1")).toBe('oneCell');
    expect(shapeOn('Sheet1', "$A$1 : 'Sales Plan'!$A$1")).toBe('other');
    expect(shapeOn('Sales Plan', "$A$1 : 'Sales Plan'!$A$2")).toBe('other');
    expect(shapeOn('Sales Plan', "$A$1 : 'Other'!$A$1")).toBe('other');
    // A qualified first corner gives its sheet to a second corner with none.
    expect(shapeOn('Sheet1', "'Sales Plan'!A1:A1")).toBe('oneCell');
  });

  it('PR #22 review round 2, blocking 5: a numeric table header does not hide a named endpoint', () => {
    expect(shape('Sales[2025]:Limits!Cutoff', [def('Cutoff', INDEXED, { scope: 'Limits' })])).toBe(
      'containsIndexOrOffset',
    );
    expect(shape('Sales[2025]:Limits!Cutoff', [def('Cutoff', '1', { scope: 'Limits' })])).toBe('other');
  });

  it('PR #22 review round 3, blocking 3: a named start before a quoted sheet keeps the lookup mark', () => {
    expect(shape("FirstTier:'Rate Card'!$B$50", [def('FirstTier', INDEXED, { scope: null })])).toBe(
      'containsIndexOrOffset',
    );
    expect(shape("FirstTier:'Rate Card'!$B$50", [def('FirstTier', '1')])).toBe('other');
  });

  it('PR #22 review round 2, should fix 6: a chain of 20,000 aliases reads the definition list at most three times', () => {
    const size = 20000;
    const defs: NameDefinition[] = [];
    for (let i = 0; i < size; i += 1) {
      defs.push(def(`Alias${String(i)}`, i === size - 1 ? 'Sheet1!$A$1' : `Alias${String(i + 1)}`));
    }
    // Every read of the whole list goes through its iterator, so each index build is counted. The
    // proxy stops a rebuild at every hop early, so the test fails fast instead of running for minutes.
    let builds = 0;
    const counted = new Proxy(defs, {
      get(target, key, receiver): unknown {
        if (key === Symbol.iterator) {
          builds += 1;
          if (builds > 10) throw new Error('definition index rebuilt more than ten times');
        }
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    expect(tableShape('Alias0', 'Sheet1', counted)).toBe('oneCell');
    expect(builds).toBeLessThanOrEqual(3);
  });
});
