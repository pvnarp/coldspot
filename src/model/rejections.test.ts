import { describe, expect, it } from 'vitest';
import {
  describeEngineFailure,
  describeImportRejection,
  describeRejection,
  describeSheetValue,
  type RejectedItem,
} from './rejections';

describe('describeSheetValue (8.1)', () => {
  const cases: Array<[unknown, number, string]> = [
    [3, 3, 'sheet 3 is a number'],
    [null, 3, 'sheet 3 is null'],
    [[], 2, 'sheet 2 is an array'],
    [undefined, 1, 'sheet 1 is an undefined'],
    [{}, 4, 'sheet 4 is an object'],
    [true, 5, 'sheet 5 is a boolean'],
    [5n, 6, 'sheet 6 is a bigint'],
  ];
  for (const [value, n, text] of cases) {
    it(`gives "${text}"`, () => {
      expect(describeSheetValue(value, n)).toBe(text);
    });
  }
});

describe('describeImportRejection', () => {
  it('too_large: "This file is 12.50 MiB (13 107 200 bytes). The limit is 10 MiB (10 485 760 bytes)."', () => {
    expect(describeImportRejection({ code: 'too_large', bytes: 13107200, limitBytes: 10485760 })).toBe(
      'This file is 12.50 MiB (13 107 200 bytes). The limit is 10 MiB (10 485 760 bytes).',
    );
  });
  it('too_large rounds MiB to two decimals', () => {
    expect(describeImportRejection({ code: 'too_large', bytes: 10485761, limitBytes: 10485760 })).toBe(
      'This file is 10.00 MiB (10 485 761 bytes). The limit is 10 MiB (10 485 760 bytes).',
    );
  });
  it('import_timeout: "The file took too long to read (more than 30 seconds)."', () => {
    expect(describeImportRejection({ code: 'import_timeout', limitMs: 30000 })).toBe(
      'The file took too long to read (more than 30 seconds).',
    );
  });
  it('read_timeout: "Stopped reading the file: it took longer than 15 seconds. You can open the file again."', () => {
    expect(describeImportRejection({ code: 'read_timeout', step: 'reading the file', limitMs: 15000 })).toBe(
      'Stopped reading the file: it took longer than 15 seconds. You can open the file again.',
    );
  });
  it('fetch_timeout: "Stopped fetching the sample: it took longer than 15 seconds. You can select the sample again."', () => {
    expect(describeImportRejection({ code: 'fetch_timeout', step: 'fetching the sample', limitMs: 15000 })).toBe(
      'Stopped fetching the sample: it took longer than 15 seconds. You can select the sample again.',
    );
  });
  it('fetch_failed: "Stopped fetching the sample: the request failed. You can select the sample again."', () => {
    expect(describeImportRejection({ code: 'fetch_failed', step: 'fetching the sample' })).toBe(
      'Stopped fetching the sample: the request failed. You can select the sample again.',
    );
  });
  it('not_workbook: "The content is not a supported workbook." (error table)', () => {
    expect(describeImportRejection({ code: 'not_workbook' })).toBe('The content is not a supported workbook.');
  });
  it('unreadable: "The file could not be read." (error table)', () => {
    expect(describeImportRejection({ code: 'unreadable' })).toBe('The file could not be read.');
  });
  it('bad_extension names the accepted types and the type received (3.1; no template in the spec)', () => {
    const text = describeImportRejection({ code: 'bad_extension', received: '.csv', accepted: ['.xlsx', '.xlsm'] });
    expect(text).toContain('.xlsx');
    expect(text).toContain('.xlsm');
    expect(text).toContain('.csv');
  });
  it('password_protected, empty and multiple_files state their reason (3.4, 3.6, 3.7; no full template)', () => {
    expect(describeImportRejection({ code: 'password_protected' }).toLowerCase()).toContain(
      'password-protected files are not supported',
    );
    expect(describeImportRejection({ code: 'empty' }).toLowerCase()).toContain('the workbook is empty');
    expect(describeImportRejection({ code: 'multiple_files', count: 2 }).toLowerCase()).toContain(
      'one workbook can be opened at a time',
    );
  });
  it('names no em or en dash in any text', () => {
    const texts = [
      describeImportRejection({ code: 'import_timeout', limitMs: 30000 }),
      describeEngineFailure({ kind: 'timeout', afterMs: 10000 }),
    ];
    for (const t of texts) expect(t).not.toMatch(/[\u2013\u2014]/);
  });
});

describe('describeRejection (8.10)', () => {
  const unknown: RejectedItem = {
    list: 'inputs',
    position: 1,
    requestPosition: 1,
    sheet: 'sheet 1 is a number',
    address: 'A01',
    reasons: ['unknown_sheet', 'invalid_address'],
  };
  const duplicate: RejectedItem = {
    list: 'inputs',
    position: 3,
    requestPosition: 3,
    sheet: 'Sheet1',
    address: 'B2',
    reasons: ['duplicate_assignment'],
    firstPosition: 2,
  };
  const output: RejectedItem = {
    list: 'outputs',
    position: 1,
    requestPosition: 4,
    sheet: 'Nope',
    address: 'C3',
    reasons: ['unknown_sheet'],
  };

  it('gives one line per entry, naming list, position and every reason', () => {
    const lines = describeRejection({ code: 'invalid_request', items: [unknown, duplicate, output] });
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('Input 1');
    expect(lines[0]).toContain('unknown sheet');
    expect(lines[0]).toContain('invalid address');
    expect(lines[0]).toContain('sheet 1 is a number');
    expect(lines[1]).toContain('Input 3');
    expect(lines[1]).toContain('duplicate assignment');
    expect(lines[1]).toContain('input 2');
    expect(lines[2]).toContain('Output 1');
    expect(lines[2]).toContain('Nope');
  });
  it('gives one line for no_workbook', () => {
    expect(describeRejection({ code: 'no_workbook' })).toEqual(['No workbook is loaded.']);
  });
});

describe('describeEngineFailure (13.1, 13.5, 13.6)', () => {
  it('names the failure, says the engine stopped and asks to open the file again', () => {
    for (const failure of [
      { kind: 'worker_error' },
      { kind: 'worker_terminated' },
      { kind: 'timeout', afterMs: 10000 },
      { kind: 'fault', code: 'load_exception' },
    ] as const) {
      const text = describeEngineFailure(failure);
      expect(text).toContain('engine stopped');
      expect(text).toContain('Open the file again.');
    }
    expect(describeEngineFailure({ kind: 'fault', code: 'out_of_memory' })).toContain('out_of_memory');
  });
  it('names "Web Workers" for the unsupported browser', () => {
    expect(describeEngineFailure({ kind: 'unsupported_browser', missing: 'Web Workers' })).toContain('Web Workers');
  });
});
