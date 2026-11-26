import fc from 'fast-check';
import { formatColumn } from '../model/address';
import { buildCellIndex, sheetKey } from '../rules/cellIndex';
import type { CellIndex } from '../rules/cellIndex';
import type { CellResult, InputAssignment } from '../model/results';
import type { ErrorCode } from '../model/findings';
import type { SheetFunction, SheetFunctionRow } from './fakeScenarioPort';
import type { CellModel, ConstantValue, WorkbookModel } from '../model/workbook';
import type {
  BindingReasonCode,
  CellInput,
  InputListEntry,
  ProbeRangeInput,
  RangeInput,
  ResolvedBinding,
  ResolvedBlock,
  ResolvedCell,
  ResolvedInput,
  ResolvedProbe,
  RuleSpec,
} from '../rules/types';

// Generators for the rules check: resolved bindings (task 7.1), cell indexes, rules and faulty
// rules (task 8.1).

const arbFinite: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: -1000, max: 1000 }),
  fc.double({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true }),
  fc.constantFrom(0, 0.5, -0.5, 0.1, 1, -1, 200000),
);

const arbResolution: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(1, 0.5, 0.25, 0.01, 0.1, 2, 10, 100),
  fc.double({ min: 0.001, max: 100, noNaN: true, noDefaultInfinity: true }),
);

// Probe ranges: decimals, negatives, ranges with a huge count of grid points, and a load that may
// sit outside the range. `min` is never above `max` and `resolution` is above 0.
export const arbProbeRange: fc.Arbitrary<ResolvedProbe> = fc
  .tuple(
    fc.oneof(arbFinite, fc.constantFrom(-1e9, -100.5, 0)),
    fc.oneof(
      fc.double({ min: 0, max: 1000, noNaN: true, noDefaultInfinity: true }),
      fc.constantFrom(0, 1, 1e9, 1e12),
    ),
    arbResolution,
  )
  .map(([min, span, resolution]): ResolvedProbe => ({ min, max: min + span, resolution }));

const arbSheetName: fc.Arbitrary<string> = fc.oneof(
  // `Q\u00b2` needs quotes: superscript two is a number but not a decimal digit (PR #57 review
  // round 1, should fix 3).
  fc.constantFrom('Sheet1', 'My Sheet', "O'Brien", 'Data_2', '\u00c9t\u00e9', 'Sales 2026', "''", 'Q\u00b2'),
  fc.stringMatching(/^[A-Za-z0-9_ ']{1,12}$/).filter((name) => name.trim() !== ''),
);

const arbAddressText: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: 1, max: 60 }), fc.integer({ min: 1, max: 5000 }))
  .map(([column, row]) => `${formatColumn(column)}${row}`);

// Cells with names that hold spaces, quotes and non-ASCII letters.
export const arbResolvedCell: fc.Arbitrary<ResolvedCell> = fc
  .tuple(arbSheetName, arbAddressText)
  .map(([sheet, address]): ResolvedCell => ({ sheet, address }));

// The refund-amount Probe_Range: its min is never below 0 (Requirement 4.13), and 0 is drawn.
const arbRefundProbe: fc.Arbitrary<ResolvedProbe> = fc
  .tuple(
    fc.oneof(fc.constant(0), fc.double({ min: 0, max: 1e6, noNaN: true, noDefaultInfinity: true })),
    fc.oneof(fc.double({ min: 0, max: 1000, noNaN: true, noDefaultInfinity: true }), fc.constantFrom(0, 1, 1e9)),
    arbResolution,
  )
  .map(([min, span, resolution]): ResolvedProbe => ({ min, max: min + span, resolution }));

// A load value is any number, in or out of the probe range.
const arbLoad: fc.Arbitrary<number> = arbFinite;

const arbResolvedInput: fc.Arbitrary<ResolvedInput> = fc
  .tuple(arbResolvedCell, arbLoad, arbProbeRange)
  .map(([cell, load, probe]): ResolvedInput => ({ cell, load, probe }));

const arbConstant: fc.Arbitrary<ConstantValue> = fc.oneof(
  arbFinite.map((value): ConstantValue => ({ type: 'number', value })),
  fc.string({ maxLength: 8 }).map((value): ConstantValue => ({ type: 'text', value })),
  fc.boolean().map((value): ConstantValue => ({ type: 'boolean', value })),
);

const arbBlock: fc.Arbitrary<ResolvedBlock> = fc
  .tuple(
    arbSheetName,
    fc.integer({ min: 1, max: 20 }),
    fc.integer({ min: 1, max: 20 }),
    fc.integer({ min: 2, max: 6 }),
    fc.integer({ min: 1, max: 4 }),
  )
  .chain(([sheet, column, row, rows, cols]) => {
    const cells: ResolvedCell[] = [];
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        cells.push({ sheet, address: `${formatColumn(column + c)}${row + r}` });
      }
    }
    return fc.array(arbConstant, { minLength: cells.length, maxLength: cells.length }).map(
      (loads): ResolvedBlock => ({
        sheet,
        topLeft: `${formatColumn(column)}${row}`,
        bottomRight: `${formatColumn(column + cols - 1)}${row + rows - 1}`,
        rows,
        cols,
        cells,
        loads,
      }),
    );
  });

const arbResort: fc.Arbitrary<ResolvedBinding> = fc
  .tuple(arbResolvedCell, arbBlock)
  .map(([watched, block]): ResolvedBinding => ({ kind: 'resort', watched, block }));

// The key `loadDerived` is left out when there is no derived amount, never set to undefined. It
// is the rebooking load when that is above 0 and the refund load is its negation (design,
// ResolvedBinding; PR #44 review round 1, blocking 1), so the loads are drawn as a matching pair
// half the time and independently otherwise.
const arbOffsetting: fc.Arbitrary<ResolvedBinding> = fc
  .tuple(
    arbResolvedCell,
    arbResolvedInput,
    arbResolvedCell,
    arbResolvedCell,
    fc.oneof(arbLoad, fc.double({ min: 0.01, max: 1e6, noNaN: true, noDefaultInfinity: true })),
    fc.boolean(),
    arbLoad,
    arbRefundProbe,
  )
  .map(([watched, base, refund, rebooking, rebookingLoad, matching, otherLoad, refundAmount]): ResolvedBinding => {
    const refundLoad = matching ? (rebookingLoad === 0 ? 0 : -rebookingLoad) : otherLoad;
    const binding: ResolvedBinding = {
      kind: 'offsetting',
      watched,
      base,
      refund,
      rebooking,
      refundLoad,
      rebookingLoad,
      refundAmount,
    };
    return rebookingLoad > 0 && refundLoad === -rebookingLoad ? { ...binding, loadDerived: rebookingLoad } : binding;
  });

const arbDirection: fc.Arbitrary<ResolvedBinding> = fc
  .tuple(arbResolvedInput, arbResolvedCell)
  .map(([input, watched]): ResolvedBinding => ({ kind: 'direction', input, watched }));

const arbBounds: fc.Arbitrary<ResolvedBinding> = fc
  .tuple(
    arbResolvedCell,
    arbFinite,
    fc.double({ min: 0, max: 1e6, noNaN: true, noDefaultInfinity: true }),
    fc.array(arbResolvedInput, { minLength: 1, maxLength: 4 }),
  )
  .map(([watched, lower, span, inputs]): ResolvedBinding => ({
    kind: 'bounds',
    watched,
    lower,
    upper: lower + span,
    inputs,
  }));

const arbTotals: fc.Arbitrary<ResolvedBinding> = fc
  .tuple(
    arbResolvedCell,
    fc.array(arbResolvedCell, { minLength: 1, maxLength: 6 }),
    fc.array(arbResolvedInput, { minLength: 1, maxLength: 4 }),
  )
  .map(([total, rows, inputs]): ResolvedBinding => ({ kind: 'totals', total, rows, inputs }));

// Every cell a binding names, in its parts.
function cellsOf(binding: ResolvedBinding): ResolvedCell[] {
  switch (binding.kind) {
    case 'resort':
      return [binding.watched, ...binding.block.cells];
    case 'offsetting':
      return [binding.watched, binding.base.cell, binding.refund, binding.rebooking];
    case 'direction':
      return [binding.input.cell, binding.watched];
    case 'bounds':
      return [binding.watched, ...binding.inputs.map((input) => input.cell)];
    case 'totals':
      return [binding.total, ...binding.rows, ...binding.inputs.map((input) => input.cell)];
  }
}

// A binding the validator could have resolved: no cell plays two parts (Requirements 4.10 and
// 4.11), compared by sheet key and address, and each sheet is spelled one way, as in a workbook
// (PR #44 review round 1, blocking 3). The filter also holds while fast-check shrinks.
function namesEachCellOnce(binding: ResolvedBinding): boolean {
  const seen = new Set<string>();
  const spelling = new Map<string, string>();
  for (const cell of cellsOf(binding)) {
    const key = sheetKey(cell.sheet);
    const name = spelling.get(key);
    if (name !== undefined && name !== cell.sheet) return false;
    spelling.set(key, cell.sheet);
    const id = `${key}!${cell.address}`;
    if (seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

// A ResolvedBinding of every kind, with random labels and numbers.
export const arbBinding: fc.Arbitrary<ResolvedBinding> = fc
  .oneof(arbResort, arbOffsetting, arbDirection, arbBounds, arbTotals)
  .filter(namesEachCellOnce);

// ---- Cell indexes, rules and faulty rules (task 8.1) ----
//
// Every generated sheet has the same layout, so a rule can be built against any generated model:
//   A1:B9    number constants (the Input_Cell zone)
//   C1:D9    formulas (the Watched_Cell, Total_Cell and Row_Cell zone)
//   E1:F6    constants of type number, text or boolean (the Sort_Block zone)
//   E8:F9    error constants
//   G1       an array formula anchor with arrayRange G1:G3 (G2 and G3 have no cell of their own)
//   A10, B10 a text constant and an error constant
//   D10      a formula
// Everything else, such as C10, H1 and Z99, is empty.

export interface IndexedModel {
  model: WorkbookModel;
  index: CellIndex;
}

export interface RuleCase extends IndexedModel {
  spec: RuleSpec;
}

export interface FaultyRuleCase extends IndexedModel {
  /** A rule that validates against the model. */
  valid: RuleSpec;
  /** The valid rule with the faults applied. It may hold NaN, so it is not plain data. */
  faulty: RuleSpec;
  /**
   * The reason code of each applied fault, in the order applied. A chosen fault that would overwrite
   * or undo an earlier one is skipped, so the faulty rule gives every code listed here.
   */
  faults: BindingReasonCode[];
}

interface Placed {
  row: number;
  column: number;
  cell: CellModel;
}

function sheetCells(numbers: number[], block: ConstantValue[]): CellModel[] {
  const placed: Placed[] = [];
  const put = (column: number, row: number, make: (address: string) => CellModel): void => {
    placed.push({ row, column, cell: make(`${formatColumn(column)}${row}`) });
  };
  for (let row = 1; row <= 9; row += 1) {
    for (let column = 1; column <= 2; column += 1) {
      const value = numbers[(row - 1) * 2 + column - 1] ?? 0;
      put(column, row, (address) => ({ address, kind: 'constant', value: { type: 'number', value } }));
    }
    put(3, row, (address) => ({ address, kind: 'formula', formula: `SUM(A${row}:B${row})` }));
    put(4, row, (address) => ({ address, kind: 'formula', formula: `C${row}*2` }));
  }
  for (let row = 1; row <= 6; row += 1) {
    for (let column = 5; column <= 6; column += 1) {
      const value = block[(row - 1) * 2 + column - 5] ?? { type: 'number', value: 0 };
      put(column, row, (address) => ({ address, kind: 'constant', value }));
    }
  }
  for (const row of [8, 9]) {
    for (const column of [5, 6]) {
      put(column, row, (address) => ({ address, kind: 'constant', value: { type: 'error', code: '#N/A' } }));
    }
  }
  put(7, 1, (address) => ({ address, kind: 'formula', formula: 'SEQUENCE(3)', arrayRange: 'G1:G3' }));
  put(1, 10, (address) => ({ address, kind: 'constant', value: { type: 'text', value: 'x' } }));
  put(2, 10, (address) => ({ address, kind: 'constant', value: { type: 'error', code: '#DIV/0!' } }));
  put(4, 10, (address) => ({ address, kind: 'formula', formula: 'SUM(D1:D9)' }));
  placed.sort((a, b) => a.row - b.row || a.column - b.column);
  return placed.map((p) => p.cell);
}

const arbSheetBody: fc.Arbitrary<CellModel[]> = fc
  .tuple(
    fc.array(fc.integer({ min: -1000, max: 1000 }), { minLength: 18, maxLength: 18 }),
    fc.array(arbConstant, { minLength: 12, maxLength: 12 }),
  )
  .map(([numbers, block]) => sheetCells(numbers, block));

// A workbook model of one to three sheets with pairwise distinct lower-cased names, and its index.
export const arbIndexedModel: fc.Arbitrary<IndexedModel> = fc
  .uniqueArray(arbSheetName, { minLength: 1, maxLength: 3, selector: sheetKey })
  .chain((names) =>
    fc.array(arbSheetBody, { minLength: names.length, maxLength: names.length }).map((bodies): IndexedModel => {
      const model: WorkbookModel = {
        fileName: 'generated.xlsx',
        date1904: false,
        sheets: names.map((name, i) => ({ name, visibility: 'visible', cells: bodies[i] ?? [] })),
        names: [],
        externalLinks: [],
      };
      return { model, index: buildCellIndex(model) };
    }),
  );

// Cell indexes with constants, formulas, empties, array ranges and several sheets.
export const arbCellIndex: fc.Arbitrary<CellIndex> = arbIndexedModel.map(({ index }) => index);

function nonEmpty<T>(items: T[]): [T, ...T[]] {
  const [first, ...rest] = items;
  if (first === undefined) throw new Error('arbRules: a list that must not be empty was empty');
  return [first, ...rest];
}

const arbProbeSpec: fc.Arbitrary<ProbeRangeInput> = fc
  .tuple(fc.integer({ min: -10, max: 10 }), fc.integer({ min: 0, max: 20 }), fc.constantFrom(0.5, 1, 2))
  .map(([min, span, resolution]) => ({ min, max: min + span, resolution }));

const arbRefundProbeSpec: fc.Arbitrary<ProbeRangeInput> = fc
  .tuple(fc.integer({ min: 0, max: 10 }), fc.integer({ min: 0, max: 20 }), fc.constantFrom(0.5, 1, 2))
  .map(([min, span, resolution]) => ({ min, max: min + span, resolution }));

function rectText(column1: string, row1: number, column2: string, row2: number): string {
  return column1 === column2 && row1 === row2 ? `${column1}${row1}` : `${column1}${row1}:${column2}${row2}`;
}

function arbListEntry(
  names: string[],
  columns: ReadonlyArray<readonly [string, string]>,
  band: number,
): fc.Arbitrary<{ sheet: string; range: string; probe: ProbeRangeInput }> {
  return fc
    .tuple(fc.constantFrom(...names), fc.constantFrom(...columns), fc.integer({ min: 0, max: 2 }), arbProbeSpec)
    .map(([sheet, [c1, c2], extra, probe]) => {
      const row = 1 + 3 * band;
      return { sheet, range: rectText(c1, row, c2, row + extra), probe };
    });
}

const INPUT_COLUMNS = [['A', 'A'], ['B', 'B'], ['A', 'B']] as const;
const ROW_COLUMNS = [['C', 'C'], ['D', 'D'], ['C', 'D']] as const;

function arbInputList(names: string[]): fc.Arbitrary<[InputListEntry, ...InputListEntry[]]> {
  return fc.integer({ min: 1, max: 3 }).chain((count) =>
    fc
      .tuple(...Array.from({ length: count }, (_, band) => arbListEntry(names, INPUT_COLUMNS, band)))
      .map((entries) =>
        nonEmpty(entries.map((e): InputListEntry => ({ target: { sheet: e.sheet, range: e.range }, probe: e.probe }))),
      ),
  );
}

function arbNumericCells(names: string[], count: number): fc.Arbitrary<CellInput[]> {
  const cell = fc
    .tuple(fc.constantFrom(...names), fc.constantFrom('A', 'B'), fc.integer({ min: 1, max: 9 }))
    .map(([sheet, column, row]): CellInput => ({ sheet, address: `${column}${row}` }));
  return fc.uniqueArray(cell, {
    minLength: count,
    maxLength: count,
    selector: (c) => `${sheetKey(c.sheet)}!${c.address}`,
  });
}

function arbFormulaCell(names: string[]): fc.Arbitrary<CellInput> {
  return fc
    .tuple(fc.constantFrom(...names), fc.constantFrom('C', 'D'), fc.integer({ min: 1, max: 9 }))
    .map(([sheet, column, row]) => ({ sheet, address: `${column}${row}` }));
}

function arbSpecFor(names: string[]): fc.Arbitrary<RuleSpec> {
  const resort = fc
    .tuple(
      arbFormulaCell(names),
      fc.constantFrom(...names),
      fc.constantFrom(['E', 'F'], ['E', 'E'], ['F', 'F']),
      fc.integer({ min: 1, max: 5 }),
      fc.integer({ min: 1, max: 5 }),
    )
    .map(([watched, sheet, [c1, c2], first, more]): RuleSpec => ({
      kind: 'unchanged',
      pattern: 'resort',
      watched,
      sortBlock: { sheet, range: rectText(c1 ?? 'E', first, c2 ?? 'F', Math.min(6, first + more)) },
    }));

  const offsetting = fc
    .tuple(arbFormulaCell(names), arbNumericCells(names, 3), arbProbeSpec, arbRefundProbeSpec)
    .map(([watched, [base, refund, rebooking], probe, refundAmount]): RuleSpec => ({
      kind: 'unchanged',
      pattern: 'offsettingPair',
      watched,
      base: { cell: base as CellInput, probe },
      refund: refund as CellInput,
      rebooking: rebooking as CellInput,
      refundAmount,
    }));

  const direction = fc
    .tuple(arbNumericCells(names, 1), arbProbeSpec, arbFormulaCell(names))
    .map(([[input], probe, watched]): RuleSpec => ({
      kind: 'direction',
      input: { cell: input as CellInput, probe },
      watched,
    }));

  const bounds = fc
    .tuple(arbFormulaCell(names), fc.integer({ min: -50, max: 50 }), fc.integer({ min: 0, max: 50 }), arbInputList(names))
    .map(([watched, lower, span, inputs]): RuleSpec => ({
      kind: 'bounds',
      watched,
      lower,
      upper: lower + span,
      inputs,
    }));

  const totals = fc
    .tuple(
      fc.constantFrom(...names),
      fc.integer({ min: 1, max: 2 }).chain((count) =>
        fc.tuple(...Array.from({ length: count }, (_, band) => arbListEntry(names, ROW_COLUMNS, band))),
      ),
      arbInputList(names),
    )
    .map(([totalSheet, rows, inputs]): RuleSpec => ({
      kind: 'totals',
      total: { sheet: totalSheet, address: 'D10' },
      rows: nonEmpty(rows.map((r): RangeInput => ({ sheet: r.sheet, range: r.range }))),
      inputs,
    }));

  return fc.oneof(resort, offsetting, direction, bounds, totals);
}

// A valid RuleSpec of every kind and pattern, with the model and index it was built against.
// Every sheet and cell the rule names exists in the index, each Input_Cell is a number constant,
// and no cell plays two parts.
export const arbRule: fc.Arbitrary<RuleCase> = arbIndexedModel.chain(({ model, index }) =>
  arbSpecFor(model.sheets.map((s) => s.name)).map((spec): RuleCase => ({ model, index, spec })),
);

// ---- Faults ----

// A fault names the fields it writes and the fields its effect depends on, as dotted paths. A
// chosen fault is skipped when it would write a field an earlier fault wrote or read, or read a
// field an earlier fault wrote, so every recorded code is still caused by the faulty rule (PR #45
// review round 1, should fix 2). A path covers the paths under it.
interface Fault {
  code: BindingReasonCode;
  writes: string[];
  reads?: string[];
  apply: () => void;
}

const covers = (a: string, b: string): boolean => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);

type Ref = CellInput | RangeInput;

function setText(ref: Ref, text: string): void {
  if ('address' in ref) ref.address = text;
  else ref.range = text;
}

function firstCellOf(ref: Ref): CellInput {
  const text = 'address' in ref ? ref.address : (ref.range.split(':')[0] ?? ref.range);
  return { sheet: ref.sheet, address: text };
}

// A cell kind can only be read on a known sheet, so those faults read the sheet.
function refFaults(ref: Ref, needsNumber: boolean, path: string): Fault[] {
  const text = (code: BindingReasonCode, value: string): Fault => ({
    code,
    writes: [`${path}.text`],
    reads: [`${path}.sheet`],
    apply: () => setText(ref, value),
  });
  const faults: Fault[] = [
    { code: 'unknown_sheet', writes: [`${path}.sheet`], apply: () => { ref.sheet = 'No Such Sheet'; } },
    { code: 'invalid_address', writes: [`${path}.text`], apply: () => setText(ref, 'A0') },
  ];
  if (needsNumber) {
    faults.push(
      text('formula_cell', 'C1'),
      // A cell inside the array formula range G1:G3 with no cell of its own.
      text('formula_cell', 'G2'),
      text('empty_cell', 'Z99'),
      text('not_a_number', 'A10'),
    );
  }
  return faults;
}

function probeFaults(holder: { probe?: ProbeRangeInput }, path: string): Fault[] {
  const probe = holder.probe;
  if (probe === undefined) return [];
  return [
    { code: 'min_above_max', writes: [`${path}.min`], reads: [`${path}.max`], apply: () => { probe.min = probe.max + 1; } },
    { code: 'resolution_not_positive', writes: [`${path}.resolution`], apply: () => { probe.resolution = 0; } },
    { code: 'non_finite_number', writes: [`${path}.min`], apply: () => { probe.min = Number.NaN; } },
    { code: 'probe_range_missing', writes: [path], apply: () => { delete holder.probe; } },
  ];
}

function listFaults(entries: InputListEntry[], path: string): Fault[] {
  const faults: Fault[] = [];
  entries.forEach((entry, k) => {
    faults.push(...refFaults(entry.target, true, `${path}.${k}.target`), ...probeFaults(entry, `${path}.${k}.probe`));
  });
  // A copy of any entry, not only the first, added at the end.
  entries.forEach((entry, k) => {
    faults.push({
      code: 'duplicate_cell',
      writes: [`${path}.copy${k}`],
      reads: [`${path}.${k}`],
      apply: () => { entries.push(structuredClone(entry)); },
    });
  });
  return faults;
}

function faultsOf(spec: RuleSpec): Fault[] {
  switch (spec.kind) {
    case 'unchanged': {
      if (spec.pattern === 'resort') {
        const block = spec.sortBlock;
        const range = (code: BindingReasonCode, value: string, needsSheet: boolean): Fault => ({
          code,
          writes: ['sortBlock.range'],
          ...(needsSheet ? { reads: ['sortBlock.sheet'] } : {}),
          apply: () => { block.range = value; },
        });
        return [
          ...refFaults(spec.watched, false, 'watched'),
          { code: 'unknown_sheet', writes: ['sortBlock.sheet'], apply: () => { block.sheet = 'No Such Sheet'; } },
          range('invalid_address', 'F6:E1', false),
          range('too_few_rows', 'E1:F1', false),
          range('formula_cell', 'C1:D2', true),
          // The interior of the array formula range G1:G3.
          range('formula_cell', 'G2:G3', true),
          range('empty_cell', 'H1:H2', true),
          range('not_a_usable_constant', 'E8:F9', true),
          // The block's cells are the pattern's Input_Cells, so watching one is a cell used twice.
          {
            code: 'cell_used_twice',
            writes: ['watched'],
            reads: ['sortBlock'],
            apply: () => { Object.assign(spec.watched, firstCellOf(block)); },
          },
        ];
      }
      const faults: Fault[] = [
        ...refFaults(spec.watched, false, 'watched'),
        ...refFaults(spec.base.cell, true, 'base.cell'),
        ...probeFaults(spec.base, 'base.probe'),
        ...refFaults(spec.refund, true, 'refund'),
        ...refFaults(spec.rebooking, true, 'rebooking'),
        {
          code: 'cell_used_twice',
          writes: ['watched'],
          reads: ['base.cell'],
          apply: () => { Object.assign(spec.watched, spec.base.cell); },
        },
      ];
      const amount = spec.refundAmount;
      if (amount !== undefined) {
        faults.push(
          { code: 'negative_refund_amount', writes: ['refundAmount.min'], apply: () => { amount.min = -1; } },
          { code: 'min_above_max', writes: ['refundAmount.min'], reads: ['refundAmount.max'], apply: () => { amount.min = amount.max + 1; } },
          { code: 'resolution_not_positive', writes: ['refundAmount.resolution'], apply: () => { amount.resolution = 0; } },
          { code: 'non_finite_number', writes: ['refundAmount.max'], apply: () => { amount.max = Number.POSITIVE_INFINITY; } },
          { code: 'probe_range_missing', writes: ['refundAmount'], apply: () => { delete spec.refundAmount; } },
        );
      }
      return faults;
    }
    case 'direction':
      return [
        ...refFaults(spec.input.cell, true, 'input.cell'),
        ...probeFaults(spec.input, 'input.probe'),
        ...refFaults(spec.watched, false, 'watched'),
        {
          code: 'cell_used_twice',
          writes: ['watched'],
          reads: ['input.cell'],
          apply: () => { Object.assign(spec.watched, spec.input.cell); },
        },
      ];
    case 'bounds':
      return [
        ...refFaults(spec.watched, false, 'watched'),
        { code: 'lower_above_upper', writes: ['lower'], reads: ['upper'], apply: () => { spec.lower = spec.upper + 1; } },
        { code: 'non_finite_number', writes: ['lower'], apply: () => { spec.lower = Number.NaN; } },
        { code: 'non_finite_number', writes: ['upper'], apply: () => { spec.upper = Number.POSITIVE_INFINITY; } },
        ...listFaults(spec.inputs, 'inputs'),
        {
          code: 'cell_used_twice',
          writes: ['watched'],
          reads: ['inputs.0.target'],
          apply: () => { Object.assign(spec.watched, firstCellOf(spec.inputs[0].target)); },
        },
      ];
    case 'totals': {
      const rows = spec.rows;
      const faults: Fault[] = [...refFaults(spec.total, false, 'total')];
      rows.forEach((row, k) => faults.push(...refFaults(row, false, `rows.${k}`)));
      rows.forEach((row, k) => {
        faults.push({
          code: 'duplicate_cell',
          writes: [`rows.copy${k}`],
          reads: [`rows.${k}`],
          apply: () => { rows.push(structuredClone(row)); },
        });
      });
      faults.push(
        {
          code: 'cell_used_twice',
          writes: ['total'],
          reads: ['rows.0'],
          apply: () => { Object.assign(spec.total, firstCellOf(rows[0])); },
        },
        {
          code: 'cell_used_twice',
          writes: ['total'],
          reads: ['inputs.0.target'],
          apply: () => { Object.assign(spec.total, firstCellOf(spec.inputs[0].target)); },
        },
        ...listFaults(spec.inputs, 'inputs'),
      );
      return faults;
    }
  }
}

// A valid rule with faults injected at random positions, several per item. `faulty` always
// differs from `valid`: the first chosen fault is always applied, and each fault writes a value
// the valid rule does not hold.
export const arbFaultyRule: fc.Arbitrary<FaultyRuleCase> = arbRule.chain(({ model, index, spec }) => {
  const positions = faultsOf(spec).map((_, i) => i);
  return fc
    .shuffledSubarray(positions, { minLength: 1, maxLength: Math.min(6, positions.length) })
    .map((chosen): FaultyRuleCase => {
      const faulty = structuredClone(spec);
      const faults = faultsOf(faulty);
      const codes: BindingReasonCode[] = [];
      const written: string[] = [];
      const read: string[] = [];
      for (const i of chosen) {
        const fault = faults[i];
        if (fault === undefined) continue;
        const reads = fault.reads ?? [];
        const clash =
          fault.writes.some((w) => [...written, ...read].some((p) => covers(w, p))) ||
          reads.some((r) => written.some((p) => covers(r, p)));
        if (clash) continue;
        fault.apply();
        codes.push(fault.code);
        written.push(...fault.writes);
        read.push(...reads);
      }
      return { model, index, valid: spec, faulty, faults: codes };
    });
});

// A sheet function (task 13.5): a piecewise table over a few input slots, giving numbers, errors,
// text or cannot-test. Plain data, so a failing table shrinks to fewer rows and simpler answers.
const SHEET_FUNCTION_ERRORS: readonly ErrorCode[] = ['#DIV/0!', '#N/A', '#VALUE!', '#REF!', '#NUM!'];

const arbCellResult: fc.Arbitrary<CellResult> = fc.oneof(
  { arbitrary: arbFinite.map((value): CellResult => ({ kind: 'value', value })), weight: 6 },
  {
    arbitrary: fc.constantFrom(...SHEET_FUNCTION_ERRORS).map((code): CellResult => ({ kind: 'error', code })),
    weight: 1,
  },
  {
    arbitrary: fc.constantFrom('x', 'Y', '').map((value): CellResult => ({ kind: 'value', value })),
    weight: 1,
  },
  {
    arbitrary: fc.constant<CellResult>({ kind: 'cannotTest', reasons: [{ type: 'unparsable' }] }),
    weight: 1,
  },
);

const arbSlotAssignment: fc.Arbitrary<InputAssignment> = fc.record({
  sheet: fc.constantFrom('Sheet1', 'Sheet2'),
  address: fc.constantFrom('A1', 'B1', 'C2'),
  value: fc.oneof(fc.integer({ min: -3, max: 3 }), fc.constantFrom('x', true, false, null)),
});

const arbAnswers: fc.Arbitrary<CellResult[]> = fc.array(arbCellResult, { minLength: 1, maxLength: 3 });

function sheetFunctionOf(assignment: fc.Arbitrary<InputAssignment>): fc.Arbitrary<SheetFunction> {
  return fc.record({
    rows: fc.array(
      fc.record({
        when: fc.array(assignment, { maxLength: 2 }),
        then: arbAnswers,
      }) as fc.Arbitrary<SheetFunctionRow>,
      { maxLength: 6 },
    ),
    otherwise: arbAnswers,
  });
}

export const arbSheetFunction: fc.Arbitrary<SheetFunction> = sheetFunctionOf(arbSlotAssignment);

/**
 * A sheet function whose conditions name the given cells with the given values, so a test can
 * draw functions over a rule's own input slots, such as the cells of a Sort_Block, and the
 * function can answer two arrangements differently (PR #48 review round 1, should fix 7).
 */
export function arbSheetFunctionOver(
  cells: readonly { readonly sheet: string; readonly address: string }[],
  values: fc.Arbitrary<InputAssignment['value']>,
): fc.Arbitrary<SheetFunction> {
  const assignment = fc
    .tuple(fc.constantFrom(...cells), values)
    .map(([c, value]): InputAssignment => ({ sheet: c.sheet, address: c.address, value }));
  return sheetFunctionOf(assignment);
}
