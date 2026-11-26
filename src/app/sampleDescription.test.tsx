// @vitest-environment jsdom
// Task 22.1 (CR-4, part one): each sample shows its description under its label.
// Spec 1's SampleList test in importPanel.test.tsx covers the label and the
// "Invented test material" mark, but not the description.
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SAMPLE_WORKBOOKS } from '../samples/manifest';
import { SampleList } from './SampleList';

afterEach(cleanup);

describe('SampleList descriptions', () => {
  it('shows each sample label, the mark and its description', () => {
    render(<SampleList onOpenSample={() => undefined} disabled={false} />);
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(SAMPLE_WORKBOOKS.length);
    SAMPLE_WORKBOOKS.forEach((sample, index) => {
      const item = items[index];
      if (item === undefined) {
        throw new Error('missing item');
      }
      expect(within(item).getByRole('button').textContent).toBe(sample.label);
      expect(within(item).getByText('Invented test material')).toBeTruthy();
      expect(within(item).getByText(sample.description)).toBeTruthy();
    });
  });

  it('puts the description after the label button in the same item', () => {
    render(<SampleList onOpenSample={() => undefined} disabled={false} />);
    const items = screen.getAllByRole('listitem');
    SAMPLE_WORKBOOKS.forEach((sample, index) => {
      const item = items[index];
      if (item === undefined) {
        throw new Error('missing item');
      }
      const button = within(item).getByRole('button');
      const description = within(item).getByText(sample.description);
      expect(
        button.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });
  });

  it('keeps the button label unchanged by every description', () => {
    render(<SampleList onOpenSample={() => undefined} disabled={false} />);
    for (const sample of SAMPLE_WORKBOOKS) {
      const button = screen.getByRole('button', { name: sample.label });
      expect(button.textContent).toBe(sample.label);
      expect(button.textContent).not.toContain(sample.description);
    }
  });
});
