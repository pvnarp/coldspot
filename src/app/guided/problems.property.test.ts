import fc from 'fast-check';
import { describe, it } from 'vitest';
import { describeEngineFailure, describeImportRejection } from '../../model/rejections';
import type { EngineFailure, FaultCode, ImportRejection } from '../../model/rejections';
import { problemFor } from './problems';

// Feature: guided-check-ui, Property 20: A File_Problem shows spec 1's text and a fix
// Validates: Requirements 4.5, 4.9
// Limit: pure function over generated values. The oracle is spec 1's own text functions.

const MARKER = 'MARKER_7f3a';
const arbName = fc.string({ maxLength: 12 }).map((s) => `${MARKER}${s}`);

const arbRejection: fc.Arbitrary<ImportRejection> = fc.oneof(
  arbName.map((received): ImportRejection => ({ code: 'bad_extension', received, accepted: ['.xlsx', '.xlsm'] })),
  fc.constant<ImportRejection>({ code: 'not_workbook' }),
  fc.constant<ImportRejection>({ code: 'unreadable' }),
  fc.constant<ImportRejection>({ code: 'password_protected' }),
  fc.integer({ min: 10485761, max: 2_000_000_000 }).map((bytes): ImportRejection => ({ code: 'too_large', bytes, limitBytes: 10485760 })),
  fc.constant<ImportRejection>({ code: 'empty' }),
  fc.integer({ min: 2, max: 50 }).map((count): ImportRejection => ({ code: 'multiple_files', count })),
  fc.constant<ImportRejection>({ code: 'import_timeout', limitMs: 30000 }),
  fc.constant<ImportRejection>({ code: 'read_timeout', step: 'reading the file', limitMs: 15000 }),
  fc.constant<ImportRejection>({ code: 'fetch_timeout', step: 'fetching the sample', limitMs: 15000 }),
  fc.constant<ImportRejection>({ code: 'fetch_failed', step: 'fetching the sample' }),
);

const FAULTS: readonly FaultCode[] = [
  'load_exception',
  'run_exception',
  'restore_exception',
  'out_of_memory',
  'license',
  'unexpected_message',
  'network_disabled',
  'rules_exception',
];

const arbFailure: fc.Arbitrary<EngineFailure> = fc.oneof(
  fc.constant<EngineFailure>({ kind: 'worker_error' }),
  fc.constant<EngineFailure>({ kind: 'timeout', afterMs: 10000 }),
  fc.constantFrom(...FAULTS).map((code): EngineFailure => ({ kind: 'fault', code })),
  fc.constant<EngineFailure>({ kind: 'unsupported_browser', missing: 'Web Workers' }),
);

describe('Property 20: A File_Problem shows spec 1\'s text and a fix', () => {
  it('an Import_Rejection gives the unchanged text and a fix with no marker', () => {
    fc.assert(
      fc.property(arbRejection, (rejection) => {
        const problem = problemFor(rejection);
        return (
          problem.text === describeImportRejection(rejection) &&
          problem.fix.length > 0 &&
          !problem.fix.includes(MARKER) &&
          !problem.fix.includes(String(Object.values(rejection).find((v) => typeof v === 'number') ?? '\u0000x'))
        );
      }),
      { numRuns: 200 },
    );
  });

  it('an Engine_Failure gives the unchanged text and a non-empty fix with no code name', () => {
    fc.assert(
      fc.property(arbFailure, (failure) => {
        const problem = problemFor(failure);
        const code = failure.kind === 'fault' ? failure.code : '\u0000none';
        return (
          problem.text === describeEngineFailure(failure) &&
          problem.fix.length > 0 &&
          !problem.fix.includes(code) &&
          !problem.text.includes(code)
        );
      }),
      { numRuns: 200 },
    );
  });
});
