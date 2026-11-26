import type { SampleId } from '../../samples/manifest';
import type { ProbeRangeInput, RuleSpec, RuleStatus } from '../types';
import {
  AI_BUILT_CELLS,
  CORRECT_CELLS,
  PLANTED_CELLS,
  type AiBuiltCells,
} from './sampleAddresses';

/**
 * Temporary: the four new sample ids. Task 22.2 adds them to the manifest, then
 * removes this constant and `WidenedSampleId` together and types the `sampleId`
 * fields as `SampleId` again.
 */
export const NEW_SAMPLE_IDS = [
  'commission-ai-built',
  'commission-correct',
  'planted-more-sales-less-pay',
  'planted-clean',
] as const;

export type WidenedSampleId = SampleId | (typeof NEW_SAMPLE_IDS)[number];

export interface BundledRuleEntry {
  sampleId: WidenedSampleId;
  spec: RuleSpec;
  /** Used only by tests and the sample checks. The check path never reads it. */
  expectedStatus: RuleStatus;
}

export const BASE_PROBE: ProbeRangeInput = { min: 10_000_000, max: 20_000_000, resolution: 1_000_000 };
export const REFUND_PROBE: ProbeRangeInput = { min: 5_000_000, max: 10_000_000, resolution: 1_000_000 };
export const DEAL_PROBE: ProbeRangeInput = { min: 0, max: 200_000, resolution: 1 };

export const OFFSET_RULE = (c: AiBuiltCells): RuleSpec => ({
  kind: 'unchanged',
  pattern: 'offsettingPair',
  watched: c.pay,
  base: { cell: c.month1, probe: BASE_PROBE },
  refund: c.month2,
  rebooking: c.month3,
  refundAmount: REFUND_PROBE,
});

export const PLANTED_RULE: RuleSpec = {
  kind: 'direction',
  input: { cell: PLANTED_CELLS.deal, probe: DEAL_PROBE },
  watched: PLANTED_CELLS.pay,
};

export const BUNDLED_RULES: readonly BundledRuleEntry[] = [
  { sampleId: 'commission-ai-built', spec: OFFSET_RULE(AI_BUILT_CELLS), expectedStatus: 'broken' },
  { sampleId: 'commission-correct', spec: OFFSET_RULE(CORRECT_CELLS), expectedStatus: 'holds' },
  { sampleId: 'planted-more-sales-less-pay', spec: PLANTED_RULE, expectedStatus: 'broken' },
  { sampleId: 'planted-clean', spec: PLANTED_RULE, expectedStatus: 'holds' },
];
