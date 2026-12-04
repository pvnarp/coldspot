// @vitest-environment jsdom
// Task 6.3, Requirement 2: the Landing.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HERO_SAMPLE_ID, SAMPLE_WORKBOOKS } from '../../samples/manifest';
import { SITE_CONFIG } from '../guided/siteConfig';
import type { SiteConfig } from '../guided/siteConfig';
import { Landing } from './Landing';
import type { LandingProps } from './Landing';

afterEach(cleanup);

function props(patch: Partial<LandingProps> = {}): LandingProps {
  return { problem: null, busy: null, config: SITE_CONFIG, onOpenFiles: vi.fn(), onOpenSample: vi.fn(), ...patch };
}

function show(patch: Partial<LandingProps> = {}): HTMLElement {
  const { container } = render(<Landing {...props(patch)} />);
  return container;
}

describe('Landing', () => {
  it('shows its parts in the order of Requirement 2, criterion 1', () => {
    const container = show();
    const text = container.textContent ?? '';
    const marks = [
      'Your spreadsheet can look right and still pay the wrong amount.',
      'For finance and operations teams',
      'What a check finds',
      'Drop an .xlsx or .xlsm file here, or choose one',
      'Other sample sheets',
      'Your file is read in this browser.',
    ];
    const at = marks.map((mark) => text.indexOf(mark));
    expect(at.every((index) => index >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
  });

  it('writes every fixed sentence exactly', () => {
    show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Your spreadsheet can look right and still pay the wrong amount.',
    );
    for (const sentence of [
      'For finance and operations teams who get spreadsheets from an AI assistant or a colleague and keep working in Excel.',
      'A refund and the same rebooking change what a sheet pays.',
      'More sales lead to less pay.',
      'A total is not the sum of its rows.',
      'A result leaves the range it should stay in.',
      'Coldspot shows the cell and the smallest breaking input it found.',
      'Coldspot tests the scenarios it tries. A rule that holds is not a proof.',
      'Your file is read in this browser. Its contents are not sent anywhere.',
    ]) {
      expect(screen.getByText(sentence)).toBeTruthy();
    }
  });

  it('lists the four finds, then the two closing lines, in the card', () => {
    show();
    const card = screen.getByRole('heading', { name: 'What a check finds' }).closest('section');
    if (card === null) throw new Error('no card');
    expect(within(card).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'A refund and the same rebooking change what a sheet pays.',
      'More sales lead to less pay.',
      'A total is not the sum of its rows.',
      'A result leaves the range it should stay in.',
    ]);
    expect(card.querySelectorAll(':scope > p')).toHaveLength(2);
  });

  it('starts the sample disclosure collapsed and lists every sample but the Hero_Sample', () => {
    show();
    const toggle = screen.getByRole('button', { name: 'Other sample sheets' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: SAMPLE_WORKBOOKS[0].label })).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const others = SAMPLE_WORKBOOKS.filter((sample) => sample.id !== HERO_SAMPLE_ID);
    for (const sample of others) {
      expect(screen.getByRole('button', { name: sample.label })).toBeTruthy();
      expect(screen.getAllByText(sample.description).length).toBeGreaterThan(0);
    }
    const hero = SAMPLE_WORKBOOKS.find((sample) => sample.id === HERO_SAMPLE_ID);
    expect(screen.queryByRole('button', { name: hero?.label ?? '' })).toBeNull();
  });

  it('opens a sample by its id', () => {
    const onOpenSample = vi.fn();
    show({ onOpenSample });
    fireEvent.click(screen.getByRole('button', { name: 'Other sample sheets' }));
    fireEvent.click(screen.getByRole('button', { name: 'Findings tour' }));
    expect(onOpenSample).toHaveBeenCalledWith('findings-tour');
  });

  it('opens a sample when the description inside its card is clicked (Requirement 39)', () => {
    const onOpenSample = vi.fn();
    show({ onOpenSample });
    fireEvent.click(screen.getByRole('button', { name: 'Other sample sheets' }));
    const card = screen.getByRole('button', { name: 'Findings tour' });
    expect(card.querySelectorAll('a, button, input, select, textarea')).toHaveLength(0);
    const description = SAMPLE_WORKBOOKS.find((s) => s.id === 'findings-tour')?.description ?? '';
    expect(card.getAttribute('aria-describedby')).not.toBeNull();
    fireEvent.click(within(card).getByText(description));
    expect(onOpenSample).toHaveBeenCalledWith('findings-tour');
  });

  it('shows no Judge_Link with the empty config', () => {
    const container = show();
    expect(container.querySelectorAll('a')).toHaveLength(0);
  });

  it('shows one or two Judge_Links, each with rel noopener noreferrer in a new context', () => {
    const one: SiteConfig = { videoUrl: 'https://example.com/v', writeupUrl: '' };
    const first = show({ config: one });
    expect(first.querySelectorAll('a')).toHaveLength(1);
    cleanup();
    const both: SiteConfig = { videoUrl: 'https://example.com/v', writeupUrl: 'https://example.com/w' };
    const second = show({ config: both });
    const links = Array.from(second.querySelectorAll('a'));
    expect(links.map((a) => a.textContent)).toEqual(['Watch the video', 'Read the writeup']);
    for (const a of links) {
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
      expect(a.getAttribute('target')).toBe('_blank');
    }
  });

  it('is disabled with the busy text while a file or sample opens', () => {
    show({ busy: 'file' });
    expect(screen.getByRole('status').textContent).toBe('Reading your sheet');
    cleanup();
    show({ busy: 'sample' });
    expect(screen.getByRole('status').textContent).toBe('Opening the sample');
  });

  it('says nothing that calls a sheet correct, safe or proven', () => {
    const container = show();
    fireEvent.click(screen.getByRole('button', { name: 'Other sample sheets' }));
    expect(container.textContent ?? '').not.toMatch(/\b(safe|proven|verified|guaranteed)\b/i);
    expect(screen.getByText('Coldspot tests the scenarios it tries. A rule that holds is not a proof.')).toBeTruthy();
  });
});
