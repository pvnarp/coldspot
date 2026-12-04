// @vitest-environment jsdom
// Cold Read task 5.1: the Screen frame is the reading column. The Landing heading stays inside
// <main> (option B of design.md, "The hero in the band"), so the focus lookup is unchanged.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ScreenFrame } from './ScreenFrame';

afterEach(cleanup);

describe('ScreenFrame, Cold Read', () => {
  it('gives main the flow class and keeps screen-frame', () => {
    const { container } = render(<ScreenFrame screen="say"><p>x</p></ScreenFrame>);
    expect(container.querySelector('main')?.className).toBe('screen-frame flow');
  });

  it('still moves focus to the h1 inside main on a Screen change', () => {
    const { rerender } = render(<ScreenFrame screen="say"><h1>Say</h1></ScreenFrame>);
    rerender(<ScreenFrame screen="landing"><h1>Landing heading</h1></ScreenFrame>);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Landing heading' }));
  });
});
