import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { describeImportRejection } from '../model/rejections';
import {
  applyDamage,
  arbBadFileName,
  arbByteCount,
  arbByteDamage,
  arbEmptyBook,
  arbNonEmptyBook,
  arbNonWorkbookZip,
  arbOlePrefixedBytes,
  arbRandomBytes,
  arbTextBytes,
  arbTruncationFraction,
  arbZipPrefixedBytes,
  buildBook,
  LIMIT_BYTES,
  nonEmptyCellCount,
  OLE_SIGNATURE,
  startsWithBytes,
  ZIP_SIGNATURE,
} from '../testing/arbBytes';
import { importWorkbook } from './importWorkbook';
import { checkDrop, checkExtension, checkSize } from './precheck';

// Expected texts, written here from the requirement wording and not taken from the implementation.
function expectedSizeText(bytes: number): string {
  const mib = (bytes / (1024 * 1024)).toFixed(2);
  const grouped = bytes.toString().replace(/\B(?=(\d{3})+$)/g, ' ');
  return `This file is ${mib} MiB (${grouped} bytes). The limit is 10 MiB (10 485 760 bytes).`;
}

// Reference for the received type: the text from the last dot, unless the name has no dot or ends in one.
function expectedReceived(name: string): string {
  const match = /\.[^.]+$/.exec(name);
  return match === null ? 'no extension' : match[0];
}

const NOT_WORKBOOK = { ok: false, rejection: { code: 'not_workbook' } } as const;
const UNREADABLE = { ok: false, rejection: { code: 'unreadable' } } as const;

describe('Property 25: Unreadable input is rejected, never thrown or half-read', () => {
  // Feature: workbook-import-formula-runner, Property 25: Unreadable input is rejected, never thrown or half-read
  // Run here through Vitest in the container (headless session), not in the IDE.
  it('Feature: workbook-import-formula-runner, Property 25: Unreadable input is rejected, never thrown or half-read', () => {
    // Valid generated workbooks import, and the non-empty cell count matches the generator.
    let importedBooks = 0;
    fc.assert(
      fc.property(arbNonEmptyBook, (spec) => {
        const outcome = importWorkbook(buildBook(spec), 'book.xlsx');
        expect(outcome.ok).toBe(true);
        if (outcome.ok) {
          importedBooks += 1;
          expect(outcome.model.sheets.map((sheet) => sheet.name)).toEqual(spec.sheets.map((sheet) => sheet.name));
          const cells = outcome.model.sheets.reduce((sum, sheet) => sum + sheet.cells.length, 0);
          expect(cells).toBe(nonEmptyCellCount(spec));
        }
      }),
      { numRuns: 100 },
    );
    expect(importedBooks).toBeGreaterThanOrEqual(100);

    // A workbook with no non-empty cell gives exactly `empty`.
    fc.assert(
      fc.property(arbEmptyBook, (spec) => {
        expect(importWorkbook(buildBook(spec), 'book.xlsx')).toEqual({ ok: false, rejection: { code: 'empty' } });
      }),
      { numRuns: 100 },
    );

    // Truncated valid files never import: under 4 bytes there is no signature, else no directory.
    let shortCuts = 0;
    let longCuts = 0;
    fc.assert(
      fc.property(arbNonEmptyBook, arbTruncationFraction, (spec, fraction) => {
        const bytes = buildBook(spec);
        const keep = Math.floor(fraction * bytes.length);
        const outcome = importWorkbook(bytes.slice(0, keep), 'book.xlsx');
        if (keep < 4) {
          shortCuts += 1;
          expect(outcome).toEqual(NOT_WORKBOOK);
        } else {
          longCuts += 1;
          expect(outcome).toEqual(UNREADABLE);
        }
      }),
      { numRuns: 200 },
    );
    expect(longCuts).toBeGreaterThan(0);
    expect(shortCuts + longCuts).toBe(200);

    // Byte damage: never throws. An input that was a non-empty workbook gives a model, unreadable or
    // not_workbook, per input, and never `empty` (that is for a workbook with no non-empty cell, above).
    // A model after damage must be the model of the undamaged file: nothing is half-read or altered.
    const tally = { imported: 0, unreadable: 0, not_workbook: 0 };
    fc.assert(
      fc.property(arbNonEmptyBook, arbByteDamage, (spec, damage) => {
        const bytes = buildBook(spec);
        const reference = importWorkbook(bytes, 'book.xlsx');
        const outcome = importWorkbook(applyDamage(bytes, damage), 'book.xlsx');
        if (outcome.ok) {
          expect(reference.ok).toBe(true);
          if (reference.ok) {
            expect(outcome.model).toEqual(reference.model);
            expect(outcome.notices).toEqual(reference.notices);
          }
          tally.imported += 1;
        } else {
          expect(['unreadable', 'not_workbook']).toContain(outcome.rejection.code);
          expect(Object.keys(outcome.rejection)).toEqual(['code']);
          tally[outcome.rejection.code as 'unreadable' | 'not_workbook'] += 1;
        }
      }),
      { numRuns: 300 },
    );
    expect(tally.imported + tally.unreadable + tally.not_workbook).toBe(300);
    expect(tally.unreadable + tally.not_workbook).toBeGreaterThan(0);

    // Random bytes, text and OLE-prefixed bytes with no workbook parts. Bytes with no zip or OLE
    // signature are not_workbook, decided by the signature. An OLE signature whose directory cannot
    // be read is unreadable, and one whose directory is readable (no encryption stream) is not_workbook.
    fc.assert(
      fc.property(fc.oneof(arbRandomBytes, arbTextBytes, arbOlePrefixedBytes), (bytes) => {
        const zip = startsWithBytes(bytes, ZIP_SIGNATURE);
        const ole = startsWithBytes(bytes, OLE_SIGNATURE);
        const outcome = importWorkbook(bytes, 'book.xlsx');
        if (zip || ole) {
          expect([NOT_WORKBOOK, UNREADABLE]).toContainEqual(outcome);
        } else {
          expect(outcome).toEqual(NOT_WORKBOOK);
        }
        // Prefix-only OLE bytes hold no encryption stream, so they are never password_protected.
        if (ole) expect(outcome.ok === false && outcome.rejection.code === 'password_protected').toBe(false);
      }),
      { numRuns: 200 },
    );

    // A zip signature followed by random bytes has no directory: unreadable or not_workbook.
    fc.assert(
      fc.property(arbZipPrefixedBytes, (bytes) => {
        expect([NOT_WORKBOOK, UNREADABLE]).toContainEqual(importWorkbook(bytes, 'book.xlsx'));
      }),
      { numRuns: 100 },
    );

    // Valid zips without [Content_Types].xml or xl/workbook.xml are not workbooks.
    fc.assert(
      fc.property(arbNonWorkbookZip, (bytes) => {
        expect(importWorkbook(bytes, 'book.xlsx')).toEqual(NOT_WORKBOOK);
      }),
      { numRuns: 100 },
    );

    // Bad extension: exact code, received type and accepted types, and the exact message, before the bytes matter.
    const valid = buildBook({ sheets: [{ name: 'Data', cells: [{ kind: 'number', value: 1 }] }] });
    fc.assert(
      fc.property(arbBadFileName, (name) => {
        const expected = {
          code: 'bad_extension',
          received: expectedReceived(name),
          accepted: ['.xlsx', '.xlsm'],
        };
        expect(checkExtension(name)).toEqual(expected);
        expect(importWorkbook(valid, name)).toEqual({ ok: false, rejection: expected });
        const what = expected.received === 'no extension' ? 'has no extension' : `is ${expected.received}`;
        expect(describeImportRejection(expected as Parameters<typeof describeImportRejection>[0])).toBe(
          `Only .xlsx and .xlsm files can be opened. This file ${what}.`,
        );
      }),
      { numRuns: 200 },
    );

    // Size rule: at most the limit passes, more gives exact code, size and message.
    let atOrBelow = 0;
    let above = 0;
    fc.assert(
      fc.property(arbByteCount, (bytes) => {
        const result = checkSize(bytes);
        if (bytes <= LIMIT_BYTES) {
          atOrBelow += 1;
          expect(result).toBeNull();
        } else {
          above += 1;
          expect(result).toEqual({ code: 'too_large', bytes, limitBytes: 10485760 });
          expect(result && describeImportRejection(result)).toBe(expectedSizeText(bytes));
        }
      }),
      { numRuns: 300 },
    );
    expect(atOrBelow).toBeGreaterThan(0);
    expect(above).toBeGreaterThan(0);
    // The same boundary through importWorkbook, on in-memory buffers only.
    expect(importWorkbook(new Uint8Array(LIMIT_BYTES), 'book.xlsx')).toEqual(NOT_WORKBOOK);
    expect(importWorkbook(new Uint8Array(LIMIT_BYTES + 1), 'book.xlsx')).toEqual({
      ok: false,
      rejection: { code: 'too_large', bytes: LIMIT_BYTES + 1, limitBytes: 10485760 },
    });

    // Drop of files: two or more give multiple_files with the count, none or one pass.
    fc.assert(
      fc.property(fc.array(fc.constant({}), { maxLength: 6 }), (files) => {
        const result = checkDrop(files);
        if (files.length >= 2) {
          expect(result).toEqual({ code: 'multiple_files', count: files.length });
          expect(result && describeImportRejection(result)).toBe('Only one workbook can be opened at a time.');
        } else {
          expect(result).toBeNull();
        }
      }),
      { numRuns: 100 },
    );
  });
});
