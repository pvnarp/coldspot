// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Verdict } from '../guided/screenTypes';
import { Disclosure } from './Disclosure';
import { GhostMarker } from './GhostMarker';
import { HeatButton } from './HeatButton';
import { TintedCard } from './TintedCard';
import { VerdictChip } from './VerdictChip';

// Task 5.1. Limit: jsdom component tests of the shared parts from literal props.

afterEach(cleanup);

function noStyleAttribute(container: HTMLElement): void {
  expect(container.querySelectorAll('[style]')).toHaveLength(0);
}

describe('HeatButton', () => {
  it('renders a button marked data-heat that calls onClick', () => {
    const onClick = vi.fn();
    const { container } = render(<HeatButton label="Check rules" onClick={onClick} />);
    const button = screen.getByRole('button', { name: 'Check rules' });
    expect(button.hasAttribute('data-heat')).toBe(true);
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    noStyleAttribute(container);
  });

  it('can be disabled', () => {
    const onClick = vi.fn();
    render(<HeatButton label="Go" onClick={onClick} disabled />);
    const button = screen.getByRole('button', { name: 'Go' });
    expect(button).toHaveProperty('disabled', true);
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('TintedCard', () => {
  it.each([
    ['neutral', 'tint-neutral'],
    ['broken', 'tint-broken'],
    ['holds', 'tint-holds'],
    ['cant_test', 'tint-cant_test'],
    ['needs_fix', 'tint-needs_fix'],
  ] as const)('tint %s uses class %s on a section', (tint, cls) => {
    const { container } = render(
      <TintedCard tint={tint} heading="Card heading">
        <p>Body</p>
      </TintedCard>,
    );
    const section = container.querySelector('section');
    expect(section).not.toBeNull();
    expect(section?.classList.contains(cls)).toBe(true);
    expect(screen.getByText('Card heading')).toBeTruthy();
    expect(screen.getByText('Body')).toBeTruthy();
    noStyleAttribute(container);
  });

  // R 16.2. Limit: a text check that the emitted class has a selector in screens.css, not a painted-colour check.
  it('emits a class that screens.css styles, for each Tint', () => {
    const css = readFileSync('src/app/styles/screens.css', 'utf8');
    for (const tint of ['neutral', 'broken', 'holds', 'cant_test', 'needs_fix'] as const) {
      const { container, unmount } = render(<TintedCard tint={tint} />);
      const tintClass = [...(container.querySelector('section')?.classList ?? [])].find((c) => c.startsWith('tint-'));
      expect(tintClass).toBe(`tint-${tint}`);
      expect(css).toContain(`.${tintClass} {`);
      unmount();
    }
  });

  it('renders without a heading', () => {
    const { container } = render(
      <TintedCard tint="neutral">
        <p>Only body</p>
      </TintedCard>,
    );
    expect(container.querySelector('h2')).toBeNull();
  });
});

describe('Disclosure', () => {
  it('starts collapsed with aria-expanded false and aria-controls naming the panel', () => {
    const { container } = render(
      <Disclosure label="Other sample sheets">
        <p>Inside</p>
      </Disclosure>,
    );
    const button = screen.getByRole('button', { name: 'Other sample sheets' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    const panelId = button.getAttribute('aria-controls');
    expect(panelId).toBeTruthy();
    const panel = container.querySelector(`[id="${panelId}"]`);
    expect(panel).not.toBeNull();
    expect(panel?.hasAttribute('hidden')).toBe(true);
    noStyleAttribute(container);
  });

  it('toggles by click', () => {
    render(
      <Disclosure label="More">
        <p>Inside</p>
      </Disclosure>,
    );
    const button = screen.getByRole('button', { name: 'More' });
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  // Limit: jsdom does not turn Enter or Space on a button into a click, and user-event is not a
  // dependency. So this checks the cause: a native button element that is reachable by the
  // keyboard, whose browser-made click toggles it. The key presses themselves are not simulated.
  it('is a native button, so Enter and Space reach it as a click', () => {
    render(
      <Disclosure label="More">
        <p>Inside</p>
      </Disclosure>,
    );
    const button = screen.getByRole('button', { name: 'More' });
    expect(button.tagName.toLowerCase()).toBe('button');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.tabIndex).toBe(0);
    expect(button.hasAttribute('onkeydown')).toBe(false);
  });
  // Enter and Space: `@testing-library/user-event` is not in package.json and no dependency is added
  // here, and jsdom does not turn a key press on a button into a click. The first task that mounts
  // a Disclosure on a Screen is task 6.3 (the Landing's "Other sample sheets"). The Playwright test
  // that presses Enter and Space on it is written in task 24.5 (`e2e-guided/motion-keyboard.spec.ts`,
  // the keyboard path from the Landing). Until that has run, the key presses are not tested.
  it.todo('Enter and Space expand the Disclosure and show its panel (task 6.3 mounts it on the Landing; the Playwright test is in task 24.5)');
});

describe('VerdictChip', () => {
  const verdicts: Verdict[] = ['broken', 'holds', 'cant_test', 'needs_fix', 'not_checked'];

  it('shows its text and one svg for each verdict', () => {
    for (const verdict of verdicts) {
      const { container, unmount } = render(<VerdictChip verdict={verdict} text={`Text for ${verdict}`} />);
      expect(screen.getByText(`Text for ${verdict}`)).toBeTruthy();
      expect(container.querySelectorAll('svg')).toHaveLength(1);
      noStyleAttribute(container);
      unmount();
    }
  });

  it('draws a different shape for each verdict', () => {
    const shapes = verdicts.map((verdict) => {
      const { container, unmount } = render(<VerdictChip verdict={verdict} text="x" />);
      const svg = container.querySelector('svg');
      const markup = svg === null ? '' : svg.innerHTML;
      unmount();
      return markup;
    });
    expect(new Set(shapes).size).toBe(5);
    for (const markup of shapes) expect(markup.length).toBeGreaterThan(0);
  });

  it('uses no xmlns attribute and no external reference in the svg', () => {
    for (const verdict of verdicts) {
      const { container, unmount } = render(<VerdictChip verdict={verdict} text="x" />);
      const svg = container.querySelector('svg');
      expect(svg?.hasAttribute('xmlns')).toBe(false);
      expect(container.innerHTML).not.toMatch(/https?:/);
      expect(container.innerHTML).not.toMatch(/data:/);
      unmount();
    }
  });

  it('hides the shape from assistive tech so the text is the one name', () => {
    const { container } = render(<VerdictChip verdict="broken" text="Broken" />);
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('GhostMarker', () => {
  it('has role img and its name', () => {
    const { container } = render(<GhostMarker name="Broken cell" />);
    const img = screen.getByRole('img', { name: 'Broken cell' });
    expect(img.tagName.toLowerCase()).toBe('svg');
    expect(img.hasAttribute('xmlns')).toBe(false);
    noStyleAttribute(container);
  });

  it('takes a tile or an inline size as a class', () => {
    const { container, rerender } = render(<GhostMarker name="Broken cell" size="tile" />);
    expect(container.querySelector('svg')?.getAttribute('class')).toContain('ghost-tile');
    rerender(<GhostMarker name="Broken cell" size="inline" />);
    expect(container.querySelector('svg')?.getAttribute('class')).toContain('ghost-inline');
  });

  it('the tile form is the marker box holding one ghost icon, so `.ghost-tile .ghost-icon` matches (task 13.11)', () => {
    const { container } = render(<GhostMarker name="Broken cell" size="tile" />);
    const box = screen.getByRole('img', { name: 'Broken cell' });
    expect(box.getAttribute('class')).toContain('ghost-tile');
    expect(box.getAttribute('focusable')).toBe('false');
    expect(box.hasAttribute('xmlns')).toBe(false);
    expect(box.querySelectorAll('.ghost-tile .ghost-icon, .ghost-icon')).toHaveLength(1);
    expect(container.querySelectorAll('.ghost-tile .ghost-icon')).toHaveLength(1);
    expect(container.querySelectorAll('[style], [href], [xlink\\:href]')).toHaveLength(0);
  });

  it('the inline form is one ghost drawing with no ghost-icon box (design.md: the icon itself)', () => {
    const { container } = render(<GhostMarker name="Broken cell" size="inline" />);
    expect(container.querySelectorAll('.ghost-icon')).toHaveLength(0);
    expect(container.querySelectorAll('svg')).toHaveLength(1);
  });
});
