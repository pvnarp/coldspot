// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MACROS_MESSAGE } from '../../model/findings';
import { MacrosWarning } from '../parts/MacrosWarning';
import { FileProblem } from './FileProblem';

// Task 7.1 (Requirements 4.3, 4.6, 16.3). Limit: jsdom, no layout.

afterEach(cleanup);

const PROBLEM = { text: 'The file could not be read.', fix: 'Save a fresh copy and open that.' };

describe('FileProblem (Requirement 4, criterion 6)', () => {
  it('has the alert role and states the problem first', () => {
    render(<FileProblem problem={PROBLEM} onChoose={() => undefined} />);
    const alert = screen.getByRole('alert');
    expect(alert.textContent?.startsWith(PROBLEM.text)).toBe(true);
    expect(alert.textContent).toContain(PROBLEM.fix);
  });

  it('offers exactly one Heat_Button, "Choose another file", that calls onChoose', () => {
    const onChoose = vi.fn();
    const { container } = render(<FileProblem problem={PROBLEM} onChoose={onChoose} />);
    expect(container.querySelectorAll('[data-heat]')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Choose another file' }));
    expect(onChoose).toHaveBeenCalledTimes(1);
  });

  it('embedded drops the Heat_Button and keeps the alert', () => {
    const { container } = render(<FileProblem problem={PROBLEM} onChoose={() => undefined} embedded />);
    expect(container.querySelectorAll('[data-heat]')).toHaveLength(0);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('renders classes only, no style attribute', () => {
    const { container } = render(<FileProblem problem={PROBLEM} onChoose={() => undefined} />);
    expect(container.querySelector('[style]')).toBeNull();
  });
});

describe('MacrosWarning (Requirement 4, criterion 3)', () => {
  it('shows the given text and the fixed sentence, with no alert role and no button', () => {
    const { container } = render(<MacrosWarning text={MACROS_MESSAGE} />);
    expect(container.textContent).toBe(`${MACROS_MESSAGE} Results cover the formulas only.`);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.querySelector('[style]')).toBeNull();
  });
});
