// The run context of one rule check (task 13.4; design Decisions R1 and R7).
//
// `CheckContext.send` is the only way the controller reaches the engine. It answers repeats from the
// cache, drops work for a stale rule, waits while a file opens, runs one request at a time, yields
// to the page every 50 ms, and counts probe, Reference and narrowing runs separately.

import type { ScenarioRejection } from '../../model/rejections';
import type { ScenarioOutcome, ScenarioRequest } from '../../model/results';
import type { CellIndex } from '../cellIndex';
import type { CheckConfig, RuleId, RuleResult } from '../types';

export type PortResult =
  | { kind: 'outcome'; outcome: ScenarioOutcome }
  | { kind: 'rejected'; rejection: ScenarioRejection }
  | { kind: 'engineFailed' };

export interface ScenarioPort {
  run(request: ScenarioRequest): Promise<PortResult>;
}

/** The members of the rules state's `RulesEvent` that a check reports. */
export type CheckEvent =
  | { type: 'ruleStarted'; checkId: number; id: RuleId }
  | { type: 'ruleChecked'; checkId: number; id: RuleId; revision: number; result: RuleResult }
  | { type: 'checkPaused'; checkId: number; paused: boolean }
  | { type: 'checkEnded'; checkId: number };

export interface CheckDeps {
  readonly port: ScenarioPort;
  readonly index: CellIndex;
  readonly config: CheckConfig;
  readonly clock: () => number;
  readonly yieldToPage: () => Promise<void>;
  readonly untilNotLoading: () => Promise<void>;
  readonly isCurrent: (ruleId: RuleId, revision: number) => boolean;
  readonly report: (event: CheckEvent) => void;
  /** The id of this Check. The design's `runCheck(deps, rules)` has no id and events need one. */
  readonly checkId: number;
}

export type CheckEnd = 'finished' | 'stale' | 'engineFailed';

/** Why a run is sent: a Probe, a Reference run, or a narrowing step. Each has its own counter. */
export type RunPurpose = 'probe' | 'reference' | 'narrowing';

export interface RunCounts {
  probe: number;
  reference: number;
  narrowing: number;
}

/** What `send` gives back. A result from the cache has `cached: true` and was not sent. */
export type SendResult =
  | { kind: 'outcome'; outcome: ScenarioOutcome; cached: boolean }
  | { kind: 'rejected'; rejection: ScenarioRejection; cached: boolean }
  | { kind: 'engineFailed' }
  | { kind: 'stale' };

/** The time between yields to the page, in milliseconds (design Decision R1). */
export const YIELD_INTERVAL_MS = 50;

type CachedResult = Extract<PortResult, { kind: 'outcome' | 'rejected' }>;

/**
 * Remembers each answered request. The key is the assignments sorted by sheet and address, then the
 * outputs in the order asked. Outputs are not sorted, because the answer lists results in that order.
 */
export class RunCache {
  private readonly entries = new Map<string, CachedResult>();

  static keyOf(request: ScenarioRequest): string {
    const inputs = request.inputs
      .map((a) => [a.sheet, a.address, typeof a.value, String(a.value)])
      .sort(compareTuples);
    const outputs = request.outputs.map((o) => [o.sheet, o.address]);
    return JSON.stringify([inputs, outputs]);
  }

  get(request: ScenarioRequest): CachedResult | undefined {
    return this.entries.get(RunCache.keyOf(request));
  }

  set(request: ScenarioRequest, result: CachedResult): void {
    this.entries.set(RunCache.keyOf(request), result);
  }

  get size(): number {
    return this.entries.size;
  }
}

function compareTuples(a: readonly string[], b: readonly string[]): number {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const x = a[i] ?? '';
    const y = b[i] ?? '';
    if (x < y) return -1;
    if (x > y) return 1;
  }
  return 0;
}

export class CheckContext {
  readonly counts: RunCounts = { probe: 0, reference: 0, narrowing: 0 };
  private readonly cache: RunCache;
  private inFlight = false;
  private lastYield: number;

  constructor(
    readonly deps: CheckDeps,
    readonly ruleId: RuleId,
    readonly revision: number,
    cache: RunCache = new RunCache(),
  ) {
    this.cache = cache;
    this.lastYield = deps.clock();
  }

  private current(): boolean {
    return this.deps.isCurrent(this.ruleId, this.revision);
  }

  async send(request: ScenarioRequest, purpose: RunPurpose): Promise<SendResult> {
    if (this.inFlight) {
      throw new Error('internal: a second send started before the first settled');
    }
    this.inFlight = true;
    try {
      const hit = this.cache.get(request);
      if (hit !== undefined) return { ...hit, cached: true };
      if (!this.current()) return { kind: 'stale' };
      await this.deps.untilNotLoading();
      if (!this.current()) return { kind: 'stale' };

      const result = await this.deps.port.run(request);
      this.counts[purpose] += 1;
      if (result.kind === 'engineFailed') return { kind: 'engineFailed' };
      this.cache.set(request, result);

      const now = this.deps.clock();
      if (now - this.lastYield >= YIELD_INTERVAL_MS) {
        await this.deps.yieldToPage();
        this.lastYield = this.deps.clock();
      }
      if (!this.current()) return { kind: 'stale' };
      return { ...result, cached: false };
    } finally {
      this.inFlight = false;
    }
  }
}
