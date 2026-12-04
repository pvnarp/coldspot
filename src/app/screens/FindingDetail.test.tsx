// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { noNumberFormats } from '../../rules/number/source';
import type { ResolvedBinding, Rule, RuleResult } from '../../rules/types';
import { detailView } from '../../rules/view/detailView';
import type { DetailView } from '../../rules/view/detailView';
import { NOT_PROOF_SENTENCE } from '../../rules/view/ruleView';
import { FindingDetail } from './FindingDetail';

// Task 16.7 (Requirement 13, criteria 1, 9, 10, 13, 14 and 15; Requirement 16, criterion 3). The
// old `RuleResultView.test.tsx` cases for the Breaking_Input and the notes beside it are re-covered
// here (the lines, the Not_Narrowed_Note beside them). Limit: jsdom, a fake `writeText`; no layout.

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const cell = (sheet: string, address: string): { sheet: string; address: string } => ({ sheet, address });
const probe = { min: 10_000_000, max: 20_000_000, resolution: 1_000_000 };
const RULE: Rule = {
  id: 1,
  revision: 0,
  spec: {
    kind: 'unchanged',
    pattern: 'offsettingPair',
    watched: cell('Tracker', 'M21'),
    base: { cell: cell('Tracker', 'B19'), probe },
    refund: cell('Tracker', 'B20'),
    rebooking: cell('Tracker', 'B21'),
    refundAmount: { min: 5_000_000, max: 10_000_000, resolution: 1_000_000 },
    money: true,
  },
};
const BINDING: ResolvedBinding = {
  kind: 'offsetting',
  watched: cell('Tracker', 'M21'),
  base: { cell: cell('Tracker', 'B19'), load: 12_000_000, probe },
  refund: cell('Tracker', 'B20'),
  rebooking: cell('Tracker', 'B21'),
  refundLoad: 0,
  rebookingLoad: 0,
  refundAmount: { min: 5_000_000, max: 10_000_000, resolution: 1_000_000 },
};
const RESULT: RuleResult = {
  ruleId: 1,
  revision: 0,
  status: 'broken',
  scenariosTried: 1,
  broken: {
    cell: cell('Tracker', 'M21'),
    inputs: [
      { cell: cell('Tracker', 'B19'), value: 10_000_000 },
      { cell: cell('Tracker', 'B20'), value: -5_000_000 },
      { cell: cell('Tracker', 'B21'), value: 5_000_000 },
    ],
    expected: { kind: 'observed', value: { kind: 'number', value: 6701.925706 } },
    actual: { kind: 'number', value: 10052.888559 },
    note: 'noNarrowing',
  },
};

function detail(): DetailView {
  const v = detailView(RULE, RESULT, BINDING, noNumberFormats);
  if (v === null) throw new Error('no detail view');
  return v;
}

function mount(writeText: (text: string) => Promise<boolean>, onBack = vi.fn()): { onBack: () => void } {
  render(<FindingDetail detail={detail()} onBack={onBack} writeText={writeText} />);
  return { onBack };
}

describe('FindingDetail', () => {
  it('prints the parts in the order of Requirement 13, criterion 1', () => {
    mount(() => Promise.resolve(true));
    const d = detail();
    const text = document.body.textContent ?? '';
    const order = [
      'Back to findings', // H1: the text button is first
      d.brokenAt,
      d.why ?? '',
      d.heading, // H1: the rule sentence follows the lead
      d.expectedLabel,
      d.compare.before.title,
      'Breaking input',
      'Copy the breaking input', // H4: the foot comes before the caveat
      NOT_PROOF_SENTENCE,
      'What was tried',
    ];
    let at = -1;
    for (const part of order) {
      const found = text.indexOf(part, at + 1);
      expect(found, part).toBeGreaterThan(at);
      at = found;
    }
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(d.heading);
  });

  it('writes the hero figures and the Breaking_Input lines', () => {
    mount(() => Promise.resolve(true));
    const body = document.body.textContent ?? '';
    for (const part of ['pay before the refund', '$6,701.93', 'pay after the refund and rebooking', '$10,052.89', 'Off by', '$3,350.96']) {
      expect(body).toContain(part);
    }
    // H3: each row is a ref chip, a role label where the rule names one, and the value.
    const rows = Array.from(document.querySelectorAll('.breaking-input-line')).map((li) => ({
      cell: li.querySelector('.ref')?.textContent,
      role: li.querySelector('.role')?.textContent ?? null,
      value: li.querySelector('.bi-value')?.textContent,
    }));
    expect(rows).toEqual(detail().inputRows);
    expect(rows.map((r) => r.role)).toEqual(['Base', 'Refund', 'Rebooking']);
    expect(detail().inputs).toHaveLength(3);
    expect(document.querySelector('.detail-narrowing-note')?.textContent).toBe('No narrowing was performed.');
  });

  it('keeps the not-a-proof sentence visible while the Tried_Strip is collapsed, and "scenario" is singular for 1', () => {
    mount(() => Promise.resolve(true));
    const proof = screen.getByText(NOT_PROOF_SENTENCE);
    expect(proof.closest('[hidden]')).toBeNull();
    const strip = screen.getByRole('button', { name: 'What was tried' });
    expect(strip.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('.disclosure-panel')?.hasAttribute('hidden')).toBe(true);
    fireEvent.click(strip);
    expect(strip.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Coldspot tried 1 scenario.')).toBeTruthy();
    expect(screen.getByText('Other inputs were not tried.')).toBeTruthy();
  });

  it('moves focus to its heading on mount, and "Back to findings" calls onBack', () => {
    const { onBack } = mount(() => Promise.resolve(true));
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to findings' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('has one Heat_Button, no style attribute, and the Breaking_Input class that keeps spaces', () => {
    mount(() => Promise.resolve(true));
    expect(document.querySelectorAll('[data-heat]')).toHaveLength(1);
    expect(document.querySelectorAll('[style]')).toHaveLength(0);
    expect(document.querySelector('.breaking-input-line')).not.toBeNull();
  });

  it('writes the Copy_Text only on the press, and shows the copied Toast on success with no CopyBlock', async () => {
    const write = vi.fn<(text: string) => Promise<boolean>>(() => Promise.resolve(true));
    mount(write);
    expect(write).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy the breaking input' }));
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]?.[0]).toBe('Tracker!B19 = 10000000\nTracker!B20 = -5000000\nTracker!B21 = 5000000');
    expect(screen.getByRole('status').textContent).toBe('Copied the breaking input');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('shows the failure Toast and the CopyBlock with its text selected when the write fails', async () => {
    mount(() => Promise.resolve(false));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy the breaking input' }));
    });
    expect(screen.getByRole('status').textContent).toBe('Could not copy. Select the text below and copy it yourself.');
    const block = screen.getByRole('textbox', { name: 'Breaking input to copy' }) as HTMLTextAreaElement;
    expect(block.readOnly).toBe(true);
    expect(block.value).toBe(detail().copyText);
    expect(block.selectionStart).toBe(0);
    expect(block.selectionEnd).toBe(block.value.length);
  });

  it('clears the Toast after 6 seconds', async () => {
    vi.useFakeTimers();
    mount(() => Promise.resolve(true));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy the breaking input' }));
    });
    expect(screen.getByRole('status').textContent).toBe('Copied the breaking input');
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.queryByRole('status')).toBeNull();
  });
});
