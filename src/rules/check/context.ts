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
  /** Scenarios sent so far for the running rule, and the Probe_Budget. At most one per 100 ms (Requirement 30.7). */
  | { type: 'ruleProgress'; checkId: number; id: RuleId; tried: number; total: number }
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
  /**
   * True while a file opens (`phase` is loading). `send` reads it right before posting, so a second
   * open that starts while the Check waits is waited for too (PR #49 review round 1, blocking 2).
   */
  readonly isLoading: () => boolean;
  readonly isCurrent: (ruleId: RuleId, revision: number) => boolean;
  /**
   * True while this Check is the store's running Check on the same workbook. False once the
   * workbook is replaced or the Check has ended, so the controller stops and sends nothing more
   * (PR #49 review round 1, blocking 3).
   */
  readonly isCheckCurrent: () => boolean;
  readonly report: (event: CheckEvent) => void;
  /** The id of this Check. The design's `runCheck(deps, rules)` has no id and events need one. */
  readonly checkId: number;
  /**
   * True for the sample run: after the first break a rule still sends the rest of its Probe_Budget,
   * so the scenario count that the Checking screen shows is real. The finding does not change.
   */
  readonly exhaustBudget?: boolean;
}

export type CheckEnd = 'finished' | 'stale' | 'engineFailed';

/**
 * Why a run is sent: the Baseline_Run, a Probe, a Reference run, or a narrowing step. Each has its
 * own counter, so the controller counts the Baseline_Run once in Scenarios_Tried and in neither
 * budget (design Decision R7, "Counting"; PR #48 review round 1, blocking 4).
 */
export type RunPurpose = 'baseline' | 'probe' | 'reference' | 'narrowing';

export interface RunCounts {
  baseline: number;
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
/** The least time between two progress reports of one rule, in milliseconds (Requirement 30.7). */
export const PROGRESS_INTERVAL_MS = 100;

type CachedResult = Extract<PortResult, { kind: 'outcome' | 'rejected' }>;

/**
 * Remembers each answered request. The key is the assignments sorted by sheet and address, then the
 * outputs in the order asked. Outputs are not sorted, because the answer lists results in that order.
 * A rejection names positions in the request, so it is replayed only for the same assignments in the
 * same order; another order is sent again (PR #48 review round 1, should fix 5). Each key keeps one
 * outcome, shared by every order, and one rejection per exact order, so a later answer for another
 * order never evicts an earlier one (PR #48 review round 2, should fix 1).
 */
export class RunCache {
  private readonly entries = new Map<
    string,
    { outcome?: CachedResult; rejections: Map<string, CachedResult> }
  >();

  static keyOf(request: ScenarioRequest): string {
    const inputs = request.inputs
      .map((a) => [a.sheet, a.address, typeof a.value, String(a.value)])
      .sort(compareTuples);
    const outputs = request.outputs.map((o) => [o.sheet, o.address]);
    return JSON.stringify([inputs, outputs]);
  }

  private static exactKeyOf(request: ScenarioRequest): string {
    return JSON.stringify(request.inputs.map((a) => [a.sheet, a.address, typeof a.value, String(a.value)]));
  }

  get(request: ScenarioRequest): CachedResult | undefined {
    const entry = this.entries.get(RunCache.keyOf(request));
    if (entry === undefined) return undefined;
    return entry.rejections.get(RunCache.exactKeyOf(request)) ?? entry.outcome;
  }

  set(request: ScenarioRequest, result: CachedResult): void {
    const key = RunCache.keyOf(request);
    let entry = this.entries.get(key);
    if (entry === undefined) {
      entry = { rejections: new Map() };
      this.entries.set(key, entry);
    }
    if (result.kind === 'rejected') entry.rejections.set(RunCache.exactKeyOf(request), result);
    else entry.outcome = result;
  }

  /** The number of answers kept: one per outcome and one per rejected order. */
  get size(): number {
    let n = 0;
    for (const entry of this.entries.values()) n += (entry.outcome === undefined ? 0 : 1) + entry.rejections.size;
    return n;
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
  readonly counts: RunCounts = { baseline: 0, probe: 0, reference: 0, narrowing: 0 };
  private readonly cache: RunCache;
  private inFlight = false;
  private lastYield: number;
  private lastProgress: number;

  constructor(
    readonly deps: CheckDeps,
    readonly ruleId: RuleId,
    readonly revision: number,
    cache: RunCache = new RunCache(),
  ) {
    this.cache = cache;
    this.lastYield = deps.clock();
    this.lastProgress = this.lastYield;
  }

  private current(): boolean {
    return this.deps.isCheckCurrent() && this.deps.isCurrent(this.ruleId, this.revision);
  }

  /**
   * Reports the scenarios sent so far, at most once every PROGRESS_INTERVAL_MS by the injected clock
   * (Requirement 30.7). It sends no cell value, and a failure here never changes a run.
   */
  private reportProgress(): void {
    try {
      const now = this.deps.clock();
      if (now - this.lastProgress < PROGRESS_INTERVAL_MS) return;
      this.lastProgress = now;
      if (!this.current()) return;
      const { baseline, probe, reference } = this.counts;
      this.deps.report({
        type: 'ruleProgress',
        checkId: this.deps.checkId,
        id: this.ruleId,
        tried: baseline + probe + reference,
        total: this.deps.config.probeBudget,
      });
    } catch {
      // Progress is a display aid. The run goes on without it.
    }
  }

  /**
   * True when `send` would answer this request from the cache, so it would send no run. Narrowing
   * asks this before its cap check, since a cache hit costs nothing (design N1 to N3; PR #48 review
   * round 1, blocking 5).
   */
  isCached(request: ScenarioRequest): boolean {
    return this.cache.get(request) !== undefined;
  }

  /**
   * A stale rule gets `stale`, even for a request in the cache, and an answer that comes back after
   * the rule turned stale is dropped, not cached (Requirement 14, criterion 3; PR #48 review round 1,
   * blocking 3).
   */
  async send(request: ScenarioRequest, purpose: RunPurpose): Promise<SendResult> {
    if (this.inFlight) {
      throw new Error('internal: a second send started before the first settled');
    }
    this.inFlight = true;
    try {
      if (!this.current()) return { kind: 'stale' };
      const hit = this.cache.get(request);
      if (hit !== undefined) return { ...hit, cached: true };
      // Wait while a file opens, and read the phase again after each wait: a second open can start
      // before this continues. Nothing is awaited between the last read and the post.
      while (this.deps.isLoading()) {
        await this.deps.untilNotLoading();
        if (!this.current()) return { kind: 'stale' };
        // The wait settled but the open goes on: give the page a turn, so a waiter that settles at
        // once cannot starve the event that ends the open (PR #49 review round 2, should fix 2).
        if (this.deps.isLoading()) {
          await this.deps.yieldToPage();
          if (!this.current()) return { kind: 'stale' };
        }
      }

      // A run counts once the port has taken it, even when its answer then fails (Requirement 6,
      // Decision R7 "Counting"; round 2, blocking 3). A port that throws before taking it sent nothing.
      const sending = this.deps.port.run(request);
      this.counts[purpose] += 1;
      const result = await sending;
      if (result.kind === 'engineFailed') return { kind: 'engineFailed' };

      this.reportProgress();
      const now = this.deps.clock();
      if (now - this.lastYield >= YIELD_INTERVAL_MS) {
        await this.deps.yieldToPage();
        this.lastYield = this.deps.clock();
      }
      if (!this.current()) return { kind: 'stale' };
      this.cache.set(request, result);
      return { ...result, cached: false };
    } finally {
      this.inFlight = false;
    }
  }
}
