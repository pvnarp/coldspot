// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { StepInfo } from '../guided/stepTrack';
import { StepTrack } from './StepTrack';

// Task 14.2 fix (Requirement 1, criterion 3): a done Step reads "1 Open a sheet, done" in its visible
// text and in its accessible name, with a separator before "done". Limit: jsdom.

afterEach(cleanup);

const info = (step: 1 | 2 | 3, label: StepInfo["label"], patch: Partial<StepInfo>): StepInfo => ({
  step,
  label,
  available: true,
  current: false,
  done: false,
  ...patch,
});

describe('StepTrack separator before the completed state', () => {
  it('puts ", " before "done" in the text and the accessible name', () => {
    render(
      <StepTrack
        steps={[
          info(1, '1 Open a sheet', { done: true }),
          info(2, '2 Say what should hold', { current: true }),
          info(3, '3 See what breaks', { available: false }),
        ]}
        onStep={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: '1 Open a sheet, done' }).textContent).toBe('1 Open a sheet, done');
    expect(screen.getByRole('button', { name: '2 Say what should hold, current' })).toBeTruthy();
  });
});
