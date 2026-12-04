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
      const title = within(button).getByText(sample.label);
      const description = within(item).getByText(sample.description);
      const mark = within(item).getByText('Invented test material');
      // Requirement 39: the title, the mark and the description are all inside the one button, the
      // description after the title and the mark in reading order and outside both. Its block layout
      // comes from the stylesheet, which jsdom does not load, so the browser spec checks that.
      expect(button.contains(description)).toBe(true);
      expect(button.contains(mark)).toBe(true);
      expect(title.contains(description)).toBe(false);
      expect(mark.contains(description)).toBe(false);
      expect(title.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(mark.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(button.querySelectorAll('a, button, input, select, textarea')).toHaveLength(0);
    }
  });
});
