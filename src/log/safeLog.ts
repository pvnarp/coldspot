import { FAULT_CATEGORIES, FAULT_CODES } from '../worker/protocol';
import type { Fault } from '../worker/protocol';

// The only module that writes to the console. One call writes one record made of the category and
// the code and nothing else, so no message text, stack or cell content can reach the console.
//
// Reading of the design: the record is built from allow lists, not copied from the argument. A
// value that is not a known category or code (for example a field that holds library text, or a
// getter) is replaced by 'unknown', so even a bad caller cannot put free text in the record. Each
// field is read once.
export function logFault(fault: Fault): void {
  const input: Partial<Record<'category' | 'code', unknown>> = fault;
  const rawCategory: unknown = input.category;
  const rawCode: unknown = input.code;
  const category = FAULT_CATEGORIES.find((known) => known === rawCategory) ?? 'unknown';
  const code = FAULT_CODES.find((known) => known === rawCode) ?? 'unknown';
  console.error({ category, code });
}
