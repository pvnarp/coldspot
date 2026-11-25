// Rule_Sentence: the plain sentence of a rule, built from the fixed template of its kind and the
// resolved binding. No text comes from a model or from the user (Requirement 2, criterion 1).

import { displayNumber } from '../number/format';
import type { NumberFormatSource } from '../number/source';
import type { ResolvedBinding } from '../types';
import { cellLabel, joinLabels } from './cellLabel';

export function ruleSentence(binding: ResolvedBinding, fmt: NumberFormatSource): string {
  switch (binding.kind) {
    case 'resort': {
      const { block } = binding;
      const first = cellLabel({ sheet: block.sheet, address: block.topLeft });
      return `${cellLabel(binding.watched)} should stay the same when the rows of ${first}:${block.bottomRight} are re-sorted.`;
    }
    case 'offsetting':
      return `${cellLabel(binding.watched)} should stay the same when ${cellLabel(binding.refund)} refunds an amount and ${cellLabel(binding.rebooking)} rebooks the same amount, with ${cellLabel(binding.base.cell)} as the base.`;
    case 'direction':
      return `${cellLabel(binding.watched)} should never go down when ${cellLabel(binding.input.cell)} goes up.`;
    case 'bounds': {
      const code = fmt.formatOf(binding.watched.sheet, binding.watched.address);
      const lower = displayNumber(binding.lower, code);
      const upper = displayNumber(binding.upper, code);
      const inputs = joinLabels(binding.inputs.map((i) => cellLabel(i.cell)));
      return `${cellLabel(binding.watched)} should stay between ${lower} and ${upper}, inclusive, when ${inputs} change.`;
    }
    case 'totals': {
      const rows = joinLabels(binding.rows.map(cellLabel));
      const inputs = joinLabels(binding.inputs.map((i) => cellLabel(i.cell)));
      return `${cellLabel(binding.total)} should equal the sum of ${rows} when ${inputs} change.`;
    }
  }
}
