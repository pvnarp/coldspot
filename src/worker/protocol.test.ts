import { describe, expect, it } from 'vitest';
import { isPlainData } from '../model/isPlainData';
import type { ImportRejection } from '../model/rejections';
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
  { id: 1, type: 'load', model, notices: [finding] },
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
    // The invalid values are tested through the rejection path of task 17.1, not isPlainData. This
    // test only characterizes structuredClone on these values: the fixture is deliberately untyped
    // (an undefined sheet is not an EngineRequest), and task 17.1 owns the assertion that they reach
    // validation and get the specified rejection.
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

  // PR #24 review round 1, should fix 5: type-level checks. If a fault response could carry these
  // fields, the @ts-expect-error line would be unused and typecheck would fail.
  it('a fault response cannot carry an outcome, results or a duration (type level)', () => {
    const fault = { category: 'engine', code: 'restore_exception' } as const;
    // @ts-expect-error a fault carries no outcome (the error now sits on the declaration, because the property is typed never)
    const withOutcome: EngineResponse = {
      id: 1,
      type: 'fault',
      fault,
      outcome: { results: [], runDurationMs: 1 },
    };
    const withResults: EngineResponse = {
      id: 1,
      type: 'fault',
      fault,
      // @ts-expect-error a fault carries no Cell_Results
      results: [],
    };
    const withDuration: EngineResponse = {
      id: 1,
      type: 'fault',
      fault,
      // @ts-expect-error a fault carries no Run_Duration
      runDurationMs: 1,
    };
    const importWithOutcome: ImportResponse = {
      id: 1,
      type: 'fault',
      fault,
      // @ts-expect-error a fault carries no outcome
      outcome: { results: [], runDurationMs: 1 },
    };
    expect([withOutcome, withResults, withDuration, importWithOutcome]).toHaveLength(4);
  });

  // PR #24 review round 1, blocking 2: ImportResponse has no timeout variant (task 11.1, Decision 10).
  it('an import response cannot carry import_timeout, read_timeout or fetch_timeout (type level)', () => {
    const importTimeout: ImportResponse = {
      id: 1,
      type: 'import_rejected',
      // @ts-expect-error import_timeout is produced only by the ImportClient
      rejection: { code: 'import_timeout', limitMs: 30000 },
    };
    const readTimeout: ImportResponse = {
      id: 1,
      type: 'import_rejected',
      // @ts-expect-error read_timeout is produced only on the main thread
      rejection: { code: 'read_timeout', step: 'reading the file', limitMs: 15000 },
    };
    const fetchTimeout: ImportResponse = {
      id: 1,
      type: 'import_rejected',
      // @ts-expect-error fetch_timeout is produced only on the main thread
      rejection: { code: 'fetch_timeout', step: 'fetching the sample', limitMs: 15000 },
    };
    expect([importTimeout, readTimeout, fetchTimeout]).toHaveLength(3);
  });

  // PR #24 review round 2, blocking 1: a spread from a prebuilt reply must not carry a run outcome
  // into a branch that has none.
  it('PR #24 review round 2, blocking 1: a fault or other non-run reply cannot keep the outcome through a spread (type level)', () => {
    const ranReply: Extract<EngineResponse, { type: 'ran' }> = {
      id: 1,
      type: 'ran',
      outcome: { results: [{ kind: 'value', value: 4 }], runDurationMs: 1.5 },
    };
    const fault = { category: 'engine', code: 'restore_exception' } as const;
    // @ts-expect-error a fault built from a ran reply keeps outcome, which a fault must not carry
    const derivedFault: EngineResponse = { ...ranReply, type: 'fault', fault };
    // @ts-expect-error a rejected reply carries no outcome
    const derivedRejected: EngineResponse = { ...ranReply, type: 'rejected', rejection: { code: 'no_workbook' } };
    // @ts-expect-error a loaded reply carries no outcome
    const derivedLoaded: EngineResponse = { ...ranReply, type: 'loaded', summary: { fileName: 'b', sheets: [] }, findings: [] };
    // @ts-expect-error a partial reply carries no outcome
    const derivedPartial: EngineResponse = { ...ranReply, type: 'partial', partialLoad: { kind: 'partialLoad', fileName: 'b', failedSheets: [], text: 't' } };
    // @ts-expect-error an import fault built from a ran reply keeps outcome
    const derivedImportFault: ImportResponse = { ...ranReply, type: 'fault', fault };
    expect([derivedFault, derivedRejected, derivedLoaded, derivedPartial, derivedImportFault]).toHaveLength(5);
  });

  // PR #24 review round 2, should fix 4: page-only rejections cannot come from the Import_Worker.
  it('PR #24 review round 2, should fix 4: an import response cannot carry multiple_files or fetch_failed (type level)', () => {
    const multipleFiles: ImportResponse = {
      id: 1,
      type: 'import_rejected',
      // @ts-expect-error multiple_files is detected on the page before any import starts
      rejection: { code: 'multiple_files', count: 2 },
    };
    const fetchFailed: ImportResponse = {
      id: 1,
      type: 'import_rejected',
      // @ts-expect-error fetch_failed means no import starts
      rejection: { code: 'fetch_failed', step: 'fetching the sample' },
    };
    const shared: ImportRejection[] = [
      { code: 'multiple_files', count: 2 },
      { code: 'fetch_failed', step: 'fetching the sample' },
    ];
    expect([multipleFiles, fetchFailed]).toHaveLength(2);
    expect(shared).toHaveLength(2);
  });

  it('the shared ImportRejection still has the three timeout codes (the client uses them)', () => {
    const rejections: ImportRejection[] = [
      { code: 'import_timeout', limitMs: 30000 },
      { code: 'read_timeout', step: 'reading the file', limitMs: 15000 },
      { code: 'fetch_timeout', step: 'fetching the sample', limitMs: 15000 },
    ];
    expect(rejections).toHaveLength(3);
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
      'rules_exception',
    ];
    expect([...FAULT_CODES]).toEqual(codes);
    expect([...FAULT_CATEGORIES]).toEqual(['engine', 'import', 'protocol', 'rules']);
  });
});
