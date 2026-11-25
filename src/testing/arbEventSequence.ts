import fc from 'fast-check';
import { buildEngine } from '../engine/hyperformulaAdapter';
import type { EngineInstance } from '../engine/hyperformulaAdapter';
import { FormulaEngine } from '../engine/FormulaEngine';
import { WORKER_FAULT_CODES } from '../worker/protocol';
import type { FaultCode } from '../worker/protocol';

// Generator for the engine client tests (Property 27, task 20.2). A sequence is a list of rounds. A
// round issues a batch of load and run requests at once, so all but the first wait in the queue,
// and injects at most one fault into the request at `faultAt`. A `faultAt` at or beyond the batch
// length injects nothing.

export type InjectedFault =
  | { kind: 'none' }
  | { kind: 'error' } // the worker emits an `error` event
  | { kind: 'messageerror' } // the worker emits a `messageerror` event
  | { kind: 'terminated' } // the worker is terminated from outside and never answers
  | { kind: 'silent' } // the worker never answers
  | { kind: 'fault'; code: FaultCode; idMatches: boolean } // a fault answer, with the request id or with id 0
  | { kind: 'restoreThrows' } // the restore batch after a run throws
  | { kind: 'restoreDiffers' }; // a restored cell reads back a different value

export type FaultKind = InjectedFault['kind'];

export const FAULT_KINDS: readonly FaultKind[] = [
  'none',
  'error',
  'messageerror',
  'terminated',
  'silent',
  'fault',
  'restoreThrows',
  'restoreDiffers',
];

export type RequestStep = { kind: 'load'; constant: number } | { kind: 'run' };

export interface Round {
  requests: RequestStep[];
  faultAt: number;
  fault: InjectedFault;
}

export type EventSequence = Round[];

const arbRequestStep: fc.Arbitrary<RequestStep> = fc.oneof(
  fc.integer({ min: 0, max: 1000 }).map((constant): RequestStep => ({ kind: 'load', constant })),
  fc.constant<RequestStep>({ kind: 'run' }),
  fc.constant<RequestStep>({ kind: 'run' }),
);

const arbFault: fc.Arbitrary<InjectedFault> = fc.oneof(
  fc.constant<InjectedFault>({ kind: 'none' }),
  fc.constant<InjectedFault>({ kind: 'error' }),
  fc.constant<InjectedFault>({ kind: 'messageerror' }),
  fc.constant<InjectedFault>({ kind: 'terminated' }),
  fc.constant<InjectedFault>({ kind: 'silent' }),
  // A worker can send only the worker codes (PR #42 review round 1, blocking; owner call "Yes, use
  // worker codes", Nov 25).
  fc
    .tuple(fc.constantFrom(...WORKER_FAULT_CODES), fc.boolean())
    .map(([code, idMatches]): InjectedFault => ({ kind: 'fault', code, idMatches })),
  fc.constant<InjectedFault>({ kind: 'restoreThrows' }),
  fc.constant<InjectedFault>({ kind: 'restoreDiffers' }),
);

const arbRound: fc.Arbitrary<Round> = fc.record({
  requests: fc.array(arbRequestStep, { minLength: 1, maxLength: 4 }),
  faultAt: fc.integer({ min: 0, max: 4 }),
  fault: arbFault,
});

export const arbEventSequence: fc.Arbitrary<EventSequence> = fc.array(arbRound, { minLength: 1, maxLength: 6 });

// An engine whose restore after a run fails when `armed.mode` says so (7.9). The restore is the
// second `setCells` call of a run; the count restarts after each load. `armed.mode` is read at
// that call, so a test arms it just before the run it wants to break.
export interface RestoreSwitch {
  mode: 'none' | 'throws' | 'differs';
}

export function armableRestoreEngine(armed: RestoreSwitch): FormulaEngine {
  const state = { calls: 0 };
  const engine = new FormulaEngine({
    build: (sheets, config, names) => {
      const real = buildEngine(sheets, config, names);
      const wrapped: EngineInstance = {
        ...real,
        setCells: (writes) => {
          state.calls += 1;
          // Every run of these tests writes its inputs (call 1) and then restores them (call 2),
          // so an even call is a restore. (`restoreFailingEngine` counts to 2 once per load and
          // so only breaks the first run after a load.)
          const restoring = state.calls % 2 === 0;
          if (restoring && armed.mode === 'throws') throw new Error('FAKE-RESTORE-FAILURE');
          real.setCells(writes);
          const first = writes[0];
          if (restoring && armed.mode === 'differs' && first !== undefined) {
            real.setCells([{ address: first.address, content: 999 }]);
          }
        },
      };
      return wrapped;
    },
  });
  const originalLoad = engine.load.bind(engine);
  engine.load = (model, notices): ReturnType<FormulaEngine['load']> => {
    const outcome = originalLoad(model, notices);
    state.calls = 0;
    return outcome;
  };
  return engine;
}
