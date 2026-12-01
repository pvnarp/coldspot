// Rule types and constants for the rules check. Plain, serializable data only: no classes, no
// functions in any value. `Rule` has no Expected_Status field, so no function on the check path
// can read one (Requirement 5, criterion 6).
//
// Placement: `Observed`, `BindingReasonCode` and `BindingIssue` are used by the result types
// below, so they are declared here. `compare/observed.ts` and `binding/validate.ts`, where the
// design places them, re-export them (those modules are built by later tasks), so no import cycle
// forms.

import type { CannotTestReason, ErrorCode } from '../model/findings';
import type { ScenarioRejection } from '../model/rejections';
import type { ConstantValue } from '../model/workbook';

// ---- Rule specs (what the user writes) ----

export interface CellInput {
  sheet: string;
  address: string;
}

/** "B2" or "B2:C9". */
export interface RangeInput {
  sheet: string;
  range: string;
}

export interface ProbeRangeInput {
  min: number;
  max: number;
  resolution: number;
}

export interface InputSpec {
  cell: CellInput;
  probe?: ProbeRangeInput;
}

export interface InputListEntry {
  target: RangeInput;
  probe?: ProbeRangeInput;
}

export type RuleSpec =
  | { kind: 'unchanged'; pattern: 'resort'; watched: CellInput; sortBlock: RangeInput }
  | {
      kind: 'unchanged';
      pattern: 'offsettingPair';
      watched: CellInput;
      base: InputSpec;
      refund: CellInput;
      rebooking: CellInput;
      refundAmount?: ProbeRangeInput;
      /** Display only: write the figures of this rule as money. Absent means false. */
      money?: boolean;
    }
  | { kind: 'direction'; input: InputSpec; watched: CellInput }
  | {
      kind: 'bounds';
      watched: CellInput;
      lower: number;
      upper: number;
      inputs: [InputListEntry, ...InputListEntry[]];
    }
  | {
      kind: 'totals';
      total: CellInput;
      rows: [RangeInput, ...RangeInput[]];
      inputs: [InputListEntry, ...InputListEntry[]];
      /** Display only: write the figures of this rule as money. Absent means false. */
      money?: boolean;
    };

export type RuleId = number;

export interface Rule {
  id: RuleId;
  revision: number;
  spec: RuleSpec;
}

// ---- Constants and configuration ----

export const PROBE_BUDGET = 2000;
export const EQUALITY_TOLERANCE = 0.000001;

export interface CheckConfig {
  probeBudget: number;
  /** Equals `probeBudget`. */
  narrowingCap: number;
}

export const defaultCheckConfig: CheckConfig = {
  probeBudget: PROBE_BUDGET,
  narrowingCap: PROBE_BUDGET,
};

// ---- Resolved binding (what validation returns) ----

/** Model sheet name and canonical address. */
export interface ResolvedCell {
  sheet: string;
  address: string;
}

export interface ResolvedProbe {
  min: number;
  max: number;
  resolution: number;
}

export interface ResolvedInput {
  cell: ResolvedCell;
  load: number;
  probe: ResolvedProbe;
}

export interface ResolvedBlock {
  sheet: string;
  topLeft: string;
  bottomRight: string;
  rows: number;
  cols: number;
  /** Row by row, left to right. */
  cells: ResolvedCell[];
  /** Same order as `cells`. Number, text or boolean only. */
  loads: ConstantValue[];
}

export type ResolvedBinding =
  | { kind: 'resort'; watched: ResolvedCell; block: ResolvedBlock }
  | {
      kind: 'offsetting';
      watched: ResolvedCell;
      base: ResolvedInput;
      refund: ResolvedCell;
      rebooking: ResolvedCell;
      refundLoad: number;
      rebookingLoad: number;
      refundAmount: ResolvedProbe;
      /** Left out when there is no Load_Derived_Amount, never set to undefined (isPlainData). */
      loadDerived?: number;
    }
  | { kind: 'direction'; input: ResolvedInput; watched: ResolvedCell }
  | {
      kind: 'bounds';
      watched: ResolvedCell;
      lower: number;
      upper: number;
      inputs: ResolvedInput[];
    }
  | { kind: 'totals'; total: ResolvedCell; rows: ResolvedCell[]; inputs: ResolvedInput[] };

// ---- Binding issues ----

export type BindingReasonCode =
  | 'unknown_sheet'
  | 'invalid_address'
  | 'too_many_cells'
  | 'formula_cell'
  | 'empty_cell'
  | 'not_a_number'
  | 'not_a_usable_constant'
  | 'too_few_rows'
  | 'duplicate_cell'
  | 'cell_used_twice'
  | 'lower_above_upper'
  | 'min_above_max'
  | 'resolution_not_positive'
  | 'negative_refund_amount'
  | 'non_finite_number'
  | 'probe_range_missing';

export interface BindingIssue {
  /** Parameter name, in the rule's parameter order. */
  parameter: string;
  /** Text as written, or the Cell_Label of the offending cell. */
  subject: string;
  reasons: [BindingReasonCode, ...BindingReasonCode[]];
  /** Constant type for not_a_number, count and limit for too_many_cells. */
  detail?: string;
}

// ---- Observed values ----

/** The comparison form of a CellResult of kind value or error. */
export type Observed =
  | { kind: 'number'; value: number }
  | { kind: 'text'; value: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'empty' }
  | { kind: 'error'; code: ErrorCode };

// ---- Scenarios ----

/** An Input_Cell value in Rule_Cell_Order. */
export type Slot = number | string | boolean;

/** `ref` holds the load values. */
export interface Scenario {
  slots: readonly Slot[];
  ref: readonly Slot[];
}

// ---- Results ----

export type RuleStatus = 'holds' | 'broken' | 'cantTest' | 'notRun';

export type NotNarrowedNote = 'noNarrowing' | 'capRanOut' | 'pairNotNarrowed';

export const NOT_NARROWED_TEXT: Record<NotNarrowedNote, string> = {
  noNarrowing: 'No narrowing was performed.',
  capRanOut:
    'Narrowing stopped before it finished. The limit on narrowing scenarios was used up.',
  pairNotNarrowed: 'The pair was not narrowed to neighbouring values.',
};

export type ExpectedValue =
  | { kind: 'observed'; value: Observed }
  | { kind: 'notBelow'; value: number }
  | { kind: 'aNumber' }
  | { kind: 'between'; lower: number; upper: number }
  | { kind: 'sum'; value: number }
  | { kind: 'notCalculable'; cell: ResolvedCell; got: Observed };

export interface BrokenDetail {
  /** Watched_Cell or Total_Cell. */
  cell: ResolvedCell;
  /** The Breaking_Input, in Rule_Cell_Order. */
  inputs: { cell: ResolvedCell; value: Slot }[];
  /** Direction pair only. */
  pair?: { from: number; raised: number };
  expected: ExpectedValue;
  actual: Observed;
  note?: NotNarrowedNote;
}

export interface CantTestDetail {
  cells: { cell: ResolvedCell; reasons: CannotTestReason[] }[];
}

export interface NotRunDetail {
  issues?: BindingIssue[];
  rejection?: ScenarioRejection;
  internal?: true;
}

export interface RuleResult {
  ruleId: RuleId;
  revision: number;
  status: RuleStatus;
  scenariosTried: number;
  broken?: BrokenDetail;
  cantTest?: CantTestDetail;
  notRun?: NotRunDetail;
}
