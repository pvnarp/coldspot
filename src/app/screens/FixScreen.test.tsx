// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as validate from '../../rules/binding/validate';
import type { FixHint } from '../../rules/view/fixHints';
import type { FixDraft } from '../guided/navState';
import { FixScreen } from './FixScreen';
import type { FixScreenProps } from './FixScreen';

// Task 10.3 (Requirement 7, criteria 1, 9, 10 and 12; Requirement 16, criterion 3; design "Rule
// edit"). Limit: jsdom, literal props. The App level cases (a failing add, the fix, the return) are
// in App.fix.test.tsx. jsdom checks focus by `document.activeElement` and applies no media query.

vi.mock('../../rules/binding/validate', async (original) => {
  const actual = await original<typeof import('../../rules/binding/validate')>();
  return { ...actual, validateBinding: vi.fn(actual.validateBinding) };
});

afterEach(() => {
  cleanup();
  vi.mocked(validate.validateBinding).mockClear();
});

const DRAFT: FixDraft = {
  templateId: 'direction',
  slots: {
    watched: 'Q99',
    'watched.sheet': 'Sheet1',
    input: 'A1',
    'input.sheet': 'Sheet1',
    'input.min': '0',
    'input.max': '3',
    'input.step': '1',
  },
  editing: null,
};

const H_WATCHED: FixHint = { slotId: 'watched', hint: 'Sheet1!Q99 is empty.', fix: 'Pick a cell that holds a number.' };
const H_RANGE: FixHint = { slotId: 'input.range', hint: 'The step for Sheet1!A1 is not above zero.', fix: 'Use a step that is bigger than zero.' };

function props(extra: Partial<FixScreenProps> = {}): FixScreenProps {
  return {
    draft: DRAFT,
    sheets: ['Sheet1'],
    hints: [H_WATCHED, H_RANGE],
    onEdit: vi.fn(),
    onAdd: vi.fn(),
    onBack: vi.fn(),
    ...extra,
  };
}

const watched = (): HTMLElement => screen.getByRole('textbox', { name: 'Watched cell' });
const input = (): HTMLElement => screen.getByRole('textbox', { name: 'Input cell' });

describe('FixScreen content (7.1)', () => {
  it('shows the heading, then each hint with its fix, in the order given', () => {
    render(<FixScreen {...props()} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('This rule needs a fix');
    const items = Array.from(document.querySelectorAll('.fix-hint'));
    expect(items.map((n) => n.textContent)).toEqual([
      `${H_WATCHED.hint} ${H_WATCHED.fix}`,
      `${H_RANGE.hint} ${H_RANGE.fix}`,
    ]);
  });

  it('keeps the form as the user filled it', () => {
    render(<FixScreen {...props()} />);
    expect((watched() as HTMLInputElement).value).toBe('Q99');
    expect((input() as HTMLInputElement).value).toBe('A1');
    expect(screen.getAllByRole('spinbutton').map((n) => (n as HTMLInputElement).value)).toEqual(['0', '3', '1']);
  });

  it('shows no sentence, and one Add rule button that is the one Heat_Button (16.3)', () => {
    render(<FixScreen {...props()} />);
    expect(document.querySelector('.template-sentence')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Add rule' })).toHaveLength(1);
    expect(document.querySelectorAll('[data-heat]')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Add rule' }).getAttribute('data-heat')).toBe('true');
  });
});

describe('focus, aria-invalid and aria-describedby (7.9)', () => {
  it('moves the focus to the first slot at fault on mount', () => {
    render(<FixScreen {...props()} />);
    expect(document.activeElement).toBe(watched());
  });

  it('moves the focus to the first of the range fields when only they are at fault', () => {
    render(<FixScreen {...props({ hints: [H_RANGE] })} />);
    expect(document.activeElement).toBe(screen.getAllByRole('spinbutton')[0]);
  });

  it('moves the focus to the heading when nothing is at fault', () => {
    render(<FixScreen {...props({ hints: [] })} />);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  // Corrected in PR #92 round 1: the old test expected all three fields of the range line to be marked
  // whenever the line was at fault. Requirement 7, criterion 9 says "each slot or field at fault", and
  // H_RANGE is a step problem, so only the step is marked and gets the focus.
  it('sets aria-invalid on each slot at fault and on no other, and on only the range field named', () => {
    render(<FixScreen {...props({ fields: { 'input.range': ['step'] } })} />);
    expect(watched().getAttribute('aria-invalid')).toBe('true');
    expect(input().getAttribute('aria-invalid')).toBeNull();
    expect(screen.getAllByRole('spinbutton').map((n) => n.getAttribute('aria-invalid'))).toEqual([null, null, 'true']);
  });

  it('moves the focus to the faulty step, not the first range field', () => {
    render(<FixScreen {...props({ hints: [H_RANGE], fields: { 'input.range': ['step'] } })} />);
    expect(document.activeElement).toBe(screen.getAllByRole('spinbutton')[2]);
  });

  it('marks all three range fields when the caller gives no field information', () => {
    render(<FixScreen {...props()} />);
    for (const n of screen.getAllByRole('spinbutton')) expect(n.getAttribute('aria-invalid')).toBe('true');
  });

  it('links each hint to its slot with aria-describedby', () => {
    render(<FixScreen {...props()} />);
    const target = document.getElementById(watched().getAttribute('aria-describedby') ?? 'none');
    expect(target?.textContent).toContain(H_WATCHED.hint);
    const rangeTarget = document.getElementById(screen.getAllByRole('spinbutton')[2]?.getAttribute('aria-describedby') ?? 'none');
    expect(rangeTarget?.textContent).toContain(H_RANGE.hint);
    expect(input().getAttribute('aria-describedby')).toBeNull();
  });

  it('links two hints of one slot to it', () => {
    const second: FixHint = { slotId: 'watched', hint: 'Another problem.', fix: 'Another fix.' };
    render(<FixScreen {...props({ hints: [H_WATCHED, second] })} />);
    const ids = (watched().getAttribute('aria-describedby') ?? '').split(' ');
    expect(ids).toHaveLength(2);
    expect(ids.map((id) => document.getElementById(id)?.textContent)).toEqual([
      `${H_WATCHED.hint} ${H_WATCHED.fix}`,
      'Another problem. Another fix.',
    ]);
  });
});

describe('editing (7.10)', () => {
  it('sends the whole draft, as typed, to onEdit on each change', () => {
    const onEdit = vi.fn();
    render(<FixScreen {...props({ onEdit })} />);
    fireEvent.change(watched(), { target: { value: 'B1' } });
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledWith({ ...DRAFT, slots: { ...DRAFT.slots, watched: 'B1' } });
    fireEvent.change(screen.getAllByRole('spinbutton')[2] as HTMLElement, { target: { value: '2' } });
    expect(onEdit).toHaveBeenLastCalledWith({ ...DRAFT, slots: { ...DRAFT.slots, watched: 'B1', 'input.step': '2' } });
  });

  it('drops a hint and its aria attributes when the hints it is given no longer hold it', () => {
    const { rerender } = render(<FixScreen {...props()} />);
    rerender(<FixScreen {...props({ hints: [H_RANGE] })} />);
    expect(screen.queryByText(H_WATCHED.hint, { exact: false })).toBeNull();
    expect(watched().getAttribute('aria-invalid')).toBeNull();
    expect(watched().getAttribute('aria-describedby')).toBeNull();
    expect(screen.getAllByRole('spinbutton')[0]?.getAttribute('aria-invalid')).toBe('true');
  });

  it('keeps the text it was typing while the hints change', () => {
    const { rerender } = render(<FixScreen {...props()} />);
    fireEvent.change(watched(), { target: { value: 'B1' } });
    rerender(<FixScreen {...props({ hints: [] })} />);
    expect((watched() as HTMLInputElement).value).toBe('B1');
  });
});

describe('Add rule and Back (7.10, design "Rule edit")', () => {
  it('is disabled while a hint is left and enabled when none is', () => {
    const onAdd = vi.fn();
    const { rerender } = render(<FixScreen {...props({ onAdd })} />);
    const button = screen.getByRole('button', { name: 'Add rule' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onAdd).not.toHaveBeenCalled();
    rerender(<FixScreen {...props({ onAdd, hints: [] })} />);
    expect((screen.getByRole('button', { name: 'Add rule' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('calls onAdd once with the spec built from the draft', () => {
    const onAdd = vi.fn();
    render(<FixScreen {...props({ onAdd, hints: [] })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith({
      kind: 'direction',
      input: { cell: { sheet: 'Sheet1', address: 'A1' }, probe: { min: 0, max: 3, resolution: 1 } },
      watched: { sheet: 'Sheet1', address: 'Q99' },
    });
  });

  it('calls onBack from the Back button', () => {
    const onBack = vi.fn();
    render(<FixScreen {...props({ onBack })} />);
    fireEvent.click(within(document.body).getByRole('button', { name: 'Back to the rules' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('no validation of its own (7.12)', () => {
  it('does not call validateBinding when it renders, is edited or adds', () => {
    const { rerender } = render(<FixScreen {...props()} />);
    fireEvent.change(watched(), { target: { value: 'B1' } });
    rerender(<FixScreen {...props({ hints: [] })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    expect(validate.validateBinding).not.toHaveBeenCalled();
  });
});
