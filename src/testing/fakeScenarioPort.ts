import type { ScenarioPort, PortResult } from '../rules/check/context';
import type { ScenarioRejection } from '../model/rejections';
import type { CellResult, InputAssignment, ScenarioRequest } from '../model/results';

// A sheet function as plain data: a table of rows over the input slots. The first row whose
// conditions all hold answers; otherwise the default answers. Output i takes answer i modulo the
// answer count. Plain data, so a failing table shrinks row by row.

export interface SheetFunctionRow {
  /** Every assignment here must appear, with the same value, in the request's inputs. */
  readonly when: readonly InputAssignment[];
  /** Never empty. */
  readonly then: readonly CellResult[];
}

export interface SheetFunction {
  readonly rows: readonly SheetFunctionRow[];
  /** Never empty. */
  readonly otherwise: readonly CellResult[];
}

function holds(condition: InputAssignment, inputs: readonly InputAssignment[]): boolean {
  return inputs.some(
    (a) =>
      a.sheet === condition.sheet && a.address === condition.address && a.value === condition.value,
  );
}

export function evalSheetFunction(fn: SheetFunction, request: ScenarioRequest): CellResult[] {
  const row = fn.rows.find((r) => r.when.every((c) => holds(c, request.inputs)));
  const answers = row === undefined ? fn.otherwise : row.then;
  return request.outputs.map((_, i): CellResult => {
    const answer = answers[i % answers.length];
    return answer === undefined ? { kind: 'value', value: 0 } : structuredClone(answer);
  });
}

// A double for the scenario port (design, Test doubles). It answers from a plain-data sheet function,
// logs every request in order, and can inject one failure at a chosen run. Runs are counted from 1 in
// the order the requests arrive.

export interface FakeScenarioPortOptions {
  readonly fn: SheetFunction;
  /** Reject the request of this run with the given rejection. */
  readonly rejectAt?: { readonly run: number; readonly rejection: ScenarioRejection };
  /** Fail the engine at this run. */
  readonly engineFailAt?: number;
  /** Answer every output of this run with a cannot-test result. */
  readonly cannotTestAt?: number;
  /** Hold the answer of this run until `release()` is called. */
  readonly lateAt?: number;
}

export class FakeScenarioPort implements ScenarioPort {
  /** Every request received, in order. Each entry is a copy, so later changes do not alter it. */
  readonly log: ScenarioRequest[] = [];
  private readonly options: FakeScenarioPortOptions;
  private releaseLate: (() => void) | undefined;
  private lateGate: Promise<void> | undefined;

  constructor(options: FakeScenarioPortOptions) {
    this.options = options;
  }

  /** Lets a held answer (`lateAt`) go. Does nothing when none is held. */
  release(): void {
    this.releaseLate?.();
  }

  async run(request: ScenarioRequest): Promise<PortResult> {
    this.log.push(structuredClone(request));
    const run = this.log.length;
    const { options } = this;

    if (options.lateAt === run) {
      this.lateGate = new Promise<void>((resolve) => {
        this.releaseLate = resolve;
      });
      await this.lateGate;
    }
    if (options.engineFailAt === run) return { kind: 'engineFailed' };
    if (options.rejectAt !== undefined && options.rejectAt.run === run) {
      return { kind: 'rejected', rejection: options.rejectAt.rejection };
    }
    if (options.cannotTestAt === run) {
      const results: CellResult[] = request.outputs.map(
        (): CellResult => ({ kind: 'cannotTest', reasons: [{ type: 'unparsable' }] }),
      );
      return { kind: 'outcome', outcome: { results, runDurationMs: 0 } };
    }
    return {
      kind: 'outcome',
      outcome: { results: evalSheetFunction(options.fn, request), runDurationMs: 0 },
    };
  }
}
