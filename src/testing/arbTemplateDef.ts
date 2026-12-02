import fc from 'fast-check';
import { TEMPLATES } from '../app/guided/templates';
import type { TemplateId } from '../app/guided/templates';
import type { CellModel, WorkbookModel } from '../model/workbook';

// Generator for the guided page's template tests (spec 3, task 9.2). Each case is one template with
// random sheet name, row and numbers, the slot text that fills it, and a small workbook model in
// which that text binds under spec 2 Requirement 4. The generator does not import the code under
// test other than the template table, which it needs for the ids.

export interface TemplateCase {
  id: TemplateId;
  /** The sheet name as the model writes it. */
  sheet: string;
  /** Slot text, in the shape `buildSpec` reads. Addresses are typed in mixed case. */
  slots: Record<string, string>;
  /** The canonical addresses the slots stand for, by slot id (a range is "A1:B2"). */
  canonical: Record<string, string>;
  /** The numbers drawn for the bounds limits. */
  lower: number;
  upper: number;
  model: WorkbookModel;
}

// Plain names and names that need quotes in a Cell_Label (a space, an apostrophe, a dash).
const arbSheetName = fc.constantFrom('Sheet1', 'Pay', 'Q1 Sales', "O'Brien", 'Data_2', 'Fees-2026');

const constant = (address: string, value: number): CellModel => ({
  address,
  kind: 'constant',
  value: { type: 'number', value },
});
const formula = (address: string, text: string): CellModel => ({ address, kind: 'formula', formula: text });

function modelOf(sheet: string, cells: CellModel[]): WorkbookModel {
  return {
    fileName: 'case.xlsx',
    date1904: false,
    sheets: [{ name: sheet, visibility: 'visible', cells }],
    names: [],
    externalLinks: [],
  };
}

// A mixed-case spelling of an address, which spec 2 reads as the same cell.
function typed(address: string, lower: boolean): string {
  return lower ? address.toLowerCase() : address;
}

const arbProbe = fc.record({
  min: fc.integer({ min: 0, max: 5 }),
  span: fc.integer({ min: 1, max: 6 }),
  step: fc.constantFrom(1, 0.5),
});

function probeSlots(id: string, p: { min: number; span: number; step: number }): Record<string, string> {
  return { [`${id}.min`]: String(p.min), [`${id}.max`]: String(p.min + p.span), [`${id}.step`]: String(p.step) };
}

export const arbTemplateDef: fc.Arbitrary<TemplateCase> = fc
  .record({
    id: fc.constantFrom(...TEMPLATES.map((t) => t.id)),
    sheet: arbSheetName,
    row: fc.integer({ min: 1, max: 60 }),
    lower: fc.integer({ min: 0, max: 40 }),
    gap: fc.integer({ min: 1, max: 900 }),
    lowercase: fc.boolean(),
    probeA: arbProbe,
    probeB: arbProbe,
  })
  .map(({ id, sheet, row, lower, gap, lowercase, probeA, probeB }): TemplateCase => {
    const r = row;
    const base = { sheet, lower, upper: lower + gap };
    const withSheet = (canonical: Record<string, string>, extra: Record<string, string>): Record<string, string> => {
      const slots: Record<string, string> = { ...extra };
      for (const [slot, address] of Object.entries(canonical)) {
        slots[slot] = typed(address, lowercase);
        slots[`${slot}.sheet`] = sheet;
      }
      return slots;
    };
    switch (id) {
      case 'offsetting_pair': {
        const canonical = { watched: `F${r}`, refund: `C${r}`, rebooking: `D${r}`, base: `B${r}` };
        return {
          ...base,
          id,
          canonical,
          slots: withSheet(canonical, { ...probeSlots('base', probeA), ...probeSlots('refund', probeB) }),
          model: modelOf(sheet, [
            constant(`B${r}`, 10),
            constant(`C${r}`, 1),
            constant(`D${r}`, 1),
            formula(`F${r}`, `B${r}+C${r}-D${r}`),
          ]),
        };
      }
      case 'direction': {
        const canonical = { watched: `E${r}`, input: `B${r}` };
        return {
          ...base,
          id,
          canonical,
          slots: withSheet(canonical, probeSlots('input', probeA)),
          model: modelOf(sheet, [constant(`B${r}`, 3), formula(`E${r}`, `B${r}*2`)]),
        };
      }
      case 'bounds': {
        const canonical = { watched: `E${r}`, inputs: `B${r}:B${r + 2}` };
        return {
          ...base,
          id,
          canonical,
          slots: withSheet(canonical, {
            lower: String(base.lower),
            upper: String(base.upper),
            ...probeSlots('inputs', probeA),
          }),
          model: modelOf(sheet, [
            constant(`B${r}`, 1),
            constant(`B${r + 1}`, 2),
            constant(`B${r + 2}`, 3),
            formula(`E${r}`, `SUM(B${r}:B${r + 2})`),
          ]),
        };
      }
      case 'totals': {
        const canonical = { total: `B${r + 3}`, rows: `B${r}:B${r + 2}`, inputs: `C${r}:C${r + 2}` };
        return {
          ...base,
          id,
          canonical,
          slots: withSheet(canonical, probeSlots('inputs', probeA)),
          model: modelOf(sheet, [
            formula(`B${r}`, `C${r}*2`),
            formula(`B${r + 1}`, `C${r + 1}*2`),
            formula(`B${r + 2}`, `C${r + 2}*2`),
            constant(`C${r}`, 1),
            constant(`C${r + 1}`, 2),
            constant(`C${r + 2}`, 3),
            formula(`B${r + 3}`, `SUM(B${r}:B${r + 2})`),
          ]),
        };
      }
      case 'resort': {
        const canonical = { watched: `D${r + 5}`, sortBlock: `A${r}:C${r + 4}` };
        return {
          ...base,
          id,
          canonical,
          slots: withSheet(canonical, {}),
          // Every cell of the block must hold something, so the block is filled.
          model: modelOf(sheet, [
            ...[0, 1, 2, 3, 4].flatMap((dr) =>
              ['A', 'B', 'C'].map((col, i) => constant(`${col}${r + dr}`, dr * 3 + i + 1)),
            ),
            formula(`D${r + 5}`, `SUM(A${r}:C${r + 4})`),
          ]),
        };
      }
    }
  });
