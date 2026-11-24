import { describe, expect, it } from 'vitest';
import type { CannotTestReason } from '../../model/findings';
import type { ExternalLinkModel } from '../../model/workbook';
import type { LookupArg } from '../lookup/classify';
import type { NameDefinition } from './names';
import {
  ALWAYS_UNSUPPORTED,
  collectOwnReasons,
  type OwnReasonsContext,
  type OwnReasonsFormula,
} from './ownReasons';

const SUPPORTED: ReadonlySet<string> = new Set([
  'SUM',
  'IF',
  'IFERROR',
  'NOW',
  'RAND',
  'RANDBETWEEN',
  'TODAY',
  'MATCH',
  'VLOOKUP',
  'HLOOKUP',
  'INDEX',
  'OFFSET',
  'XLOOKUP',
  'LOOKUP', // registered here on purpose: ALWAYS_UNSUPPORTED must still win (9.1)
]);

function def(name: string, text: string, usable = true, scope: string | null = null): NameDefinition {
  return { name, scope, text, usable };
}

function run(
  text: string,
  overrides: Partial<OwnReasonsContext> = {},
  formula: Partial<OwnReasonsFormula> = {},
): CannotTestReason[] {
  const context: OwnReasonsContext = {
    sheet: 'Sheet1',
    isSupported: (n) => SUPPORTED.has(n),
    names: [],
    links: [],
    evaluateArg: () => ({ type: 'number', value: 1 }),
    ...overrides,
  };
  return collectOwnReasons({ text, isArray: false, isParsable: true, ...formula }, context);
}

const types = (reasons: CannotTestReason[]): string[] => reasons.map((r) => r.type);

describe('collectOwnReasons', () => {
  it('gives no reason to a plain supported formula', () => {
    expect(run('SUM(A1:A3)+IF(B1>0,1,2)')).toEqual([]);
  });

  it('puts NOW and RAND together in one volatile mark, A to Z', () => {
    expect(run('RAND()+NOW()')).toEqual([{ type: 'volatile', functions: ['NOW', 'RAND'] }]);
  });

  it('finds a volatile function in any case, at any depth, inside IFERROR and with a prefix', () => {
    expect(run('IFERROR(IF(1,now()),0)')).toEqual([{ type: 'volatile', functions: ['NOW'] }]);
    expect(run('_xlfn.RANDBETWEEN(1,2)')).toEqual([{ type: 'volatile', functions: ['RANDBETWEEN'] }]);
  });

  it('never marks OFFSET as volatile', () => {
    expect(run('SUM(OFFSET(A1,1,0))')).toEqual([]);
  });

  it('marks INDIRECT as unsupported and never as volatile', () => {
    expect(run('INDIRECT("A1")')).toEqual([{ type: 'unsupportedFunction', functions: ['INDIRECT'] }]);
  });

  it('ignores function names inside strings and quoted sheet names', () => {
    expect(run('IF(1,"NOW()","RANK(1)")')).toEqual([]);
    expect(run("'NOW()'!A1+1")).toEqual([]);
  });

  it('marks an array formula and a cell in its range (no text of its own)', () => {
    expect(types(run('SUM(A1:A2)', {}, { isArray: true }))).toEqual(['arrayFormula']);
    expect(types(run('', {}, { isArray: true }))).toEqual(['arrayFormula']);
  });

  it('marks a formula the engine cannot parse, still scanning its text', () => {
    expect(run('Table1[[#This Row],[Qty]]*2', {}, { isParsable: false })).toEqual([{ type: 'unparsable' }]);
    expect(types(run('NOW()+Table1[Qty]', {}, { isParsable: false }))).toEqual(['unparsable', 'volatile']);
  });

  it('always treats LOOKUP as unsupported, even when the engine registers it', () => {
    expect(ALWAYS_UNSUPPORTED).toContain('LOOKUP');
    expect(run('LOOKUP(1,A1:A3)')).toEqual([{ type: 'unsupportedFunction', functions: ['LOOKUP'] }]);
  });

  it('marks LOOKUP inside IFERROR even though the result would be a number', () => {
    expect(run('IFERROR(LOOKUP(1,A1:A3,B1:B3),0)')).toEqual([
      { type: 'unsupportedFunction', functions: ['LOOKUP'] },
    ]);
  });

  it('lists every unsupported function once, A to Z, and strips prefixes', () => {
    expect(run('rank(1,A1)+_xlfn.LOOKUP(1,A1)+RANK(2,A1)+_xlfn.AAA(1)')).toEqual([
      { type: 'unsupportedFunction', functions: ['AAA', 'LOOKUP', 'RANK'] },
    ]);
  });

  it('marks an unusable name used directly', () => {
    expect(run('Rate*2', { names: [def('Rate', '#ERROR!', false)] })).toEqual([
      { type: 'unusableName', name: 'Rate' },
    ]);
  });

  it('marks a name that reaches an unusable name', () => {
    const names = [def('Rate', 'Tax+1'), def('Tax', 'x', false)];
    expect(run('Rate', { names })).toEqual([{ type: 'unusableViaName', name: 'Rate', unusable: ['Tax'] }]);
  });

  it('marks a circular name and keeps the other marks the walk found', () => {
    const names = [def('A', 'B+NOW()'), def('B', 'A+LOOKUP(1,A1)')];
    expect(run('A', { names })).toEqual([
      { type: 'unsupportedViaName', name: 'A', functions: ['LOOKUP'] },
      { type: 'circularName', name: 'A' },
      { type: 'volatileViaName', name: 'A', functions: ['NOW'] },
    ]);
  });

  it('marks unsupported and volatile functions reached through a name, also inside IFERROR', () => {
    const names = [def('Stamp', 'NOW()'), def('Pick', 'RANK(1,A1)')];
    expect(run('IFERROR(Stamp,0)+Pick', { names })).toEqual([
      { type: 'unsupportedViaName', name: 'Pick', functions: ['RANK'] },
      { type: 'volatileViaName', name: 'Stamp', functions: ['NOW'] },
    ]);
  });

  it('sorts marks that name a defined name A to Z without regard to letter case', () => {
    const names = [def('beta', 'NOW()'), def('Alpha', 'NOW()'), def('Charlie', 'NOW()')];
    const reasons = run('beta+Charlie+Alpha', { names });
    expect(reasons.map((r) => (r.type === 'volatileViaName' ? r.name : ''))).toEqual([
      'Alpha',
      'beta',
      'Charlie',
    ]);
  });

  it('gives one externalFile mark per distinct file and "another file" when unknown', () => {
    const links: ExternalLinkModel[] = [
      { index: 1, file: 'Budget.xlsx' },
      { index: 2, file: null },
      { index: 3, file: 'budget.xlsx' },
    ];
    const reasons = run('[1]Sheet1!A1+[2]Sheet1!A1+[1]Sheet1!B1+[9]Sheet1!A1+[3]Sheet1!A1', { links });
    expect(reasons).toEqual([
      { type: 'externalFile', file: null },
      { type: 'externalFile', file: 'Budget.xlsx' },
      { type: 'externalFile', file: 'budget.xlsx' },
    ]);
  });

  describe('MATCH match type (11.18)', () => {
    const evaluate = (expression: string): LookupArg => {
      switch (expression) {
        case '""':
        case 'Blank1':
          return { type: 'text', value: '' };
        case 'Empty':
          return { type: 'empty' };
        case '0':
          return { type: 'number', value: 0 };
        case 'FALSE':
          return { type: 'boolean', value: false };
        default:
          return { type: 'number', value: 1 };
      }
    };

    it('marks a third argument written as the empty text', () => {
      expect(run('MATCH(A1,B1:B5,"")', { evaluateArg: evaluate })).toEqual([{ type: 'matchEmptyText' }]);
    });

    it('marks a reference whose value at load is the empty text', () => {
      expect(run('MATCH(A1,B1:B5,Blank1)', { evaluateArg: evaluate })).toEqual([{ type: 'matchEmptyText' }]);
    });

    it('marks a nested MATCH once, however many calls match', () => {
      expect(run('MATCH(MATCH(A1,B1:B5,""),B1:B5,"")', { evaluateArg: evaluate })).toEqual([
        { type: 'matchEmptyText' },
      ]);
    });

    it.each([
      ['an omitted third argument', 'MATCH(A1,B1:B5)'],
      ['an empty third slot', 'MATCH(A1,B1:B5,)'],
      ['a reference to an empty cell', 'MATCH(A1,B1:B5,Empty)'],
      ['the number 0', 'MATCH(A1,B1:B5,0)'],
      ['FALSE', 'MATCH(A1,B1:B5,FALSE)'],
    ])('gives no mark for %s', (_label, text) => {
      expect(run(text, { evaluateArg: evaluate })).toEqual([]);
    });

    it('evaluates only the third argument of MATCH', () => {
      const seen: string[] = [];
      run('MATCH(A1,B1:B5,0)+VLOOKUP(A1,B1:C5,2,0)', {
        evaluateArg: (e) => {
          seen.push(e);
          return { type: 'number', value: 0 };
        },
      });
      expect(seen).toEqual(['0']);
    });

    it('passes the argument with future prefixes removed', () => {
      const seen: string[] = [];
      run('MATCH(A1,B1:B5,_xlfn.IF(1,"",1))', {
        evaluateArg: (e) => {
          seen.push(e);
          return { type: 'number', value: 1 };
        },
      });
      expect(seen).toEqual(['IF(1,"",1)']);
    });
  });

  describe('one-cell lookup (9.12)', () => {
    it('marks a VLOOKUP over a one-cell table', () => {
      expect(run('VLOOKUP(A1,B2,1,0)')).toEqual([{ type: 'oneCellLookup' }]);
    });

    it('gives unparsable first and oneCellLookup last for A1:INDEX(A1:A5,3)', () => {
      expect(run('VLOOKUP(A1,A1:INDEX(A1:A5,3),1)', {}, { isParsable: false })).toEqual([
        { type: 'unparsable' },
        { type: 'oneCellLookup' },
      ]);
    });

    it('does not mark a table of several cells', () => {
      expect(run('VLOOKUP(A1,B1:C5,2)')).toEqual([]);
    });
  });

  it('lists a cell with several reasons in the order of 9.2', () => {
    const names = [def('alpha', 'LOOKUP(1,A1:A3)'), def('Zed', 'RAND()')];
    const links: ExternalLinkModel[] = [{ index: 1, file: 'Budget.xlsx' }];
    const reasons = run(
      'VLOOKUP(A1,B2,1)+NOW()+Zed+rank(1,A1)+alpha+[1]Sheet1!A1',
      { names, links },
      { isParsable: false, isArray: true },
    );
    expect(types(reasons)).toEqual([
      'unparsable',
      'arrayFormula',
      'unsupportedFunction',
      'unsupportedViaName',
      'externalFile',
      'volatile',
      'volatileViaName',
      'oneCellLookup',
    ]);
  });
});
