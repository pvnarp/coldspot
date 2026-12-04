// @vitest-environment jsdom
// Feature: guided-check-ui, Property 22: No screen text says more than a test can
// Validates: Requirements 11.11, 14.6, 16.14, 16.15 (task 17.3).
// Generator: `arbScreenProps` (every Screen and verdict, with and without a Macros_Warning, a
// Not_Narrowed_Note, a Lookup_Warning and the All_Clear_State). Oracle, written here: the text outside
// the `data-workbook` nodes holds none of "proves", "proved", "proven", "verified", "passed",
// "guaranteed", "safe", "should pay"; "proof" appears only in a sentence that says a result is not a
// proof; and on the All_Clear_State "correct" is banned too.
// Limits: jsdom text only, with the generated Workbook_Data strings free of the banned words (the marks
// are checked by the negative tests below). It scans the Screens' own text, not the Top_Band or the
// page title. The Kiro IDE property run of this test is the owner's.
import { cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { BindingReasonCode } from '../../rules/types';
import { arbScreenProps } from '../../testing/arbScreenProps';
import { CheckingScreen } from './CheckingScreen';
import { FixScreen } from './FixScreen';

afterEach(cleanup);

const BANNED = /\b(proves|proved|proven|verified|passed|guaranteed|safe|should pay)\b/i;
const PROOF = /\bproof\b/i;
const NOT_A_PROOF = /\bnot a proof\b/i;
const CORRECT = /\bcorrect\b/i;

/** The text of the node with every `data-workbook` node left out, one space between text nodes. */
function textOutsideWorkbookData(root: HTMLElement): string {
  const copy = root.cloneNode(true) as HTMLElement;
  for (const node of Array.from(copy.querySelectorAll('[data-workbook]'))) node.remove();
  const parts: string[] = [];
  const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) parts.push((n.textContent ?? '').trim());
  return parts.filter((p) => p !== '').join(' ');
}

/** The problems in a text, as strings. Empty when the text is honest. */
function overclaims(text: string, allClear: boolean): string[] {
  const found: string[] = [];
  const banned = BANNED.exec(text);
  if (banned !== null) found.push(`banned word "${banned[0]}"`);
  if (allClear && CORRECT.test(text)) found.push('banned word "correct" in the All_Clear_State');
  // The text is read sentence by sentence, because "not a proof" clears only its own sentence.
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    if (PROOF.test(sentence) && !NOT_A_PROOF.test(sentence)) found.push(`"proof" outside a "not a proof" sentence: ${sentence}`);
  }
  return found;
}

describe('Feature: guided-check-ui, Property 22: No screen text says more than a test can', () => {
  it('no Screen says more than a test can (Requirements 11.11, 14.6, 16.14, 16.15)', () => {
    fc.assert(
      fc.property(arbScreenProps, (made) => {
        const view = render(made.element);
        const text = textOutsideWorkbookData(view.container);
        view.unmount();
        expect(overclaims(text, made.allClear), `${made.name}: ${text}`).toEqual([]);
      }),
      { numRuns: 200 },
    );
  });

  it('keeps the generated cases wide: every Screen name shows up', () => {
    const names = new Set<string>();
    fc.assert(
      fc.property(arbScreenProps, (made) => {
        names.add(made.name);
      }),
      { numRuns: 400 },
    );
    for (const name of ['landing', 'file problem', 'say', 'fix', 'checking', 'overview', 'all clear', 'results', 'detail', 'toast', 'footer']) {
      expect(names.has(name), name).toBe(true);
    }
  });
  it('reaches the refund labels, every rule kind and the Fix_Hints of every reason code', () => {
    const text = new Set<string>();
    fc.assert(
      fc.property(arbScreenProps, (made) => {
        const view = render(made.element);
        const all = view.container.textContent ?? '';
        view.unmount();
        if (made.name === 'detail' && all.includes('pay before the refund')) text.add('refund labels on the detail');
        if (made.name === 'fix') {
          for (const entry of Object.values(HINT_SAMPLES)) if (all.includes(entry)) text.add(entry);
        }
        if (made.name === 'overview' || made.name === 'results') {
          for (const phrase of ['Not checked', 'Fix this rule', 'Can\u2019t test', 'Holds']) if (all.includes(phrase)) text.add(phrase);
        }
      }),
      { numRuns: 1500 },
    );
    expect(text.has('refund labels on the detail')).toBe(true);
    // One fixed fragment of each reason code's Fix_Hint shows up.
    for (const entry of Object.values(HINT_SAMPLES)) expect(text.has(entry), entry).toBe(true);
    expect(text.has('Fix this rule')).toBe(true);
  });
});

// One fixed fragment of the hint of each reason code (the text around the typed subject).
const HINT_SAMPLES: Record<BindingReasonCode, string> = {
  unknown_sheet: 'has no sheet named',
  invalid_address: 'is not an address Coldspot can read',
  too_many_cells: 'covers more cells than Coldspot can use',
  formula_cell: 'holds a formula, so Coldspot cannot change it',
  empty_cell: ' is empty.',
  not_a_number: 'does not hold a number',
  not_a_usable_constant: 'holds an error value',
  too_few_rows: 'covers fewer than two rows',
  duplicate_cell: 'is listed more than once',
  cell_used_twice: 'is used for two different parts of the rule',
  lower_above_upper: 'is above the upper number',
  min_above_max: 'is above the last value',
  resolution_not_positive: 'is not above zero',
  negative_refund_amount: 'start below zero',
  non_finite_number: 'is not a number Coldspot can use',
  probe_range_missing: 'Say which values to try for',
};

describe('the scan on the real Screens (negative controls)', () => {
  const FIX_DRAFT = { templateId: 'direction', slots: {}, editing: null } as const;
  const noop = (): void => undefined;
  const fixScreen = (hint: string, subjects: readonly string[] | undefined): ReactElement =>
    createElement(FixScreen, {
      draft: FIX_DRAFT,
      sheets: ['Data'],
      hints: [{ slotId: 'watched', hint, fix: 'Pick a cell that holds a number.' }],
      ...(subjects === undefined ? {} : { subjects }),
      onEdit: noop,
      onAdd: noop,
      onBack: noop,
    });
  const scan = (element: ReactElement): string[] => {
    const view = render(element);
    const found = overclaims(textOutsideWorkbookData(view.container), false);
    view.unmount();
    return found;
  };

  it('the fixed copy of the Checking_Screen is scanned, the running sentence is not', () => {
    const checking = (running: string | null): ReactElement =>
      createElement(CheckingScreen, { finished: 0, total: 1, runningSentence: running, budget: 2000, planned: 78, reduced: true });
    const view = render(checking('Data'));
    expect(textOutsideWorkbookData(view.container)).toContain('Checking:');
    view.unmount();
    // Workbook_Data with a banned word is left out of the scan, as intended.
    expect(scan(checking('verified'))).toEqual([]);
    // The same real Screen with its fixed prefix changed (a test-only edit of the rendered node) fails the scan.
    const edited = render(checking('Data'));
    const prefix = edited.container.querySelector('.checking-running')?.firstChild;
    if (prefix === null || prefix === undefined) throw new Error('no prefix node');
    prefix.textContent = 'Verified: ';
    expect(overclaims(textOutsideWorkbookData(edited.container), false)).not.toEqual([]);
    edited.unmount();
  });

  it('the fixed copy of a Fix_Hint is scanned, only the typed subject is left out', () => {
    // A banned word typed by the user is Workbook_Data: left out.
    expect(scan(fixScreen('Sheet safe is empty.', ['safe']))).toEqual([]);
    // The same word in the app text around the subject is found.
    expect(scan(fixScreen('This is verified. safe is empty.', ['safe']))).not.toEqual([]);
    // A subject the hint does not hold as written marks nothing, so the whole hint is scanned.
    expect(scan(fixScreen('This sheet is guaranteed.', ['nothing here']))).not.toEqual([]);
    // Without subjects the whole hint is marked, as before.
    expect(scan(fixScreen('This sheet is guaranteed.', undefined))).toEqual([]);
  });

  it('the fixed Suggested_Fix of a Fix_Hint is scanned', () => {
    const view = render(fixScreen('Data is empty.', ['Data']));
    const fixNode = view.container.querySelector('.fix-hint-fix');
    if (fixNode === null) throw new Error('no fix node');
    fixNode.textContent = 'Now it is proven.';
    expect(overclaims(textOutsideWorkbookData(view.container), false)).not.toEqual([]);
    view.unmount();
  });
});

describe('the scan itself (negative tests)', () => {
  const html = (inner: string): HTMLElement => {
    const div = document.createElement('div');
    div.innerHTML = inner;
    return div;
  };

  it('flags each banned word in the page text', () => {
    for (const word of ['proves', 'proved', 'proven', 'verified', 'passed', 'guaranteed', 'safe', 'should pay']) {
      expect(overclaims(textOutsideWorkbookData(html(`<p>This sheet ${word} it.</p>`)), false), word).not.toEqual([]);
    }
  });

  it('flags "proof" unless its sentence says it is not a proof', () => {
    expect(overclaims('This is a proof.', false)).not.toEqual([]);
    expect(overclaims('This is a test of those scenarios, not a proof.', false)).toEqual([]);
    expect(overclaims('A fine proof. This is not a proof.', false)).not.toEqual([]);
  });

  it('flags "correct" on the All_Clear_State only', () => {
    expect(overclaims('The sheet is correct.', true)).not.toEqual([]);
    expect(overclaims('The sheet is correct.', false)).toEqual([]);
  });

  it('leaves out a banned word inside a data-workbook node and keeps one outside it', () => {
    const page = html('<p>Sheet <span data-workbook>safe</span> loaded.</p>');
    expect(textOutsideWorkbookData(page)).toBe('Sheet loaded.');
    expect(overclaims(textOutsideWorkbookData(page), false)).toEqual([]);
    expect(overclaims(textOutsideWorkbookData(html('<p>Sheet safe loaded.</p>')), false)).not.toEqual([]);
  });
});
