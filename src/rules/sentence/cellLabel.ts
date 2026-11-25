// Cell_Label: how a cell is named in a rule sentence. The sheet name is written as in the model.
// If it has any character that is not a letter, a digit or an underscore (Unicode letters and
// decimal digits), it is written in single quotes with each apostrophe doubled. Then "!" and the
// canonical address.

import { parseCellAddress } from '../../model/address';
import type { ResolvedCell } from '../types';

const PLAIN_NAME = /^[\p{L}\p{Nd}_]*$/u;

export function cellLabel(cell: ResolvedCell): string {
  const name = PLAIN_NAME.test(cell.sheet) ? cell.sheet : `'${cell.sheet.replace(/'/g, "''")}'`;
  return `${name}!${cell.address}`;
}

// The inverse of `cellLabel`. Returns undefined for text that `cellLabel` cannot have written.
export function parseCellLabel(label: string): ResolvedCell | undefined {
  let sheet: string;
  let rest: string;
  if (label.startsWith("'")) {
    let i = 1;
    let name = '';
    let closed = false;
    while (i < label.length) {
      const ch = label.charAt(i);
      if (ch === "'") {
        if (label.charAt(i + 1) === "'") {
          name += "'";
          i += 2;
          continue;
        }
        closed = true;
        i += 1;
        break;
      }
      name += ch;
      i += 1;
    }
    if (!closed || label.charAt(i) !== '!') return undefined;
    // cellLabel quotes only names that are not plain, so a quoted plain name is not its output.
    if (PLAIN_NAME.test(name)) return undefined;
    sheet = name;
    rest = label.slice(i + 1);
  } else {
    const bang = label.indexOf('!');
    if (bang < 0) return undefined;
    sheet = label.slice(0, bang);
    if (!PLAIN_NAME.test(sheet)) return undefined;
    rest = label.slice(bang + 1);
  }
  const parsed = parseCellAddress(rest);
  if (!parsed.ok || parsed.canonical !== rest) return undefined;
  return { sheet, address: rest };
}

// Keeps the given order (no sorting): "A", "A and B", "A, B and C".
export function joinLabels(labels: readonly string[]): string {
  if (labels.length <= 1) return labels[0] ?? '';
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}
