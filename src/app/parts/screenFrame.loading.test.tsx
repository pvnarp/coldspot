// @vitest-environment jsdom
// Focus and the Loading Screen (spec 3, task 6.4). The Loading Screen shows the Landing page with the
// Drop_Zone disabled, so ScreenFrame does not take focus when it begins. The Screen that ends the
// load does. Found by the large-workbook responsiveness test in e2e/.

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ScreenFrame } from './ScreenFrame';

afterEach(cleanup);

describe('ScreenFrame and the Loading Screen', () => {
  it('leaves focus where it is when the Screen changes to loading', () => {
    const { rerender } = render(
      <ScreenFrame screen="landing">
        <h1>Landing</h1>
        <input aria-label="elsewhere" />
      </ScreenFrame>,
    );
    const elsewhere = screen.getByLabelText('elsewhere');
    elsewhere.focus();
    rerender(
      <ScreenFrame screen="loading">
        <h1>Landing</h1>
        <input aria-label="elsewhere" />
      </ScreenFrame>,
    );
    expect(screen.getByRole('heading', { name: 'Landing' })).not.toBe(document.activeElement);
    expect(document.activeElement).toBe(elsewhere);
  });

  it('moves focus to the heading of the Screen that ends the load', () => {
    const { rerender } = render(
      <ScreenFrame screen="loading">
        <h1>Opening</h1>
      </ScreenFrame>,
    );
    rerender(
      <ScreenFrame screen="say">
        <h1>Say what should hold</h1>
      </ScreenFrame>,
    );
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Say what should hold' }));
  });
});
