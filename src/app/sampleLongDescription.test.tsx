// @vitest-environment jsdom
// Task 22.1 (CR-4, part one): a long description does not remove the label.
// The manifest is replaced here by one entry with a very long description.
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const DESCRIPTION = `Invented test material: ${'a very long description '.repeat(200)}`.trim();

vi.mock('../samples/manifest', () => ({
  SAMPLE_WORKBOOKS: [
    {
      id: 'long-sample',
      label: 'Long sample',
      fileName: 'long-sample.xlsx',
      description: `Invented test material: ${'a very long description '.repeat(200)}`.trim(),
    },
  ],
}));

import { SampleList } from './SampleList';

afterEach(cleanup);

describe('SampleList with a long description', () => {
  it('still shows the label, the mark and the whole description in the same entry', () => {
    render(<SampleList onOpenSample={() => undefined} disabled={false} />);
    const button = screen.getByRole('button', { name: 'Long sample' });
    expect(button.textContent).toBe('Long sample');
    // Scoped to the entry, so a mark or description moved elsewhere fails (PR #51 review round 1).
    const item = button.closest('li');
    if (item === null) throw new Error('no list item');
    expect(within(item).getByText('Invented test material')).toBeTruthy();
    expect(within(item).getByText(DESCRIPTION).tagName).toBe('P');
  });
});
