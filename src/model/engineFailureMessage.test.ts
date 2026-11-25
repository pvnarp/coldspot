import { describe, expect, it } from 'vitest';
import { describeEngineFailure, type EngineFailure, type FaultCode } from './rejections';

const FAULT_CODES: FaultCode[] = [
  'load_exception',
  'run_exception',
  'restore_exception',
  'out_of_memory',
  'license',
  'unexpected_message',
  'network_disabled',
];

const GENERIC_FAULT = 'The engine stopped because of an internal fault. Open the file again.';
const MARKER = 'MARKER_7f3a_library_text';

const NON_FAULT: Array<[EngineFailure, string]> = [
  [{ kind: 'worker_error' }, GENERIC_FAULT],
  [
    { kind: 'worker_terminated' },
    'The engine stopped because its worker ended unexpectedly. Open the file again.',
  ],
  [
    { kind: 'timeout', afterMs: 10000 },
    'The engine stopped because it did not answer within 10 seconds. Open the file again.',
  ],
];

describe('describeEngineFailure for load and run failures (13.6, 7.9)', () => {
  it.each(NON_FAULT)('gives the exact text for %j', (failure, text) => {
    expect(describeEngineFailure(failure)).toBe(text);
  });

  it.each(FAULT_CODES)('gives one generic internal-fault text for fault code %s', (code) => {
    const text = describeEngineFailure({ kind: 'fault', code });
    expect(text).toBe(GENERIC_FAULT);
    // The text holds no fault code, with or without the underscore.
    expect(text).not.toContain(code);
    expect(text).not.toContain(code.replace(/_/g, ' '));
  });

  it('names the failure, says the engine stopped and asks to open the file again', () => {
    const failures: EngineFailure[] = [
      ...NON_FAULT.map(([failure]) => failure),
      ...FAULT_CODES.map((code): EngineFailure => ({ kind: 'fault', code })),
    ];
    for (const failure of failures) {
      const text = describeEngineFailure(failure);
      expect(text.startsWith('The engine stopped because ')).toBe(true);
      expect(text.endsWith('Open the file again.')).toBe(true);
    }
  });

  it('keeps the unsupported browser text on the same fixed words', () => {
    expect(describeEngineFailure({ kind: 'unsupported_browser', missing: 'Web Workers' })).toBe(
      'The engine could not start because this browser does not support Web Workers. Open the file again in a browser that supports Web Workers.',
    );
  });

  it('returns equal output for the same failure in a load and in a run (no phase argument)', () => {
    expect(describeEngineFailure.length).toBe(1);
    const failures: EngineFailure[] = [
      ...NON_FAULT.map(([failure]) => failure),
      ...FAULT_CODES.map((code): EngineFailure => ({ kind: 'fault', code })),
    ];
    for (const failure of failures) {
      const duringLoad = describeEngineFailure({ ...failure });
      const duringRun = describeEngineFailure({ ...failure });
      expect(duringLoad).toBe(duringRun);
    }
  });

  it('holds no library message text or marker when the failure is built from an error', () => {
    const error = new Error(`library says ${MARKER} at cell A1`);
    // A failure object that carries the error text on extra fields, as a careless caller might build it.
    const carriers: unknown[] = [
      { kind: 'worker_error', message: error.message, error },
      { kind: 'worker_terminated', message: error.message, error },
      { kind: 'timeout', afterMs: 10000, message: error.message, error },
      ...FAULT_CODES.map((code) => ({ kind: 'fault', code, message: error.message, error })),
      { kind: 'unsupported_browser', missing: 'Web Workers', message: error.message, error },
    ];
    for (const carrier of carriers) {
      const text = describeEngineFailure(carrier as EngineFailure);
      expect(text).not.toContain(MARKER);
      expect(text).not.toContain('library says');
      expect(text).not.toContain('A1');
      expect(JSON.stringify(text)).not.toContain(MARKER);
    }
    // Fault codes smuggled into the code field never print as the code either.
    const odd = describeEngineFailure({ kind: 'fault', code: MARKER as FaultCode });
    expect(odd).toBe(GENERIC_FAULT);
  });
});
