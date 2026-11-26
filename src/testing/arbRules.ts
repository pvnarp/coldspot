import fc from 'fast-check';
import { formatColumn } from '../model/address';
import { sheetKey } from '../rules/cellIndex';
import type { ConstantValue } from '../model/workbook';
import type {
  ResolvedBinding,
  ResolvedBlock,
  ResolvedCell,
  ResolvedInput,
  ResolvedProbe,
} from '../rules/types';

// Generators for the rules check. Later tasks add arbCellIndex, arbRule and arbFaultyRule here.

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
  fc.constantFrom('Sheet1', 'My Sheet', "O'Brien", 'Data_2', '\u00c9t\u00e9', 'Sales 2026', "''"),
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
