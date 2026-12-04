// Copy_Text (spec 3, Requirement 13, criteria 7 and 8; design "Site config, toast and Copy_Text").
// One block of "{Cell_Label} = {value}" lines for each scenario of the Breaking_Input. Pure text: no
// DOM, no React and no clipboard call. Breaking_Inputs hold constants only (`BrokenDetail.inputs` is a
// list of `Slot`, and every `brokenResult` call in `checkRule.ts` fills it with numbers, text or
// booleans), so every cell has a `CopyValue`.
//
// shortcut: a number is written with `String(n)`, so -0 reads back as 0 and a non-finite number does
// not parse. Check values are finite and a -0 has no other effect, so this stays until one matters.

import { parseCellLabel } from '../sentence/cellLabel';

export type CopyValue = number | string | boolean;

/** `label` is a Cell_Label. */
export interface CopyLine {
  label: string;
  value: CopyValue;
}

const SEPARATOR = ' = ';

function valueText(value: CopyValue): string {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return `"${value.replace(/"/g, '""')}"`;
}

/** Blocks joined by one empty line; lines joined by a newline; no trailing newline. */
export function copyText(blocks: readonly (readonly CopyLine[])[]): string {
  return blocks.map((block) => block.map((l) => `${l.label}${SEPARATOR}${valueText(l.value)}`).join('\n')).join('\n\n');
}

interface Read<T> {
  value: T;
  end: number;
}

// The label ends at the first " = " whose text before it is a Cell_Label, so a sheet name that holds
// " = " inside its quotes is read whole.
function readLabel(text: string, from: number): Read<string> | null {
  let at = text.indexOf(SEPARATOR, from);
  while (at !== -1) {
    const label = text.slice(from, at);
    if (parseCellLabel(label) !== undefined) return { value: label, end: at + SEPARATOR.length };
    at = text.indexOf(SEPARATOR, at + 1);
  }
  return null;
}

function readValue(text: string, from: number): Read<CopyValue> | null {
  if (text.charAt(from) === '"') {
    let out = '';
    let i = from + 1;
    while (i < text.length) {
      const ch = text.charAt(i);
      if (ch === '"') {
        if (text.charAt(i + 1) === '"') {
          out += '"';
          i += 2;
          continue;
        }
        return { value: out, end: i + 1 };
      }
      out += ch;
      i += 1;
    }
    return null;
  }
  let end = text.indexOf('\n', from);
  if (end === -1) end = text.length;
  const token = text.slice(from, end);
  if (token === 'TRUE') return { value: true, end };
  if (token === 'FALSE') return { value: false, end };
  const n = Number(token);
  // Only the text `String(n)` writes is a number: no grouping, no "$", no leading zero.
  if (token !== '' && Number.isFinite(n) && String(n) === token) return { value: n, end };
  return null;
}

/** The inverse of `copyText`, or null when the text is not something `copyText` wrote. */
export function parseCopyText(text: string): CopyLine[][] | null {
  if (text === '') return [];
  const blocks: CopyLine[][] = [];
  let block: CopyLine[] = [];
  let at = 0;
  for (;;) {
    const label = readLabel(text, at);
    if (label === null) return null;
    const value = readValue(text, label.end);
    if (value === null) return null;
    block.push({ label: label.value, value: value.value });
    at = value.end;
    if (at === text.length) break;
    if (text.charAt(at) !== '\n') return null;
    if (text.charAt(at + 1) === '\n') {
      // One empty line between two blocks, and a line must follow it.
      blocks.push(block);
      block = [];
      at += 2;
    } else {
      at += 1;
    }
    if (at >= text.length || text.charAt(at) === '\n') return null;
  }
  blocks.push(block);
  return blocks;
}
