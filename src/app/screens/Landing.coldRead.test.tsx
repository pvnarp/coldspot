// @vitest-environment jsdom
// Cold Read tasks 4.3 and 7.1: the Landing hero stays in place, first in the Screen, so it sits inside
// <main> where e2e/lockdown.spec.ts looks for it; CSS paints the band behind it. The two sentences of
// the "What a check finds" card take the `fine` class. Limit: jsdom applies no CSS.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SITE_CONFIG } from '../guided/siteConfig';
import { LANDING_TEXT, Landing } from './Landing';

afterEach(cleanup);

describe('Landing, Cold Read', () => {
  it('renders the headline and audience first, in place', () => {
    const { container } = render(
      <main>
        <Landing problem={null} busy={null} config={SITE_CONFIG} onOpenFiles={vi.fn()} onOpenSample={vi.fn()} />
      </main>,
    );
    const root = container.querySelector('main .screen-landing');
    expect(root?.children[0]?.tagName).toBe('H1');
    expect(root?.children[0]?.textContent).toBe(LANDING_TEXT.headline);
    expect(root?.children[1]?.textContent).toBe(LANDING_TEXT.audience);
  });

  it('marks the two card sentences as fine print', () => {
    const { container } = render(<Landing problem={null} busy={null} config={SITE_CONFIG} onOpenFiles={vi.fn()} onOpenSample={vi.fn()} />);
    expect([...container.querySelectorAll('.card .fine')].map((p) => p.textContent)).toEqual([LANDING_TEXT.shows, LANDING_TEXT.notProof]);
  });
});
