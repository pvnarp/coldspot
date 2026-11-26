// @vitest-environment jsdom
// Task 22.1 (CR-4, part one): each sample shows its description under its label.
// Spec 1's SampleList test in importPanel.test.tsx ("lists every manifest entry in order, each with
// the label Invented test material") covers the count, the order, the button text and the mark, so
// this file checks only the description and where it sits (PR #51 review round 1).
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SAMPLE_WORKBOOKS } from '../samples/manifest';
import { SampleList } from './SampleList';

afterEach(cleanup);

describe('SampleList descriptions', () => {
  it('puts each description in its own paragraph under the label and the mark of the same entry', () => {
    render(<SampleList onOpenSample={() => undefined} disabled={false} />);
    for (const sample of SAMPLE_WORKBOOKS) {
      const button = screen.getByRole('button', { name: sample.label });
      const item = button.closest('li');
      if (item === null) throw new Error(`no list item for ${sample.label}`);
      const description = within(item).getByText(sample.description);
      // A block of its own, a child of the entry, right after the mark, which follows the button.
      expect(description.tagName).toBe('P');
      expect(description.parentElement).toBe(item);
      const mark = description.previousElementSibling;
      expect(mark?.textContent?.trim()).toBe('Invented test material');
      expect(mark?.previousElementSibling).toBe(button);
      expect(button.contains(description)).toBe(false);
    }
  });
});
