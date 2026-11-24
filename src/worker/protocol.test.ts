import { describe, expect, it } from 'vitest';
import { isPlainData } from '../model/isPlainData';
import type { WorkbookModel } from '../model/workbook';
import { FAULT_CATEGORIES, FAULT_CODES } from './protocol';
import type { EngineRequest, EngineResponse, FaultCode, ImportRequest, ImportResponse } from './protocol';

const model: WorkbookModel = {
  fileName: 'book.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [
        { address: 'A1', kind: 'constant', value: { type: 'number', value: 1.5 } },
        { address: 'B1', kind: 'formula', formula: 'SUM(A1:A2)' },
      ],
    },
  ],
  names: [],
  externalLinks: [],
};

const finding = { kind: 'nameConflict', name: 'TRUE', scope: null, message: 'm' } as const;

const engineRequests: EngineRequest[] = [
  { id: 1, type: 'load', model },
  {
    id: 2,
    type: 'run',
    request: {
      inputs: [{ sheet: 'Sheet1', address: 'A1', value: 3 }],
      outputs: [{ sheet: 'Sheet1', address: 'B1' }],
    },
  },
];

const engineResponses: EngineResponse[] = [
  { id: 1, type: 'loaded', summary: { fileName: 'book.xlsx', sheets: [{ name: 'Sheet1', visibility: 'visible', formulaCellCount: 1 }] }, findings: [finding] },
  { id: 1, type: 'partial', partialLoad: { kind: 'partialLoad', fileName: 'b.xlsx', failedSheets: [{ name: 'S', reason: 'too_large' }], text: 't' } },
  {
    id: 2,
    type: 'ran',
    outcome: {
      results: [
        { kind: 'value', value: 4 },
        { kind: 'error', code: '#DIV/0!' },
        { kind: 'cannotTest', reasons: [{ type: 'unparsable' }] },
      ],
      runDurationMs: 1.5,
    },
  },
  { id: 2, type: 'rejected', rejection: { code: 'no_workbook' } },
  { id: 2, type: 'fault', fault: { category: 'engine', code: 'restore_exception' } },
];

const importResponses: ImportResponse[] = [
  { id: 3, type: 'imported', model, notices: [finding] },
  { id: 3, type: 'import_rejected', rejection: { code: 'password_protected' } },
  { id: 3, type: 'fault', fault: { category: 'import', code: 'network_disabled' } },
];

describe('protocol messages', () => {
  it.each(engineRequests.map((m) => [m.type, m] as const))('engine request %s is plain data', (_t, m) => {
    expect(isPlainData(m)).toBe(true);
  });

  it.each(engineResponses.map((m) => [m.type, m] as const))('engine response %s is plain data', (_t, m) => {
    expect(isPlainData(m)).toBe(true);
  });

  it.each(importResponses.map((m) => [m.type, m] as const))('import response %s is plain data', (_t, m) => {
    expect(isPlainData(m)).toBe(true);
  });

  it('a run request with NaN, Infinity or an undefined sheet value is still clone safe', () => {
    // The invalid values are tested through the rejection path of task 17.1, not isPlainData.
    const bad = {
      id: 5,
      type: 'run',
      request: {
        inputs: [
          { sheet: 'S', address: 'A1', value: Number.NaN },
          { sheet: 'S', address: 'A2', value: Number.POSITIVE_INFINITY },
          { sheet: undefined, address: 'A3', value: 1 },
        ],
        outputs: [],
      },
    };
    expect(() => structuredClone(bad)).not.toThrow();
  });

  it('an import request is plain data except for bytes, which is an ArrayBuffer', () => {
    const request: ImportRequest = { id: 4, type: 'import', bytes: new ArrayBuffer(8), fileName: 'a.xlsx' };
    const { bytes, ...rest } = request;
    expect(bytes).toBeInstanceOf(ArrayBuffer);
    expect(isPlainData(rest)).toBe(true);
    expect(isPlainData(request)).toBe(false);
  });

  it('any other ArrayBuffer or typed array still fails isPlainData', () => {
    expect(isPlainData({ id: 1, type: 'import', fileName: 'a', extra: new ArrayBuffer(1) })).toBe(false);
    expect(isPlainData({ id: 1, type: 'import', fileName: 'a', extra: new Uint8Array(1) })).toBe(false);
  });

  it('a fault response to a run request has no outcome field', () => {
    const response = engineResponses.find((m) => m.type === 'fault');
    expect(response).toBeDefined();
    expect(Object.keys(response ?? {}).sort()).toEqual(['fault', 'id', 'type']);
    expect('outcome' in (response ?? {})).toBe(false);
    expect(Object.keys((response as { fault: object }).fault)).toEqual(['category', 'code']);
  });

  it('lists exactly the fault codes and categories of the design', () => {
    const codes: FaultCode[] = [
      'load_exception',
      'run_exception',
      'restore_exception',
      'out_of_memory',
      'license',
      'unexpected_message',
      'network_disabled',
    ];
    expect([...FAULT_CODES]).toEqual(codes);
    expect([...FAULT_CATEGORIES]).toEqual(['engine', 'import', 'protocol']);
  });
});
