import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseCellAddress } from '../model/address';
import { isPlainData } from '../model/isPlainData';
import { sheetKey } from '../rules/cellIndex';
import type { CellIndex } from '../rules/cellIndex';
import type { InputListEntry, RuleSpec } from '../rules/types';
import { arbCellIndex, arbFaultyRule, arbIndexedModel, arbRule } from './arbRules';

const RUNS = { numRuns: 200 };

// Every cell address a rule names, expanded from ranges, with its sheet.
function namedCells(spec: RuleSpec): { sheet: string; address: string }[] {
  const expand = (sheet: string, range: string): { sheet: string; address: string }[] => {
    const [a = '', b = a] = range.split(':');
    const p = parseCellAddress(a);
    const q = parseCellAddress(b);
    if (!p.ok || !q.ok) throw new Error(`generated an unreadable range ${range}`);
    const out: { sheet: string; address: string }[] = [];
    for (let row = p.row; row <= q.row; row += 1) {
      for (let column = p.column; column <= q.column; column += 1) {
        const text = parseCellAddress(`${String.fromCharCode(64 + column)}${row}`);
        if (!text.ok) throw new Error('unreadable generated cell');
        out.push({ sheet, address: text.canonical });
      }
    }
    return out;
  };
  const single = (c: { sheet: string; address: string }): { sheet: string; address: string }[] =>
    expand(c.sheet, c.address);
  const list = (entries: readonly InputListEntry[]): { sheet: string; address: string }[] =>
    entries.flatMap((e) => expand(e.target.sheet, e.target.range));
  switch (spec.kind) {
    case 'unchanged':
      return spec.pattern === 'resort'
        ? [...single(spec.watched), ...expand(spec.sortBlock.sheet, spec.sortBlock.range)]
        : [
            ...single(spec.watched),
            ...single(spec.base.cell),
            ...single(spec.refund),
            ...single(spec.rebooking),
          ];
    case 'direction':
      return [...single(spec.input.cell), ...single(spec.watched)];
    case 'bounds':
      return [...single(spec.watched), ...list(spec.inputs)];
    case 'totals':
      return [
        ...single(spec.total),
        ...spec.rows.flatMap((r) => expand(r.sheet, r.range)),
        ...list(spec.inputs),
      ];
  }
}

function hasSheet(index: CellIndex, sheet: string): boolean {
  return index.sheetNameOf(sheetKey(sheet)) !== undefined;
}

describe('arbCellIndex and arbIndexedModel', () => {
  it('builds models with distinct lower-cased sheet names, sorted cells and plain data', () => {
    fc.assert(
      fc.property(arbIndexedModel, ({ model, index }) => {
        expect(isPlainData(model)).toBe(true);
        const keys = model.sheets.map((s) => sheetKey(s.name));
        expect(new Set(keys).size).toBe(keys.length);
        expect(index.sheetNames).toEqual(model.sheets.map((s) => s.name));
      }),
      RUNS,
    );
  });

  it('shows constants, formulas, array range cells and empties in every generated index', () => {
    fc.assert(
      fc.property(arbCellIndex, (index) => {
        for (const name of index.sheetNames) {
          const key = sheetKey(name);
          expect(index.entryAt(key, 'A1')?.kind).toBe('constant');
          expect(index.entryAt(key, 'C1')?.kind).toBe('formula');
          expect(index.entryAt(key, 'G1')?.kind).toBe('formula');
          expect(index.entryAt(key, 'G3')?.kind).toBe('formula');
          expect(index.entryAt(key, 'C10')?.kind).toBe('empty');
          expect(index.entryAt(key, 'Z99')?.kind).toBe('empty');
        }
      }),
      RUNS,
    );
  });
});

describe('arbRule', () => {
  it('names only sheets and cells that exist in its index, and each Input_Cell is a number', () => {
    fc.assert(
      fc.property(arbRule, ({ index, spec }) => {
        for (const cell of namedCells(spec)) {
          expect(hasSheet(index, cell.sheet)).toBe(true);
          expect(index.entryAt(sheetKey(cell.sheet), cell.address)).toBeDefined();
        }
        if (spec.kind === 'direction') {
          const entry = index.entryAt(sheetKey(spec.input.cell.sheet), spec.input.cell.address);
          expect(entry).toMatchObject({ kind: 'constant', value: { type: 'number' } });
        }
      }),
      RUNS,
    );
  });

  it('gives plain data and no cell that plays two parts', () => {
    fc.assert(
      fc.property(arbRule, ({ spec }) => {
        expect(isPlainData(spec)).toBe(true);
        const cells = namedCells(spec).map((c) => `${sheetKey(c.sheet)}!${c.address}`);
        expect(new Set(cells).size).toBe(cells.length);
      }),
      RUNS,
    );
  });

  it('produces every kind and pattern', () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(arbRule, ({ spec }) => {
        seen.add(spec.kind === 'unchanged' ? `unchanged:${spec.pattern}` : spec.kind);
      }),
      { numRuns: 300 },
    );
    expect([...seen].sort()).toEqual(['bounds', 'direction', 'totals', 'unchanged:offsettingPair', 'unchanged:resort']);
  });
});

describe('arbFaultyRule', () => {
  it('differs from its valid source in at least one injected fault', () => {
    fc.assert(
      fc.property(arbFaultyRule, ({ valid, faulty, faults }) => {
        expect(faults.length).toBeGreaterThanOrEqual(1);
        expect(faulty).not.toEqual(valid);
      }),
      RUNS,
    );
  });

  it('leaves its valid source as plain data', () => {
    fc.assert(
      fc.property(arbFaultyRule, ({ valid }) => {
        expect(isPlainData(valid)).toBe(true);
      }),
      RUNS,
    );
  });

  it('injects several faults into one rule for some inputs', () => {
    let most = 0;
    fc.assert(
      fc.property(arbFaultyRule, ({ faults }) => {
        most = Math.max(most, faults.length);
      }),
      { numRuns: 300 },
    );
    expect(most).toBeGreaterThan(1);
  });
});
