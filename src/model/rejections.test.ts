import { describe, expect, it } from 'vitest';
import {
  ITEM_REASON_ORDER,
  describeEngineFailure,
  describeImportRejection,
  describeRejection,
  describeSheetValue,
  type FaultCode,
  type ItemReasonCode,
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
  it('bad_extension with no extension reads "This file has no extension."', () => {
    expect(
      describeImportRejection({ code: 'bad_extension', received: 'no extension', accepted: ['.xlsx', '.xlsm'] }),
    ).toBe('Only .xlsx and .xlsm files can be opened. This file has no extension.');
  });
  it('bad_extension with an extension reads "This file is .csv."', () => {
    expect(describeImportRejection({ code: 'bad_extension', received: '.csv', accepted: ['.xlsx', '.xlsm'] })).toBe(
      'Only .xlsx and .xlsm files can be opened. This file is .csv.',
    );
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
  it('names no em or en dash in any text the module builds', () => {
    const texts = [
      describeImportRejection({ code: 'bad_extension', received: '.csv', accepted: ['.xlsx', '.xlsm'] }),
      describeImportRejection({ code: 'bad_extension', received: 'no extension', accepted: ['.xlsx', '.xlsm'] }),
      describeImportRejection({ code: 'not_workbook' }),
      describeImportRejection({ code: 'unreadable' }),
      describeImportRejection({ code: 'password_protected' }),
      describeImportRejection({ code: 'too_large', bytes: 13107200, limitBytes: 10485760 }),
      describeImportRejection({ code: 'empty' }),
      describeImportRejection({ code: 'multiple_files', count: 2 }),
      describeImportRejection({ code: 'import_timeout', limitMs: 30000 }),
      describeImportRejection({ code: 'read_timeout', step: 'reading the file', limitMs: 15000 }),
      describeImportRejection({ code: 'fetch_timeout', step: 'fetching the sample', limitMs: 15000 }),
      describeImportRejection({ code: 'fetch_failed', step: 'fetching the sample' }),
      describeEngineFailure({ kind: 'worker_error' }),
      describeEngineFailure({ kind: 'worker_terminated' }),
      describeEngineFailure({ kind: 'timeout', afterMs: 10000 }),
      describeEngineFailure({ kind: 'fault', code: 'load_exception' }),
      describeEngineFailure({ kind: 'unsupported_browser', missing: 'Web Workers' }),
      ...describeRejection({ code: 'no_workbook' }),
      ...describeRejection({
        code: 'invalid_request',
        items: [
          {
            list: 'inputs',
            position: 1,
            requestPosition: 1,
            sheet: 'Sheet1',
            address: 'A1',
            reasons: [...ITEM_REASON_ORDER] as RejectedItem['reasons'],
            firstPosition: 1,
          },
        ],
      }),
      describeSheetValue(3, 1),
      describeSheetValue(null, 1),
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

  function single(reasons: RejectedItem['reasons'], extra: Partial<RejectedItem> = {}): string[] {
    const item: RejectedItem = {
      list: 'inputs',
      position: 2,
      requestPosition: 2,
      sheet: 'Sheet1',
      address: 'B2',
      reasons,
      ...extra,
    };
    return describeRejection({ code: 'invalid_request', items: [item] });
  }

  describe('each reason text, as a full line', () => {
    const cases: Array<[ItemReasonCode, string, Partial<RejectedItem>]> = [
      ['unknown_sheet', 'Input 2, Sheet1, cell B2: unknown sheet.', {}],
      ['invalid_address', 'Input 2, Sheet1, cell B2: invalid address.', {}],
      ['formula_cell', 'Input 2, Sheet1, cell B2: formula cell.', {}],
      ['invalid_value', 'Input 2, Sheet1, cell B2: invalid value.', {}],
      [
        'duplicate_assignment',
        'Input 2, Sheet1, cell B2: duplicate assignment (the first assignment for this cell is input 1).',
        { firstPosition: 1 },
      ],
      ['empty_cell', 'Input 2, Sheet1, cell B2: empty cell.', {}],
      ['non_finite_number', 'Input 2, Sheet1, cell B2: non-finite number.', {}],
    ];
    for (const [reason, line, extra] of cases) {
      it(reason, () => {
        expect(single([reason], extra)).toEqual([line]);
      });
    }
    it('duplicate_assignment with the first position', () => {
      expect(single(['duplicate_assignment'], { firstPosition: 1 })).toEqual([
        'Input 2, Sheet1, cell B2: duplicate assignment (the first assignment for this cell is input 1).',
      ]);
    });
    it('an output item reads "Output N"', () => {
      expect(single(['unknown_sheet'], { list: 'outputs', position: 1 })).toEqual([
        'Output 1, Sheet1, cell B2: unknown sheet.',
      ]);
    });
  });

  it('lists every reason of one item in the order of 8.1 to 8.9, in one line', () => {
    // A repeated input on a formula cell that carries NaN: 8.7 excludes invalid_address from a duplicate.
    expect(single(['formula_cell', 'duplicate_assignment', 'non_finite_number'], { firstPosition: 1 })).toEqual([
      'Input 2, Sheet1, cell B2: formula cell, duplicate assignment (the first assignment for this cell is input 1), non-finite number.',
    ]);
  });

  it('ITEM_REASON_ORDER is the order of the design (8.1 to 8.9)', () => {
    expect(ITEM_REASON_ORDER).toEqual([
      'unknown_sheet',
      'invalid_address',
      'formula_cell',
      'invalid_value',
      'duplicate_assignment',
      'empty_cell',
      'non_finite_number',
    ]);
  });

  describe('control characters in a rejected sheet name or address', () => {
    it('an address "A1\\n" stays one line, and the item keeps its original fields', () => {
      const item: RejectedItem = {
        list: 'inputs',
        position: 1,
        requestPosition: 1,
        sheet: 'Sheet1',
        address: 'A1\n',
        reasons: ['invalid_address'],
      };
      const lines = describeRejection({ code: 'invalid_request', items: [item] });
      expect(lines).toEqual(['Input 1, Sheet1, cell A1\\n: invalid address.']);
      expect(item.address).toBe('A1\n');
    });
    it('a carriage return and a tab in a sheet name are escaped', () => {
      const lines = describeRejection({
        code: 'invalid_request',
        items: [
          { list: 'outputs', position: 1, requestPosition: 2, sheet: 'My\r\nSheet\t1', address: 'A1', reasons: ['unknown_sheet'] },
        ],
      });
      expect(lines).toEqual(['Output 1, My\\r\\nSheet\\t1, cell A1: unknown sheet.']);
    });
    it('other control characters and line separators are escaped, one line per item', () => {
      const lines = describeRejection({
        code: 'invalid_request',
        items: [
          { list: 'inputs', position: 1, requestPosition: 1, sheet: 'a\u0000b\u2028c\u0085d', address: 'A1\u007f', reasons: ['unknown_sheet', 'invalid_address'] },
          { list: 'inputs', position: 2, requestPosition: 2, sheet: 'S', address: '\n\n', reasons: ['invalid_address'] },
        ],
      });
      expect(lines).toEqual([
        'Input 1, a\\u0000b\\u2028c\\u0085d, cell A1\\u007f: unknown sheet, invalid address.',
        'Input 2, S, cell \\n\\n: invalid address.',
      ]);
      // eslint-disable-next-line no-control-regex
      for (const line of lines) expect(line).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/);
    });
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
  });
  it('each failure has its own wording', () => {
    expect(describeEngineFailure({ kind: 'worker_error' })).toBe(
      'The engine stopped because of an internal fault. Open the file again.',
    );
    expect(describeEngineFailure({ kind: 'worker_terminated' })).toBe(
      'The engine stopped because its worker ended unexpectedly. Open the file again.',
    );
    expect(describeEngineFailure({ kind: 'timeout', afterMs: 10000 })).toBe(
      'The engine stopped because it did not answer within 10 seconds. Open the file again.',
    );
    expect(describeEngineFailure({ kind: 'fault', code: 'load_exception' })).toBe(
      'The engine stopped because of an internal fault. Open the file again.',
    );
    expect(describeEngineFailure({ kind: 'unsupported_browser', missing: 'Web Workers' })).toBe(
      'The engine could not start because this browser does not support Web Workers. Open the file again in a browser that supports Web Workers.',
    );
  });
  it('gives every fault the same text, with no fault code (16.8)', () => {
    const codes: FaultCode[] = [
      'load_exception',
      'run_exception',
      'restore_exception',
      'out_of_memory',
      'license',
      'unexpected_message',
      'network_disabled',
    ];
    const texts = codes.map((code) => describeEngineFailure({ kind: 'fault', code }));
    for (const [i, text] of texts.entries()) {
      expect(text).toBe(texts[0]);
      expect(text).not.toContain(codes[i] as string);
      expect(text).not.toMatch(/[a-z]+_[a-z]+/);
    }
  });
  it('gives a top-level worker error the same text as every fault (design, lockdown tests; 13.1)', () => {
    const fault = describeEngineFailure({ kind: 'fault', code: 'network_disabled' });
    const text = describeEngineFailure({ kind: 'worker_error' });
    expect(text).toBe(fault);
    expect(text).toContain('engine stopped');
    expect(text).toContain('internal fault');
    expect(text).toContain('Open the file again.');
    expect(text).not.toMatch(/fetch|XMLHttpRequest|WebSocket|EventSource|importScripts|network|disabled|_/i);
  });
  it('names "Web Workers" for the unsupported browser', () => {
    expect(describeEngineFailure({ kind: 'unsupported_browser', missing: 'Web Workers' })).toContain('Web Workers');
  });
});
