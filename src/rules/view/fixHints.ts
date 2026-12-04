// The Fix_Hints of the Fix_Screen (spec 3, design "Step 2", Requirement 7, criteria 1 to 8 and 13).
// Pure: no DOM, no React. One fixed hint sentence and one fixed Suggested_Fix for each reason of
// spec 2 Requirement 4, in a table that is total over `BindingReasonCode` (a missing entry is a type
// error). The hint names the sheet, cell or text as the user typed it, which is the issue's
// `subject`. No hint holds a reason code or the words "binding", "Probe_Range" or
// "Scenario_Rejection", and no Suggested_Fix names a cell. This file judges no cell: spec 2's
// `validateBinding` found the issues (Requirement 7, criterion 12).

import type { BindingIssue, BindingReasonCode } from '../types';

export interface FixHint {
  /** The slot at fault: a slot id of the template, or `{id}.range` for the from, to and step fields. */
  slotId: string;
  hint: string;
  fix: string;
}

interface Entry {
  hint(subject: string): string;
  fix: string;
}

// The sheet name of a label made by `cellLabel`: either `Name!Cell` or `'Na''me'!Cell`.
// shortcut: text that holds a "!" before the sheet is read as the label form, so such a typed sheet
// name is shown a little differently, until `BindingIssue` carries the sheet on its own.
function sheetOfLabel(label: string): string {
  if (label.startsWith("'")) {
    let name = '';
    for (let i = 1; i < label.length; i += 1) {
      const ch = label.charAt(i);
      if (ch === "'") {
        if (label.charAt(i + 1) === "'") {
          name += "'";
          i += 1;
          continue;
        }
        return name;
      }
      name += ch;
    }
    return label;
  }
  const bang = label.indexOf('!');
  return bang < 0 ? label : label.slice(0, bang);
}

const TABLE: Readonly<Record<BindingReasonCode, Entry>> = {
  unknown_sheet: {
    hint: (s) => `This workbook has no sheet named ${sheetOfLabel(s)}.`,
    fix: 'Choose a sheet from the list next to the cell.',
  },
  invalid_address: {
    hint: (s) => `${s} is not an address Coldspot can read.`,
    fix: 'Write the address as a column letter and a row number.',
  },
  too_many_cells: {
    hint: (s) => `${s} covers more cells than Coldspot can use.`,
    fix: 'Choose a smaller group of cells.',
  },
  formula_cell: {
    hint: (s) => `${s} holds a formula, so Coldspot cannot change it.`,
    fix: 'Pick a cell that holds a typed number, such as an amount or a rate.',
  },
  empty_cell: {
    hint: (s) => `${s} is empty.`,
    fix: 'Pick a cell that holds a number.',
  },
  not_a_number: {
    hint: (s) => `${s} does not hold a number.`,
    fix: 'Pick a cell that holds a number, not text or a yes or no.',
  },
  not_a_usable_constant: {
    hint: (s) => `${s} holds an error value.`,
    fix: 'Pick a cell that holds a number instead of an error.',
  },
  too_few_rows: {
    hint: (s) => `${s} covers fewer than two rows.`,
    fix: 'Choose a block of at least two rows.',
  },
  duplicate_cell: {
    hint: (s) => `${s} is listed more than once.`,
    fix: 'List each cell only once.',
  },
  cell_used_twice: {
    hint: (s) => `${s} is used for two different parts of the rule.`,
    fix: 'Use a different cell for each part of the rule.',
  },
  lower_above_upper: {
    hint: (s) => `The lower number ${s} is above the upper number.`,
    fix: 'Make the lower number no higher than the upper number.',
  },
  min_above_max: {
    hint: (s) => `The first value to try for ${s} is above the last value.`,
    fix: 'Make the from value no higher than the to value.',
  },
  resolution_not_positive: {
    hint: (s) => `The step for ${s} is not above zero.`,
    fix: 'Use a step that is bigger than zero.',
  },
  negative_refund_amount: {
    hint: (s) => `The refund amounts for ${s} start below zero.`,
    fix: 'Start the refund amounts at zero or higher.',
  },
  non_finite_number: {
    hint: (s) => `${s} is not a number Coldspot can use.`,
    fix: 'Type a plain number, with digits only.',
  },
  probe_range_missing: {
    hint: (s) => `Say which values to try for ${s}.`,
    fix: 'Fill in from, to and step.',
  },
};

// The reasons that belong to the from, to and step fields of a slot.
const RANGE_REASONS: ReadonlySet<BindingReasonCode> = new Set<BindingReasonCode>([
  'probe_range_missing',
  'min_above_max',
  'resolution_not_positive',
  'negative_refund_amount',
]);
// A non finite number is on the field of a Bounds_Rule number, or on a range field of a cell.
const NUMBER_PARAMETERS: ReadonlySet<string> = new Set(['lower', 'upper']);

const FALLBACK = { hint: 'This rule needs a fix.', fix: 'Check each cell and number of the rule.' } as const;

function slotName(parameter: string, names: Readonly<Record<string, string>>): string {
  // Own properties only: "toString" and "__proto__" are parameters, not inherited members of `names`.
  return Object.prototype.hasOwnProperty.call(names, parameter) ? (names[parameter] ?? parameter) : parameter;
}

function slotFor(issue: BindingIssue, code: BindingReasonCode, names: Readonly<Record<string, string>>): string {
  const slot = slotName(issue.parameter, names);
  const onRange = RANGE_REASONS.has(code) || (code === 'non_finite_number' && !NUMBER_PARAMETERS.has(issue.parameter));
  return onRange ? `${slot}.range` : slot;
}

/**
 * One FixHint for each issue, in the order given (spec 2 criterion 4.16). An issue holds its reasons
 * in the order of `BINDING_REASON_ORDER`, and the hint is for the first. `names` maps a parameter of
 * the rule to the id of its slot where the two differ.
 */
export function hintsFor(
  issues: readonly BindingIssue[],
  names: Readonly<Record<string, string>>,
  onMissing: () => void = () => undefined,
): FixHint[] {
  return issues.map((issue) => {
    const code = issue.reasons[0];
    // A code from outside the union is a bug. The type forbids it, so this reads the table as a record of strings.
    // An own-property check keeps inherited names such as "toString" and "__proto__" out of the table.
    const known = Object.prototype.hasOwnProperty.call(TABLE, code);
    const entry = known ? (TABLE as Readonly<Record<string, Entry | undefined>>)[code] : undefined;
    if (entry === undefined) {
      // Only runCheck.ts may import safeLog inside src/rules (spec 2 import rule), so the caller writes the
      // record: `hintsForLogged` in src/app/fixHintsLogged.ts does, and the Fix_Screen calls it.
      onMissing();
      return { slotId: slotName(issue.parameter, names), ...FALLBACK };
    }
    const slotId = slotFor(issue, code, names);
    // An empty field is written as the sheet and a bang with no address ("Tracker!"). Say the field is
    // empty, in words of its role, instead of calling the empty text an address (IAC-737, task 19.1).
    if (issue.subject.endsWith('!')) {
      const cell = `the ${roleWords(issue.parameter)} cell`;
      if (code === 'invalid_address') return { slotId, hint: `${capital(cell)} is empty.`, fix: 'Fill in the cell address.' };
      if (code === 'probe_range_missing') return { slotId, hint: `Say which values to try for ${cell}.`, fix: entry.fix };
    }
    return { slotId, hint: entry.hint(issue.subject), fix: entry.fix };
  });
}

// "refundAmount" reads as "refund amount".
function roleWords(parameter: string): string {
  return parameter.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
