import type { CannotTestReason, ErrorCode } from './findings';

export type ScalarValue = number | string | boolean | null; // null is an empty cell

export interface InputAssignment {
  sheet: string;
  address: string;
  value: ScalarValue;
}

export interface OutputCell {
  sheet: string;
  address: string;
}

export interface ScenarioRequest {
  inputs: InputAssignment[];
  outputs: OutputCell[];
}

// A discriminated union, so a caller cannot read `cannotTest` as a pass (9.5).
export type CellResult =
  | { kind: 'value'; value: ScalarValue }
  | { kind: 'error'; code: ErrorCode }
  | { kind: 'cannotTest'; reasons: [CannotTestReason, ...CannotTestReason[]] };

export interface ScenarioOutcome {
  results: CellResult[];
  runDurationMs: number;
}
