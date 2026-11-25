import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { WorkbookModel } from '../model/workbook';
import { expandList } from './address/expand';
import { buildCellIndex } from './cellIndex';
import { displayNumber, parseNumberFormat } from './number/format';
import { formatPlainNumber } from './number/plain';

// PR #43 review round 1 (Codex, head 41b27d3). One test per finding the code fixes or the tests
// missed.

describe('blocking 1: a list counts every cell before it reports too many cells (Requirement 4.5)', () => {
  it('counts the items after an oversized range', () => {
    expect(expandList('s', ['A1:A1001', 'B1'])).toEqual({ ok: false, reason: 'too_many_cells', count: 1002 });
    expect(expandList('s', ['B1', 'A1:A1001', 'C1:C2'])).toEqual({ ok: false, reason: 'too_many_cells', count: 1004 });
  });

  it('counts a list of ranges that each fit but together do not', () => {
    expect(expandList('s', ['A1:A600', 'B1:B600'])).toEqual({ ok: false, reason: 'too_many_cells', count: 1200 });
  });

  it('still names the first item that is not an address', () => {
    expect(expandList('s', ['A1:A1001', 'B1:'])).toEqual({ ok: false, reason: 'invalid_address', item: 'B1:' });
  });

  it('accepts exactly 1,000 cells across a list, in order', () => {
    const result = expandList('s', ['A1:A999', 'B1']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.cells).toHaveLength(1000);
      expect(result.cells.slice(-2)).toEqual(['A999', 'B1']);
    }
  });
});

// design.md, "Tests sit next to the code": src/rules imports only src/model/**,
// src/engine/lookup/order.ts, the SampleId type from src/samples/manifest.ts, and itself; only
// src/rules/wiring/ imports spec 1's client error classes. Task 24.1 adds the full scan later.
describe('blocking 2: src/rules imports only what the design allows', () => {
  const root = join(process.cwd(), 'src/rules');
  const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return sources(path);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
    });
  const allowed = (file: string, target: string): boolean => {
    const fromRepo = relative(process.cwd(), target).replace(/\\/g, '/').replace(/\.tsx?$/, '');
    if (fromRepo.startsWith('src/rules/') || fromRepo.startsWith('src/model/')) return true;
    if (fromRepo === 'src/engine/lookup/order' || fromRepo === 'src/samples/manifest') return true;
    return relative(root, file).startsWith('wiring/') && fromRepo.startsWith('src/client/');
  };

  it('has production files to check', () => {
    expect(sources(root).length).toBeGreaterThan(5);
  });

  it('every import of a production file is allowed', () => {
    const bad: string[] = [];
    for (const file of sources(root)) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)) {
        const spec = match[1] ?? '';
        const ok = spec.startsWith('.') && allowed(file, normalize(join(dirname(file), spec)));
        if (!ok) bad.push(`${relative(process.cwd(), file)} -> ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

// Decision R2: the index is built from the model's cells and array ranges only.
describe('blocking 2: the cell index reads array ranges as the design gives them', () => {
  const model = (arrayRange: string): WorkbookModel => ({
    fileName: 'a.xlsx',
    date1904: false,
    names: [],
    externalLinks: [],
    sheets: [
      {
        name: 'S',
        visibility: 'visible',
        cells: [
          { address: 'B2', kind: 'formula', formula: 'A1:A2*2', arrayRange },
          { address: 'E5', kind: 'constant', value: { type: 'number', value: 1 } },
        ],
      },
    ],
  } as unknown as WorkbookModel);

  it('treats every cell of an array range as a formula, in either corner order', () => {
    for (const range of ['B2:C3', 'C3:B2']) {
      const index = buildCellIndex(model(range));
      for (const cell of ['B2', 'C2', 'B3', 'C3']) expect(index.entryAt('s', cell)).toEqual({ kind: 'formula' });
      expect(index.entryAt('s', 'D3')).toEqual({ kind: 'empty' });
      expect(index.entryAt('s', 'E5')).toEqual({ kind: 'constant', value: { type: 'number', value: 1 } });
    }
  });

  it('treats a single-cell array range as that cell, and ignores one it cannot read', () => {
    expect(buildCellIndex(model('B2')).entryAt('s', 'C3')).toEqual({ kind: 'empty' });
    const bad = buildCellIndex(model('B2:C3:D4'));
    expect(bad.entryAt('s', 'B2')).toEqual({ kind: 'formula' });
    expect(bad.entryAt('s', 'C3')).toEqual({ kind: 'empty' });
  });
});

// Should fix 1, documented as a limit in Decision R2 and task 5.3: a cell that a dynamic array
// spills into, with no cell of its own and outside every arrayRange, reads as empty.
describe('should fix 1: an unannotated spill cell reads as empty', () => {
  it('answers empty below a FILTER anchor that has no arrayRange', () => {
    const index = buildCellIndex({
      fileName: 'a.xlsx',
      date1904: false,
      names: [],
      externalLinks: [],
      sheets: [{ name: 'S', visibility: 'visible', cells: [{ address: 'B3', kind: 'formula', formula: 'FILTER(A1:A4,A1:A4>1)' }] }],
    } as unknown as WorkbookModel);
    expect(index.entryAt('s', 'B3')).toEqual({ kind: 'formula' });
    expect(index.entryAt('s', 'B4')).toEqual({ kind: 'empty' });
  });
});

describe('should fix 3: sheet names that collide under lower-casing (task 5.3)', () => {
  it('lists both sheets and answers the key with the later sheet', () => {
    const index = buildCellIndex({
      fileName: 'a.xlsx',
      date1904: false,
      names: [],
      externalLinks: [],
      sheets: [
        { name: 'Sales', visibility: 'visible', cells: [{ address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } }] },
        { name: 'sales', visibility: 'visible', cells: [{ address: 'A1', kind: 'constant', value: { type: 'number', value: 2 } }] },
      ],
    } as unknown as WorkbookModel);
    expect(index.sheetNames).toEqual(['Sales', 'sales']);
    expect(index.sheetNameOf('sales')).toBe('sales');
    expect(index.entryAt('sales', 'A1')).toEqual({ kind: 'constant', value: { type: 'number', value: 2 } });
  });
});

describe('should fix 4: display keeps quoted literals and tells a literal percent from a percent', () => {
  it('writes the prefix and suffix', () => {
    expect(displayNumber(2.5, '0.00" net"')).toBe('2.50 net');
    expect(displayNumber(1234.5, '"EUR "#,##0.00')).toBe('EUR 1,234.50');
  });

  it('a quoted percent sign is text; a bare one scales', () => {
    expect(displayNumber(12, '0"%"')).toBe('12%');
    expect(displayNumber(12, '0%')).toBe('1200%');
  });

  it('an empty quoted literal adds nothing', () => {
    expect(parseNumberFormat('""0')).toBeDefined();
    expect(displayNumber(7, '""0')).toBe('7');
  });

  it('every rejected code falls back to the Plain_Number in display', () => {
    const rejected = ['0.00;[Red]0.00', '0.00;0.00', '[Red]0.00', '@', '0.00_)', '*-0.00', '0.0?', '0.00E+00', 'm/d/yyyy', 'hh:mm', '0.0000000', '0.', '#,###', '$$0.00', '"a;b"0.00', '"a"b"0.00', '0.00 '];
    for (const code of rejected) {
      expect(parseNumberFormat(code)).toBeUndefined();
      for (const n of [1234.5, -0.5, 0]) expect(displayNumber(n, code)).toBe(formatPlainNumber(n));
    }
  });
});
