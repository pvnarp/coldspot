// The Finding_Detail as plain data (spec 3, Requirement 13, criteria 1 to 5, 7, 13 and 14, and
// Requirement 11, criteria 2, 8, 9 and 10). A pure function from a rule, its current Broken result,
// its binding and the number formats to the lines the Screen prints, in the order of criterion 1. No
// DOM, React, clipboard or worker call. The Breaking_Input lines and the Not_Narrowed_Note come from
// `buildRuleView`, the Why_Line from `whyLine`, the Off_By from `offBy`.

import type { ConstantValue } from '../../model/workbook';
import { cellLabel } from '../sentence/cellLabel';
import { groupThousands } from '../number/plain';
import { preciseText } from '../number/precise';
import type { NumberFormatSource } from '../number/source';
import type { BrokenDetail, Observed, ResolvedBinding, ResolvedCell, ResolvedProbe, Rule, RuleResult, Slot } from '../types';
import { copyText } from './copyText';
import type { CopyLine } from './copyText';
import { offBy } from './offBy';
import { expectedNumber, needsPrecise } from './precision';
import { buildRuleView, isMoney, show, showValue, slotText } from './ruleView';
import { REFUND_NAMES, whyLine } from './whyLine';

export interface CompareRowLine {
  label: string;
  value: string;
}

export interface CompareSide {
  /** "before" or "after". */
  title: string;
  /** The Input_Cells of the side, in Rule_Cell_Order. */
  rows: CompareRowLine[];
  /** The Watched_Cell's value of the side, or null when the page holds no value for it. */
  watched: CompareRowLine | null;
}

export interface TriedView {
  /** "Coldspot tried {N} scenarios." */
  heading: string;
  /** One line for each Input_Cell, and the refund line for the Offsetting_Pair_Pattern. */
  lines: string[];
  note: string | null;
  other: string;
}

export interface DetailView {
  /** The Rule_Sentence, or "Rule {id}" when the binding did not resolve. */
  heading: string;
  /** "Broken at {Cell_Label}". */
  brokenAt: string;
  why: string | null;
  expectedLabel: string;
  expected: string;
  actualLabel: string;
  actual: string;
  /** The Off_By figure, or null (no Off_By line). */
  offBy: string | null;
  compare: { before: CompareSide; after: CompareSide };
  inputs: string[];
  /** The Breaking_Input as rows: the cell, a role label where the rule names one, and the value. */
  inputRows: { cell: string; role: string | null; value: string }[];
  narrowingNote: string | null;
  notAProof: string;
  tried: TriedView;
  /** The Copy_Text blocks and their text. */
  blocks: CopyLine[][];
  copyText: string;
}

export const OTHER_NOT_TRIED = 'Other inputs were not tried.';

function sameCell(a: ResolvedCell, b: ResolvedCell): boolean {
  return a.sheet === b.sheet && a.address === b.address;
}

/** The role an Offsetting_Pair rule names for a cell: Base, Refund or Rebooking. Null for any other rule or cell. */
function roleOf(rule: Rule, cell: ResolvedCell): string | null {
  const spec = rule.spec;
  if (spec.kind !== 'unchanged' || spec.pattern !== 'offsettingPair') return null;
  const is = (c: { sheet: string; address: string }): boolean =>
    c.sheet.toLowerCase() === cell.sheet.toLowerCase() && c.address === cell.address;
  if (is(spec.base.cell)) return 'Base';
  if (is(spec.refund)) return 'Refund';
  if (is(spec.rebooking)) return 'Rebooking';
  return null;
}

/** The number a ConstantValue holds, as the Slot it was written as; an error value is its code text. */
function constantSlot(value: ConstantValue): Slot {
  return value.type === 'error' ? value.code : value.value;
}

function probeLine(label: string, probe: ResolvedProbe): string {
  return `${label}: from ${preciseText(probe.min)} to ${preciseText(probe.max)} in steps of ${preciseText(probe.resolution)}`;
}

function triedLines(binding: ResolvedBinding | undefined): string[] {
  if (binding === undefined) return [];
  switch (binding.kind) {
    case 'offsetting':
      return [probeLine(cellLabel(binding.base.cell), binding.base.probe), probeLine('Refund amounts', binding.refundAmount)];
    case 'direction':
      return [probeLine(cellLabel(binding.input.cell), binding.input.probe)];
    case 'bounds':
    case 'totals':
      return binding.inputs.map((input) => probeLine(cellLabel(input.cell), input.probe));
    case 'resort':
      return [];
  }
}

/** The load value of each cell the binding knows as an input, in the binding's own order. */
function loadValues(binding: ResolvedBinding | undefined): { cell: ResolvedCell; value: Slot }[] {
  if (binding === undefined) return [];
  switch (binding.kind) {
    case 'direction':
      return [{ cell: binding.input.cell, value: binding.input.load }];
    case 'bounds':
    case 'totals':
      return binding.inputs.map((input) => ({ cell: input.cell, value: input.load }));
    case 'resort':
      return binding.block.cells.map((cell, i) => {
        const load = binding.block.loads[i];
        return { cell, value: load === undefined ? '' : constantSlot(load) };
      });
    case 'offsetting':
      return [
        { cell: binding.base.cell, value: binding.base.load },
        { cell: binding.refund, value: binding.refundLoad },
        { cell: binding.rebooking, value: binding.rebookingLoad },
      ];
  }
}

/**
 * The Finding_Detail of a current Broken result with detail, or null when there is none. `binding`
 * is `undefined` when validation failed: the heading, the load values and the Tried_Strip lines
 * that need it are then left out.
 */
export function detailView(
  rule: Rule,
  result: RuleResult | null,
  binding: ResolvedBinding | undefined,
  fmt: NumberFormatSource,
  loadWatched?: Observed,
): DetailView | null {
  if (result === null || result.ruleId !== rule.id || result.revision !== rule.revision) return null;
  if (result.status !== 'broken' || result.broken === undefined) return null;
  const detail = result.broken;
  const money = isMoney(rule.spec);
  const base = buildRuleView(rule, result, binding, [], fmt);
  const view = base.broken;
  if (view === null) return null;

  const watchedCode = fmt.formatOf(detail.cell.sheet, detail.cell.address);
  const isOffsetting = rule.spec.kind === 'unchanged' && rule.spec.pattern === 'offsettingPair';

  // Requirement 11, criterion 8: two figures that differ but read the same are both written as Precise_Text.
  let expected = view.expected;
  let actual = view.actual;
  const offByValue = offBy(rule, result);
  let offByText = offByValue === null ? null : show(offByValue, watchedCode, money);
  const expectedValue = expectedNumber(detail);
  if (needsPrecise(detail, offByValue, watchedCode, money) && detail.actual.kind === 'number') {
    if (expectedValue !== null) {
      expected = `${detail.expected.kind === 'notBelow' ? 'not below ' : ''}${preciseText(expectedValue, money)}`;
    } else if (detail.expected.kind === 'between') {
      expected = `between ${preciseText(detail.expected.lower, money)} and ${preciseText(detail.expected.upper, money)}`;
    }
    actual = preciseText(detail.actual.value, money);
    if (offByValue !== null) offByText = preciseText(offByValue, money);
  }

  // A value written beside its cell: a number through `show` with the format of that cell.
  const written = (target: ResolvedCell, value: Slot): string => slotText(value, fmt.formatOf(target.sheet, target.address), money);
  const afterRows = detail.inputs.map((input) => ({ label: cellLabel(input.cell), value: written(input.cell, input.value) }));
  const first = detail.inputs[0];
  let beforeRows: CompareRowLine[];
  let beforeWatched: CompareRowLine | null = null;
  if (isOffsetting) {
    // The Base_Cell at X, the Refund_Cell and the Rebooking_Cell at 0 (Requirement 13, criterion 5).
    beforeRows = detail.inputs.map((input, i) => ({ label: cellLabel(input.cell), value: written(input.cell, i === 0 ? input.value : 0) }));
    beforeWatched = { label: cellLabel(detail.cell), value: expected };
  } else if (detail.pair !== undefined && first !== undefined) {
    beforeRows = [{ label: cellLabel(first.cell), value: written(first.cell, detail.pair.from) }];
    beforeWatched = { label: cellLabel(detail.cell), value: detail.expected.kind === 'notBelow' ? preciseOrShown(detail, expected) : expected };
  } else {
    // Every other case: the load value of each Input_Cell of the Breaking_Input.
    const loads = loadValues(binding);
    beforeRows = [];
    for (const input of detail.inputs) {
      const load = loads.find((l) => sameCell(l.cell, input.cell));
      if (load !== undefined) beforeRows.push({ label: cellLabel(input.cell), value: written(input.cell, load.value) });
    }
    // The resort Reference is the value before the re-sort.
    if (detail.expected.kind === 'observed') beforeWatched = { label: cellLabel(detail.cell), value: expected };
    // A Bounds or Totals result: the Watched_Cell's output of the load scenario, when the caller
    // supplies it (Requirement 13, criterion 5). With none, the before side holds no value for it.
    if ((rule.spec.kind === 'bounds' || rule.spec.kind === 'totals') && loadWatched !== undefined) {
      beforeWatched = { label: cellLabel(detail.cell), value: showValue(loadWatched, watchedCode, money) };
    }
  }

  const blocks: CopyLine[][] =
    detail.pair !== undefined && first !== undefined
      ? [
          [{ label: cellLabel(first.cell), value: detail.pair.from }],
          [{ label: cellLabel(first.cell), value: detail.pair.raised }],
        ]
      : [detail.inputs.map((input) => ({ label: cellLabel(input.cell), value: input.value }))];

  const n = result.scenariosTried;
  return {
    heading: base.sentence ?? `Rule ${rule.id}`,
    brokenAt: `Broken at ${view.cell}`,
    why: whyLine(rule, result, binding, fmt),
    expectedLabel: isOffsetting ? REFUND_NAMES.before : 'Expected',
    expected,
    actualLabel: isOffsetting ? REFUND_NAMES.after : 'Actual',
    actual,
    offBy: offByText,
    compare: {
      before: { title: 'before', rows: beforeRows, watched: beforeWatched },
      after: { title: 'after', rows: afterRows, watched: { label: cellLabel(detail.cell), value: actual } },
    },
    inputs: view.inputs,
    inputRows: detail.inputs.map((input) => ({
      cell: cellLabel(input.cell),
      role: isOffsetting ? roleOf(rule, input.cell) : null,
      value: written(input.cell, input.value),
    })),
    narrowingNote: view.narrowingNote,
    notAProof: view.notAProof,
    tried: {
      heading: `Coldspot tried ${groupThousands(String(Math.trunc(n)))} ${n === 1 ? 'scenario' : 'scenarios'}.`,
      lines: triedLines(binding),
      note: view.narrowingNote,
      other: OTHER_NOT_TRIED,
    },
    blocks,
    copyText: copyText(blocks),
  };
}

// The before value of a Breaking_Pair is the output at the from value, without the words "not below".
function preciseOrShown(detail: BrokenDetail, expected: string): string {
  return detail.expected.kind === 'notBelow' ? expected.replace(/^not below /, '') : expected;
}
