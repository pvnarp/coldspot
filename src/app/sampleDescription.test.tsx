// @vitest-environment jsdom
// Task 22.1 (CR-4, part one): each sample shows its description under its label.
// Spec 1's SampleList test in importPanel.test.tsx ("lists every manifest entry in order, each with
// the label Invented test material") covers the count, the order, the button text and the mark, so
// this file checks only the description and where it sits (PR #51 review rounds 1 and 2).
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SAMPLE_WORKBOOKS } from '../samples/manifest';
import { SampleList } from './SampleList';

afterEach(cleanup);

describe('SampleList descriptions', () => {
  it('puts each description in a block of its own under the label and the mark of the same entry', () => {
    render(<SampleList onOpenSample={() => undefined} disabled={false} />);
    for (const sample of SAMPLE_WORKBOOKS) {
      const button = screen.getByRole('button', { name: sample.label });
      const item = button.closest('li');
      if (item === null) throw new Error(`no list item for ${sample.label}`);
      const description = within(item).getByText(sample.description);
      const mark = within(item).getByText('Invented test material');
      // In the entry, after the button and the mark in reading order, outside both, and a block of
      // its own, so it sits under them, not beside them. The markup around it is free (PR #51
      // review round 2). Layout itself is a browser question.
      expect(button.contains(description)).toBe(false);
      expect(mark.contains(description)).toBe(false);
      expect(button.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(mark.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(getComputedStyle(description).display).toBe('block');
    }
  });
});
