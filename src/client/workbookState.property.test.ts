import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Finding } from '../model/findings';
import type { EngineFailure, FaultCode, ImportRejection } from '../model/rejections';
import { describePartialLoad } from '../model/summary';
import type { PartialLoadMessage } from '../model/summary';
import { initialWorkbookState, workbookReducer } from './workbookState';
import type { LoadedWorkbook, WorkbookState } from './workbookState';

// Feature: workbook-import-formula-runner, Property 26: Workbook state follows the open history
// Validates: Requirements 1.5, 1.6, 3.8, 3.9, 3.10, 3.13, 3.16, 14.1, 14.6
// This file runs through Vitest in the container (the session is headless); it is not a run in the
// Kiro IDE. The reducer is pure, so the property covers its rules, not the service that calls it
// (task 20.10). The coverage floors read the fixed examples and a fixed-seed sample, not the
// random run.

type Attempt =
  | { type: 'rejected'; rejection: ImportRejection }
  | { type: 'partial'; partialLoad: PartialLoadMessage }
  | { type: 'loaded'; workbook: LoadedWorkbook }
  | { type: 'engineFailed'; failure: EngineFailure };

const REJECTIONS: ImportRejection[] = [
  { code: 'bad_extension', received: '.csv', accepted: ['.xlsx', '.xlsm'] },
  { code: 'not_workbook' },
  { code: 'unreadable' },
  { code: 'password_protected' },
  { code: 'too_large', bytes: 10485761, limitBytes: 10485760 },
  { code: 'empty' },
  { code: 'multiple_files', count: 2 },
  { code: 'import_timeout', limitMs: 30000 },
  { code: 'read_timeout', step: 'reading the file', limitMs: 15000 },
  { code: 'fetch_timeout', step: 'fetching the sample', limitMs: 15000 },
  { code: 'fetch_failed', step: 'fetching the sample' },
];

const FAILURES: EngineFailure[] = [
  { kind: 'worker_error' },
  { kind: 'worker_terminated' },
  { kind: 'timeout', afterMs: 10000 },
  { kind: 'fault', code: 'run_exception' satisfies FaultCode },
  { kind: 'unsupported_browser', missing: 'Web Workers' },
];

const arbFinding: fc.Arbitrary<Finding> = fc
  .string({ maxLength: 12 })
  .map((message): Finding => ({ kind: 'outOfScope', feature: 'macros', message }));

const arbLoaded: fc.Arbitrary<LoadedWorkbook> = fc
  .record({
    fileName: fc.string({ minLength: 1, maxLength: 8 }),
    findings: fc.array(arbFinding, { maxLength: 3 }),
  })
  .map(({ fileName, findings }): LoadedWorkbook => ({ summary: { fileName, sheets: [] }, findings }));

const arbPartial: fc.Arbitrary<PartialLoadMessage> = fc
  .string({ minLength: 1, maxLength: 8 })
  .map((fileName) => describePartialLoad(fileName, [{ name: 'S', reason: 'too_large' }]));

const arbAttempt: fc.Arbitrary<Attempt> = fc.oneof(
  fc.constantFrom(...REJECTIONS).map((rejection): Attempt => ({ type: 'rejected', rejection })),
  arbPartial.map((partialLoad): Attempt => ({ type: 'partial', partialLoad })),
  arbLoaded.map((workbook): Attempt => ({ type: 'loaded', workbook })),
  fc.constantFrom(...FAILURES).map((failure): Attempt => ({ type: 'engineFailed', failure })),
);

const arbHistory: fc.Arbitrary<Attempt[]> = fc.array(arbAttempt, { maxLength: 12 });

function toEvent(attempt: Attempt): Parameters<typeof workbookReducer>[1] {
  switch (attempt.type) {
    case 'rejected':
      return { type: 'importRejected', rejection: attempt.rejection };
    case 'partial':
      return { type: 'partial', partialLoad: attempt.partialLoad };
    case 'loaded':
      return { type: 'loaded', workbook: attempt.workbook };
    case 'engineFailed':
      return { type: 'engineFailed', failure: attempt.failure };
  }
}

// The reference model, written from the property text and not from the reducer: it keeps the last
// loaded workbook since the last engine failure and the outcome of the latest attempt only.
function reference(history: Attempt[]): WorkbookState {
  let current: LoadedWorkbook | null = null;
  let latest: Attempt | null = null;
  for (const attempt of history) {
    if (attempt.type === 'loaded') current = attempt.workbook;
    if (attempt.type === 'engineFailed') current = null;
    latest = attempt;
  }
  return {
    phase: current ? 'ready' : 'empty',
    current,
    partialLoad: latest?.type === 'partial' ? latest.partialLoad : null,
    rejection: latest?.type === 'rejected' ? latest.rejection : null,
    engineFailure: latest?.type === 'engineFailed' ? latest.failure : null,
  };
}

// Plays every attempt as an open (openStarted, then its outcome) and checks the state against the
// reference after the open starts and after the outcome.
function playAndCheck(history: Attempt[]): WorkbookState {
  let state = initialWorkbookState;
  for (let index = 0; index < history.length; index += 1) {
    const before = reference(history.slice(0, index));
    state = workbookReducer(state, { type: 'openStarted' });
    expect(state).toEqual({
      phase: 'loading',
      current: before.current,
      partialLoad: null,
      rejection: null,
      engineFailure: null,
    });
    const attempt = history[index] as Attempt;
    state = workbookReducer(state, toEvent(attempt));
    expect(state).toEqual(reference(history.slice(0, index + 1)));
    expect(state.current).toBe(reference(history.slice(0, index + 1)).current);
  }
  return state;
}

const loadedA: LoadedWorkbook = { summary: { fileName: 'a.xlsx', sheets: [] }, findings: [] };
const loadedB: LoadedWorkbook = {
  summary: { fileName: 'b.xlsx', sheets: [] },
  findings: [{ kind: 'outOfScope', feature: 'macros', message: 'm' }],
};
const somePartial: PartialLoadMessage = describePartialLoad('c.xlsx', [{ name: 'S', reason: 'too_large' }]);
const rejectionAttempts: Attempt[] = REJECTIONS.map((rejection): Attempt => ({ type: 'rejected', rejection }));

const EXAMPLES: Attempt[][] = [
  [],
  ...rejectionAttempts.map((attempt): Attempt[] => [attempt]),
  ...rejectionAttempts.map((attempt): Attempt[] => [{ type: 'loaded', workbook: loadedA }, attempt]),
  [{ type: 'partial', partialLoad: somePartial }],
  [{ type: 'loaded', workbook: loadedA }, { type: 'partial', partialLoad: somePartial }],
  [{ type: 'partial', partialLoad: somePartial }, { type: 'rejected', rejection: REJECTIONS[2] as ImportRejection }],
  [{ type: 'loaded', workbook: loadedA }, { type: 'loaded', workbook: loadedB }],
  [{ type: 'loaded', workbook: loadedA }, { type: 'engineFailed', failure: FAILURES[0] as EngineFailure }],
  [
    { type: 'loaded', workbook: loadedA },
    { type: 'engineFailed', failure: FAILURES[1] as EngineFailure },
    { type: 'rejected', rejection: REJECTIONS[7] as ImportRejection },
  ],
  [
    { type: 'loaded', workbook: loadedA },
    { type: 'engineFailed', failure: FAILURES[2] as EngineFailure },
    { type: 'loaded', workbook: loadedB },
    { type: 'partial', partialLoad: somePartial },
  ],
];

describe('Property 26: Workbook state follows the open history', () => {
  it('the state equals the reference model after every open', () => {
    fc.assert(
      fc.property(arbHistory, (history) => {
        playAndCheck(history);
      }),
      { numRuns: 200, examples: EXAMPLES.map((history) => [history] as [Attempt[]]) },
    );
  });

  it('the fixed examples and a fixed-seed sample cover every rejection code and each reducer rule, whatever the seed', () => {
    const sample = fc.sample(arbHistory, { seed: 26, numRuns: 300 });
    const all = [...EXAMPLES, ...sample];
    const codes = new Set<string>();
    let partialNoWorkbook = false;
    let rejectNoWorkbook = false;
    let rejectKeepsWorkbook = false;
    let partialKeepsWorkbook = false;
    let failureDiscards = false;
    let partialThenNextOpen = false;
    for (const history of all) {
      for (let index = 0; index < history.length; index += 1) {
        const attempt = history[index] as Attempt;
        const loadedBefore = reference(history.slice(0, index)).current !== null;
        if (attempt.type === 'rejected') {
          codes.add(attempt.rejection.code);
          if (loadedBefore) rejectKeepsWorkbook = true;
          else rejectNoWorkbook = true;
        }
        if (attempt.type === 'partial') {
          if (loadedBefore) partialKeepsWorkbook = true;
          else partialNoWorkbook = true;
          if (history[index + 1] !== undefined) partialThenNextOpen = true;
        }
        if (attempt.type === 'engineFailed' && loadedBefore) failureDiscards = true;
      }
    }
    expect([...codes].sort()).toEqual(REJECTIONS.map((r) => r.code).sort());
    expect({
      partialNoWorkbook,
      rejectNoWorkbook,
      rejectKeepsWorkbook,
      partialKeepsWorkbook,
      failureDiscards,
      partialThenNextOpen,
    }).toEqual({
      partialNoWorkbook: true,
      rejectNoWorkbook: true,
      rejectKeepsWorkbook: true,
      partialKeepsWorkbook: true,
      failureDiscards: true,
      partialThenNextOpen: true,
    });
  });
});
