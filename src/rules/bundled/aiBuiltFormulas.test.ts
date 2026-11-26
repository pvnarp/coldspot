// Task 27.1: the AI-built sample keeps the formulas of the owner's source workbook. Only the input
// cells Tracker!B19:B30 and the file title differ (Requirement 18, criterion 21). Reads the real
// files through spec 1's importer. The file title lives in docProps/core.xml, which the workbook
// model does not hold, so it is read from the package parts.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readZipEntries } from '../../../scripts/samples/aiBuiltSource';
import { importWorkbook } from '../../import/importWorkbook';
import type { CellModel, FormulaCellModel, WorkbookModel } from '../../model/workbook';

const root: string = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const BUILT_PATH = 'public/samples/commission-ai-built.xlsx';
const SOURCE_PATH = 'scripts/samples/ai-built-commission.xlsx';
const INPUTS: ReadonlySet<string> = new Set(Array.from({ length: 12 }, (_, i) => `B${19 + i}`));
const decoder = new TextDecoder();

function bytesOf(path: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(root, path)));
}

function modelOf(path: string): WorkbookModel {
  const outcome = importWorkbook(bytesOf(path), path.split('/').pop() ?? path);
  if (!outcome.ok) throw new Error(`${path} did not import`);
  return outcome.model;
}

function cellsOf(model: WorkbookModel, sheet: string): CellModel[] {
  const found = model.sheets.find((s) => s.name === sheet);
  if (found === undefined) throw new Error(`no sheet ${sheet}`);
  return found.cells;
}

function isFormula(cell: CellModel): cell is FormulaCellModel {
  return cell.kind === 'formula';
}

function coreProperties(path: string): string {
  const bytes = bytesOf(path);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const entry = readZipEntries(bytes, digest).find((e) => e.name === 'docProps/core.xml');
  if (entry === undefined) throw new Error(`${path} has no core properties`);
  return decoder.decode(entry.data);
}

describe('Task 27.1: the AI-built sample keeps the formulas of the owner source (Requirement 18, criterion 21)', () => {
  const built = modelOf(BUILT_PATH);
  const source = modelOf(SOURCE_PATH);

  it('has the same sheets, in the same order and visibility', () => {
    expect(built.sheets.map((s) => [s.name, s.visibility])).toEqual(source.sheets.map((s) => [s.name, s.visibility]));
    expect(built.sheets.length).toBeGreaterThan(0);
  });

  it('holds every formula cell of the source with the same text, and no other formula cell', () => {
    for (const sheet of source.sheets) {
      const expected = cellsOf(source, sheet.name).filter(isFormula);
      expect(cellsOf(built, sheet.name).filter(isFormula), sheet.name).toEqual(expected);
    }
    expect(cellsOf(source, 'Tracker').filter(isFormula).length).toBeGreaterThan(0);
  });

  it('differs from the source in no cell outside Tracker!B19:B30', () => {
    for (const sheet of source.sheets) {
      const outside = (cells: CellModel[]): CellModel[] =>
        sheet.name === 'Tracker' ? cells.filter((c) => !INPUTS.has(c.address)) : cells;
      expect(outside(cellsOf(built, sheet.name)), sheet.name).toEqual(outside(cellsOf(source, sheet.name)));
    }
  });

  it('sets Tracker!B19:B30 as number constants: 10,000,000 in B19 and 0 in B20 to B30', () => {
    const tracker = cellsOf(built, 'Tracker');
    for (let row = 19; row <= 30; row++) {
      expect(tracker.find((c) => c.address === `B${row}`), `B${row}`).toEqual({
        address: `B${row}`,
        kind: 'constant',
        value: { type: 'number', value: row === 19 ? 10_000_000 : 0 },
      });
    }
  });

  // The package itself, part by part (number formats, styles and every part but the sheet and the
  // core properties), is checked against the source by `scripts/samples/aiBuiltSource.test.ts`, and
  // the committed file against the generator's bytes by `scripts/samples/samples.test.ts` (PR #56
  // review round 1, should fix 2). This file checks what the importer reads.
  it('differs in the file title only: the source has none, and the core properties are otherwise the same', () => {
    const before = coreProperties(SOURCE_PATH);
    const after = coreProperties(BUILT_PATH);
    expect(before).not.toContain('<dc:title');
    expect(after).toContain('<dc:title>Invented test material</dc:title>');
    const title = /<dc:title>[^<]*<\/dc:title>/;
    // The built copy may also declare the dc prefix on the root element, where the source declares it
    // on the creator element only.
    const plain = (xml: string): string => xml.replace(title, '').replace(/ xmlns:dc="[^"]*"/g, '');
    expect(plain(after)).toBe(plain(before));
  });
});
