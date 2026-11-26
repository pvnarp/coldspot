// @vitest-environment jsdom
// Task 22.1 (CR-4, part one): a long description does not remove the label.
// The manifest is replaced here by one entry with a very long description.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../samples/manifest', () => ({
  SAMPLE_WORKBOOKS: [
    {
      id: 'long-sample',
      label: 'Long sample',
      description: `Invented test material: ${'a very long description '.repeat(200)}`,
    },
  ],
}));

import { SampleList } from './SampleList';

afterEach(cleanup);

describe('SampleList with a long description', () => {
  it('still shows the label, the mark and the whole description', () => {
    render(<SampleList onOpenSample={() => undefined} disabled={false} />);
    const button = screen.getByRole('button', { name: 'Long sample' });
    expect(button.textContent).toBe('Long sample');
    expect(screen.getByText('Invented test material')).toBeTruthy();
    const description = `Invented test material: ${'a very long description '.repeat(200)}`;
    expect(screen.getByText(description.trim())).toBeTruthy();
  });
});
