import { describe, expect, it } from 'vitest';
import { describeImportRejection } from '../model/rejections';
import {
  ACCEPTED_EXTENSIONS,
  BYTES_TIMEOUT_MS,
  IMPORT_TIMEOUT_MS,
  MAX_FILE_BYTES,
  MAX_UNCOMPRESSED_BYTES,
} from './constraints';
import { checkDrop, checkExtension, checkSize } from './precheck';

describe('constraints', () => {
  it('has the limits of the design', () => {
    expect(MAX_FILE_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_FILE_BYTES).toBe(10485760);
    expect(IMPORT_TIMEOUT_MS).toBe(30000);
    expect(BYTES_TIMEOUT_MS).toBe(15000);
    expect(MAX_UNCOMPRESSED_BYTES).toBe(209715200);
    expect([...ACCEPTED_EXTENSIONS]).toEqual(['.xlsx', '.xlsm']);
  });
});

describe('checkExtension', () => {
  it.each(['a.xlsx', 'a.XLSX', 'a.XlSm', 'book.xlsm', 'my.report.xlsx', '.xlsx'])('accepts %s', (name) => {
    expect(checkExtension(name)).toBeNull();
  });

  it('rejects other types with the received extension as written', () => {
    expect(checkExtension('a.xls')).toEqual({
      code: 'bad_extension',
      received: '.xls',
      accepted: ['.xlsx', '.xlsm'],
    });
    expect(checkExtension('Report.PDF')).toEqual({
      code: 'bad_extension',
      received: '.PDF',
      accepted: ['.xlsx', '.xlsm'],
    });
    expect(checkExtension('a.xlsx.txt')).toMatchObject({ received: '.txt' });
    expect(checkExtension('a.xlsxx')).toMatchObject({ received: '.xlsxx' });
  });

  it('reports "no extension" for a name with no dot, a trailing dot or an empty name', () => {
    for (const name of ['README', 'a.', '']) {
      expect(checkExtension(name)).toEqual({
        code: 'bad_extension',
        received: 'no extension',
        accepted: ['.xlsx', '.xlsm'],
      });
    }
  });

  it('gives the exact message text', () => {
    const pdf = checkExtension('a.pdf');
    const none = checkExtension('a');
    expect(pdf && describeImportRejection(pdf)).toBe('Only .xlsx and .xlsm files can be opened. This file is .pdf.');
    expect(none && describeImportRejection(none)).toBe(
      'Only .xlsx and .xlsm files can be opened. This file has no extension.',
    );
  });
});

describe('checkSize', () => {
  it('accepts 0, 1 and exactly 10 485 760 bytes', () => {
    expect(checkSize(0)).toBeNull();
    expect(checkSize(1)).toBeNull();
    expect(checkSize(10485760)).toBeNull();
  });

  it('rejects 10 485 761 bytes with the exact message', () => {
    const rejection = checkSize(10485761);
    expect(rejection).toEqual({ code: 'too_large', bytes: 10485761, limitBytes: 10485760 });
    expect(rejection && describeImportRejection(rejection)).toBe(
      'This file is 10.00 MiB (10 485 761 bytes). The limit is 10 MiB (10 485 760 bytes).',
    );
  });

  it('gives the design example for 13 107 200 bytes', () => {
    const rejection = checkSize(13107200);
    expect(rejection && describeImportRejection(rejection)).toBe(
      'This file is 12.50 MiB (13 107 200 bytes). The limit is 10 MiB (10 485 760 bytes).',
    );
  });
});

describe('checkDrop', () => {
  it('accepts no file and one file', () => {
    expect(checkDrop([])).toBeNull();
    expect(checkDrop([{}])).toBeNull();
  });

  it('rejects two or more files with the count', () => {
    expect(checkDrop([{}, {}])).toEqual({ code: 'multiple_files', count: 2 });
    expect(checkDrop([{}, {}, {}])).toEqual({ code: 'multiple_files', count: 3 });
    const rejection = checkDrop([{}, {}]);
    expect(rejection && describeImportRejection(rejection)).toBe('Only one workbook can be opened at a time.');
  });
});
