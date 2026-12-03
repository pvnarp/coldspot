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
import { afterEach, describe, expect, it } from 'vitest';
import { arbScreenProps } from '../../testing/arbScreenProps';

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
