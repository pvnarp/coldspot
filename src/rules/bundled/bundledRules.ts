import type { SampleId } from '../../samples/manifest';
import type { ProbeRangeInput, RuleSpec, RuleStatus } from '../types';
import {
  AI_BUILT_CELLS,
  CORRECT_CELLS,
  PLANTED_CELLS,
  type AiBuiltCells,
} from './sampleAddresses';

export interface BundledRuleEntry {
  sampleId: SampleId;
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
  money: true,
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

// Requirement 39: the two older samples also open with rules ready. Kept apart from BUNDLED_RULES,
// the four rules of the rules check, which many tests pin as exactly four.
export const COMMISSION_BASIC_RULE: RuleSpec = {
  kind: 'direction',
  input: { cell: { sheet: 'Commission', address: 'B3' }, probe: { min: 0, max: 100_000, resolution: 500 } },
  watched: { sheet: 'Commission', address: 'E3' },
};

export const FINDINGS_TOUR_RULES: readonly RuleSpec[] = [
  {
    kind: 'direction',
    input: { cell: { sheet: 'Data', address: 'B2' }, probe: { min: 0, max: 1000, resolution: 10 } },
    watched: { sheet: 'Tour', address: 'B18' },
  },
  {
    kind: 'direction',
    input: { cell: { sheet: 'Data', address: 'A2' }, probe: { min: 0, max: 100, resolution: 1 } },
    watched: { sheet: 'Tour', address: 'B3' },
  },
];

export const LIST_PRESET_RULES: readonly BundledRuleEntry[] = [
  { sampleId: 'commission-basic', spec: COMMISSION_BASIC_RULE, expectedStatus: 'holds' },
  ...FINDINGS_TOUR_RULES.map(
    (spec, i): BundledRuleEntry => ({ sampleId: 'findings-tour', spec, expectedStatus: i === 0 ? 'holds' : 'cantTest' }),
  ),
];

/** Every rule a sample opens with: the four bundled rules, then the list presets. */
export const PRESET_RULES: readonly BundledRuleEntry[] = [...BUNDLED_RULES, ...LIST_PRESET_RULES];
