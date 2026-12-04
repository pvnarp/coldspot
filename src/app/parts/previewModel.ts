// The sheet preview of "Where it breaks" (cold-read-design, task 17.22, delta 5.1 and 6.5), as plain
// data. It is built from a DetailView: the Breaking_Input cells (`compare.after.rows`) and the broken
// cell (`compare.after.watched`). No DOM, no React, no worker call.
//
// Limits: only cells on the broken cell's sheet are drawn (the others stay in the Breaking_Input
// list), and only the rows that hold a cell are drawn.

import type { DetailView } from '../../rules/view/detailView';

export type PreviewCellKind = 'input' | 'ghost' | 'blank';

export interface PreviewCell {
  kind: PreviewCellKind;
  /** The value text of an input or the ghost cell, or "..." for a blank. */
  value: string;
}

export interface PreviewColumn {
  /** "B", or "C to L" for a run of columns that holds no cell. */
  header: string;
  /** True for the run column. */
  gap: boolean;
}

export interface PreviewRow {
  row: number;
  cells: PreviewCell[];
}

export interface SheetPreviewModel {
  sheet: string;
  columns: PreviewColumn[];
  rows: PreviewRow[];
}

interface Ref {
  sheet: string;
  col: number;
  row: number;
}

const BLANK = '...';

export function columnNumber(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

export function columnLetters(n: number): string {
  let rest = n;
  let out = '';
  while (rest > 0) {
    const r = (rest - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    rest = Math.floor((rest - 1) / 26);
  }
  return out;
}

/** "Sheet!B19" or "'My sheet'!$B$19" as a sheet, column number and row, or null. */
export function parseCellLabel(label: string): Ref | null {
  const at = label.lastIndexOf('!');
  if (at < 0) return null;
  const match = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(label.slice(at + 1));
  if (match === null) return null;
  const letters = (match[1] ?? '').toUpperCase();
  const row = Number(match[2]);
  if (!Number.isSafeInteger(row) || row < 1) return null;
  return { sheet: label.slice(0, at), col: columnNumber(letters), row };
}

/** The preview of a DetailView, or null when its broken cell has no readable address. */
export function sheetPreview(detail: DetailView): SheetPreviewModel | null {
  const watched = detail.compare.after.watched;
  if (watched === null) return null;
  const broken = parseCellLabel(watched.label);
  if (broken === null) return null;
  const inputs: { ref: Ref; value: string }[] = [];
  for (const line of detail.compare.after.rows) {
    const ref = parseCellLabel(line.label);
    if (ref !== null && ref.sheet === broken.sheet) inputs.push({ ref, value: line.value });
  }
  const colSet = new Set<number>([broken.col, ...inputs.map((i) => i.ref.col)]);
  const rowSet = new Set<number>([broken.row, ...inputs.map((i) => i.ref.row)]);
  const cols = [...colSet].sort((a, b) => a - b);
  const rows = [...rowSet].sort((a, b) => a - b);

  // Columns, with one run column where two drawn columns are not next to each other.
  const columns: PreviewColumn[] = [];
  const slots: (number | null)[] = [];
  cols.forEach((col, i) => {
    const prev = cols[i - 1];
    if (prev !== undefined && col - prev > 1) {
      const from = columnLetters(prev + 1);
      const to = columnLetters(col - 1);
      columns.push({ header: from === to ? from : `${from} to ${to}`, gap: true });
      slots.push(null);
    }
    columns.push({ header: columnLetters(col), gap: false });
    slots.push(col);
  });

  return {
    sheet: broken.sheet,
    columns,
    rows: rows.map((row) => ({
      row,
      cells: slots.map((col): PreviewCell => {
        if (col === null) return { kind: 'blank', value: BLANK };
        if (col === broken.col && row === broken.row) return { kind: 'ghost', value: watched.value };
        const input = inputs.find((i) => i.ref.col === col && i.ref.row === row);
        return input === undefined ? { kind: 'blank', value: BLANK } : { kind: 'input', value: input.value };
      }),
    })),
  };
}
