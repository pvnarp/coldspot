import type { BindingIssue, BindingReasonCode } from '../types';

/** The reason codes in the order of Requirement 4, criteria 1 to 15. */
export const BINDING_REASON_ORDER: readonly BindingReasonCode[] = [
  'unknown_sheet',
  'invalid_address',
  'too_many_cells',
  'formula_cell',
  'empty_cell',
  'not_a_number',
  'not_a_usable_constant',
  'too_few_rows',
  'duplicate_cell',
  'cell_used_twice',
  'lower_above_upper',
  'min_above_max',
  'resolution_not_positive',
  'negative_refund_amount',
  'non_finite_number',
  'probe_range_missing',
];

/** The limit on the cells of a list or a Sort_Block (Requirement 4, criterion 5). */
const CELL_LIMIT_TEXT = '1,000';

function reasonText(code: BindingReasonCode, detail: string | undefined): string {
  switch (code) {
    case 'unknown_sheet':
      return 'is on a sheet that the workbook does not have';
    case 'invalid_address':
      return 'is not written as one cell such as B2, or as a range such as B2:C3 where a range is accepted';
    case 'too_many_cells':
      return detail === undefined
        ? `has too many cells, and the limit is ${CELL_LIMIT_TEXT}`
        : `has ${detail} cells, and the limit is ${CELL_LIMIT_TEXT}`;
    case 'formula_cell':
      return 'holds a formula, and only a typed value can be used here';
    case 'empty_cell':
      return 'is empty';
    case 'not_a_number':
      return detail === undefined
        ? 'does not hold a number'
        : `holds a ${detail} value, not a number`;
    case 'not_a_usable_constant':
      return 'holds an error value, which cannot be used here';
    case 'too_few_rows':
      return 'has fewer than two rows';
    case 'duplicate_cell':
      return 'is listed more than once';
    case 'cell_used_twice':
      return 'is used for two different parts of the rule';
    case 'lower_above_upper':
      return 'has a lower value above its upper value';
    case 'min_above_max':
      return 'has a probe range with a min above its max';
    case 'resolution_not_positive':
      return 'has a probe range with a resolution that is not above zero';
    case 'negative_refund_amount':
      return 'has a refund amount probe range with a min below 0';
    case 'non_finite_number':
      return 'has a number that is not finite (NaN or infinity)';
    case 'probe_range_missing':
      return 'needs a probe range and has none';
  }
}

/**
 * Plain words for one rejected item: the parameter, the item as written or by Cell_Label,
 * then every reason in BINDING_REASON_ORDER, separated by semicolons.
 * For too_many_cells, `detail` is read as the count. For not_a_number, as the constant type.
 */
export function describeBindingIssue(issue: BindingIssue): string {
  const ordered = BINDING_REASON_ORDER.filter((code) => issue.reasons.includes(code));
  const reasons = ordered.map((code) => reasonText(code, issue.detail));
  return `${issue.parameter}: ${issue.subject} ${reasons.join('; and ')}.`;
}
