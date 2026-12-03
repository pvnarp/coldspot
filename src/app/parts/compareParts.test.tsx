// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CompareRow } from './CompareRow';
import { CopyBlock } from './CopyBlock';
import { TriedStrip } from './TriedStrip';

// Task 16.7 (Requirement 13, criteria 5, 10 and 13): the parts of the Finding_Detail from literal props.

afterEach(cleanup);

describe('CompareRow', () => {
  it('renders two dl blocks, before and after, with their rows and the watched line', () => {
    const { container } = render(
      <CompareRow
        before={{ title: 'before', rows: [{ label: 'S!A1', value: '2.00' }], watched: { label: 'S!B1', value: '4.00' } }}
        after={{ title: 'after', rows: [{ label: 'S!A1', value: '9.00' }], watched: null }}
      />,
    );
    expect(container.querySelectorAll('dl')).toHaveLength(2);
    expect(screen.getByRole('region', { name: 'before' }).textContent).toContain('S!B1');
    expect(screen.getByRole('region', { name: 'before' }).textContent).toContain('4.00');
    expect(screen.getByRole('region', { name: 'after' }).textContent).not.toContain('S!B1');
    expect(container.querySelectorAll('[style]')).toHaveLength(0);
  });
});

describe('TriedStrip', () => {
  it('starts collapsed, opens by its button, and shows the lines and the closing sentence', () => {
    render(<TriedStrip view={{ heading: 'Coldspot tried 2,000 scenarios.', lines: ['S!A1: from 0 to 3 in steps of 1'], note: null, other: 'Other inputs were not tried.' }} />);
    const button = screen.getByRole('button', { name: 'What was tried' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('S!A1: from 0 to 3 in steps of 1')).toBeTruthy();
    expect(screen.getByText('Other inputs were not tried.')).toBeTruthy();
  });
});

describe('CopyBlock', () => {
  it('renders nothing unless it is a fallback', () => {
    const { container } = render(<CopyBlock text="a = 1" fallback={false} />);
    expect(container.firstChild).toBeNull();
  });

  it('shows a read-only text field with its text selected on mount', () => {
    render(<CopyBlock text={'a = 1\nb = 2'} fallback />);
    const area = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(area.readOnly).toBe(true);
    expect(area.value).toBe('a = 1\nb = 2');
    expect(area.selectionStart).toBe(0);
    expect(area.selectionEnd).toBe(area.value.length);
  });
});
