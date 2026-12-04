// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkbookModel } from '../../model/workbook';
import type { RuleEntry } from '../../rules/state/rulesState';
import type { RuleSpec } from '../../rules/types';
import { TEMPLATES } from '../guided/templates';
import { SayScreen } from './SayScreen';
import type { SayScreenProps } from './SayScreen';

// Task 9.4 (Requirement 6, criteria 1 to 3, 9 to 11 and 13; Requirement 16, criterion 3; Requirement 15,
// criteria 9 and 10). Limit: jsdom, literal props. jsdom applies no media query, so these tests
// check attributes and the picker, not what is visible. App-level cases (a sample from the list,
// Check rules starting a Check) are in App.say.test.tsx.
// Old cases re-covered here: RuleEditor "fields by kind", "change and remove"; RulesPanel "no Check
// button without rules", "rule order", "one Check per press" (the button leaves while a Check runs).

afterEach(cleanup);

const MODEL: WorkbookModel = {
  fileName: 'm.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [
        { address: 'B2', kind: 'constant', value: { type: 'number', value: 3 } },
        { address: 'E12', kind: 'formula', formula: 'B2*2' },
      ],
    },
  ],
  names: [],
  externalLinks: [],
};

const GOOD: RuleSpec = {
  kind: 'direction',
  input: { cell: { sheet: 'Sheet1', address: 'B2' }, probe: { min: 0, max: 5, resolution: 1 } },
  watched: { sheet: 'Sheet1', address: 'E12' },
};
const BAD: RuleSpec = { ...GOOD, watched: { sheet: 'Nope', address: 'E12' } };

const entry = (id: number, spec: RuleSpec): RuleEntry => ({ rule: { id, revision: 1, spec }, result: null });

function props(extra: Partial<SayScreenProps> = {}): SayScreenProps {
  return {
    model: MODEL,
    entries: [],
    findings: [],
    checking: false,
    macros: null,
    draft: null,
    onAdd: vi.fn(),
    onChange: vi.fn(),
    onRemove: vi.fn(),
    onCheck: vi.fn(),
    onFix: vi.fn(),
    ...extra,
  };
}

const card = (label: string): HTMLElement => screen.getByRole('group', { name: label });
const DIRECTION = 'Never goes down';

function fillDirection(good: boolean): void {
  const c = within(card(DIRECTION));
  fireEvent.change(c.getByRole('textbox', { name: 'Watched cell' }), { target: { value: 'E12' } });
  fireEvent.change(c.getByRole('textbox', { name: 'Input cell' }), { target: { value: good ? 'B2' : 'not a cell' } });
  const [a, b, s] = c.getAllByRole('spinbutton');
  fireEvent.change(a as HTMLElement, { target: { value: '0' } });
  fireEvent.change(b as HTMLElement, { target: { value: '5' } });
  fireEvent.change(s as HTMLElement, { target: { value: '1' } });
}

describe('SayScreen parts and order (6.1)', () => {
  it('shows the heading, the macros warning, the rules, the cards and the button, in that order', () => {
    const { container } = render(
      <SayScreen {...props({ entries: [entry(1, GOOD)], macros: 'This file has macros.' })} />,
    );
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Say what should hold');
    const text = container.textContent ?? '';
    const marks = ['Say what should hold', 'This file has macros.', 'Sheet1!E12 should never go down', 'Never goes down', 'More kinds of rule', 'Check rules'];
    const at = marks.map((m) => text.indexOf(m));
    expect(at.every((n) => n >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('shows no macros warning when there is none', () => {
    const { container } = render(<SayScreen {...props()} />);
    expect(container.querySelector('.macros-warning')).toBeNull();
  });

  it('shows "Check rules" only with a Rule and no Check running, and presses it once per click', () => {
    const none = render(<SayScreen {...props()} />);
    expect(screen.queryByRole('button', { name: 'Check rules' })).toBeNull();
    none.unmount();
    const running = render(<SayScreen {...props({ entries: [entry(1, GOOD)], checking: true })} />);
    expect(screen.queryByRole('button', { name: 'Check rules' })).toBeNull();
    running.unmount();
    const onCheck = vi.fn();
    render(<SayScreen {...props({ entries: [entry(1, GOOD)], onCheck })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Check rules' }));
    expect(onCheck).toHaveBeenCalledTimes(1);
  });

  it('has at most one data-heat button', () => {
    const { container } = render(<SayScreen {...props({ entries: [entry(1, GOOD)] })} />);
    expect(container.querySelectorAll('[data-heat]').length).toBeLessThanOrEqual(1);
  });

  it('26.3: "Check rules" is disabled while the sample run holds Step 2, and a press calls nothing', () => {
    const onCheck = vi.fn();
    render(<SayScreen {...props({ entries: [entry(1, GOOD)], filledNote: true, onCheck })} />);
    const button = screen.getByRole('button', { name: 'Check rules' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onCheck).not.toHaveBeenCalled();
  });

  it('26.4: collapsing "More kinds of rule" with Totals shown keeps one visible "Check rules"', () => {
    render(<SayScreen {...props({ entries: [entry(1, GOOD)] })} />);
    fireEvent.click(screen.getByRole('button', { name: 'More kinds of rule' }));
    fireEvent.click(screen.getByRole('button', { name: /^Equals the sum of rows/ }));
    expect(screen.getAllByRole('button', { name: 'Check rules' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'More kinds of rule' }));
    const check = screen.getAllByRole('button', { name: 'Check rules' });
    expect(check).toHaveLength(1);
    expect(check[0]?.closest('[hidden]')).toBeNull();
  });
});

describe('the Rule list (6.11)', () => {
  it('lists each Rule in order with its sentence, "Not checked yet", Change and Remove', () => {
    render(<SayScreen {...props({ entries: [entry(1, GOOD), entry(2, BAD)] })} />);
    const items = screen.getAllByRole('listitem').filter((li) => li.classList.contains('say-rule'));
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toContain('Sheet1!E12 should never go down when Sheet1!B2 goes up.');
    expect(items[0]?.textContent).toContain('Not checked yet');
    expect(items[1]?.textContent).toContain('Rule 2');
    for (const li of items) {
      expect(within(li).getByRole('button', { name: /^Change/ })).toBeTruthy();
      expect(within(li).getByRole('button', { name: /^Remove/ })).toBeTruthy();
    }
  });

  it('Remove calls onRemove with the id', () => {
    const onRemove = vi.fn();
    render(<SayScreen {...props({ entries: [entry(7, GOOD)], onRemove })} />);
    fireEvent.click(screen.getByRole('button', { name: /^Remove/ }));
    expect(onRemove).toHaveBeenCalledWith(7);
  });

  it('Change fills the Rule into its card, shows that card, and Add rule calls onChange not onAdd', () => {
    const onAdd = vi.fn();
    const onChange = vi.fn();
    render(<SayScreen {...props({ entries: [entry(7, GOOD)], onAdd, onChange })} />);
    fireEvent.click(screen.getByRole('button', { name: /^Change/ }));
    const c = within(card(DIRECTION));
    expect((c.getByRole('textbox', { name: 'Watched cell' }) as HTMLInputElement).value).toBe('E12');
    expect(card(DIRECTION).getAttribute('data-shown')).toBe('true');
    fireEvent.click(c.getByRole('button', { name: 'Add another rule' }));
    expect(onAdd).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toBe(7);
  });

  it('Change on a Totals rule opens "More kinds of rule" and shows that card', () => {
    const totals: RuleSpec = {
      kind: 'totals',
      total: { sheet: 'Sheet1', address: 'E12' },
      rows: [{ sheet: 'Sheet1', range: 'B2:B2' }],
      inputs: [{ target: { sheet: 'Sheet1', range: 'B2' }, probe: { min: 0, max: 1, resolution: 1 } }],
    };
    render(<SayScreen {...props({ entries: [entry(3, totals)] })} />);
    fireEvent.click(screen.getByRole('button', { name: /^Change/ }));
    expect(card('Equals the sum of rows').getAttribute('data-shown')).toBe('true');
    expect(screen.getByRole('button', { name: 'More kinds of rule' }).getAttribute('aria-expanded')).toBe('true');
  });
});

describe('Add rule (6.9, 6.10)', () => {
  it('a passing add calls onAdd, shows the Toast "Rule added" and clears the template', () => {
    const onAdd = vi.fn();
    const onFix = vi.fn();
    render(<SayScreen {...props({ onAdd, onFix })} />);
    fillDirection(true);
    fireEvent.click(within(card(DIRECTION)).getByRole('button', { name: 'Add rule' }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onFix).not.toHaveBeenCalled();
    expect(screen.getByText('Rule added')).toBeTruthy();
    const c = within(card(DIRECTION));
    expect((c.getByRole('textbox', { name: 'Watched cell' }) as HTMLInputElement).value).toBe('');
    expect((c.getAllByRole('spinbutton') as HTMLInputElement[]).every((f) => f.value === '')).toBe(true);
  });

  it('a failing add adds nothing, keeps the text and sends the draft and the issues to onFix', () => {
    const onAdd = vi.fn();
    const onFix = vi.fn();
    render(<SayScreen {...props({ onAdd, onFix })} />);
    fillDirection(false);
    fireEvent.click(within(card(DIRECTION)).getByRole('button', { name: 'Add rule' }));
    expect(onAdd).not.toHaveBeenCalled();
    expect(onFix).toHaveBeenCalledTimes(1);
    const [draft, issues] = onFix.mock.calls[0] as [{ templateId: string; slots: Record<string, string>; editing: number | null }, unknown[]];
    expect(draft.templateId).toBe('direction');
    expect(draft.slots.input).toBe('not a cell');
    expect(draft.slots.watched).toBe('E12');
    expect(draft.editing).toBeNull();
    expect(issues.length).toBeGreaterThan(0);
    expect(screen.queryByText('Rule added')).toBeNull();
    expect((within(card(DIRECTION)).getByRole('textbox', { name: 'Input cell' }) as HTMLInputElement).value).toBe('not a cell');
  });

  // Changed in task 10.3 (Requirement 6, criterion 10; rule of task 6.4). It asserted the interim
  // path of group 9: `onFix` answering true meant the caller kept the failing rule, so the card
  // cleared. Now a failing add always goes to the Fix_Screen and `onFix` has no answer that clears
  // the card. What the case protects is unchanged: no Toast, and no second press adds the rule
  // twice. The card keeps its text, as the Fix_Screen draft is the typed text.
  it('keeps the card and shows no Toast whatever onFix returns (task 10.3)', () => {
    const onAdd = vi.fn();
    // An old caller's `true` answer must not clear the card any more.
    const onFix = vi.fn(() => true);
    render(<SayScreen {...props({ onAdd, onFix })} />);
    fillDirection(false);
    fireEvent.click(within(card(DIRECTION)).getByRole('button', { name: 'Add rule' }));
    expect(onFix).toHaveBeenCalledTimes(1);
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.queryByText('Rule added')).toBeNull();
    expect((within(card(DIRECTION)).getByRole('textbox', { name: 'Input cell' }) as HTMLInputElement).value).toBe('not a cell');
  });

  it('the Toast goes after 6 seconds', () => {
    vi.useFakeTimers();
    try {
      render(<SayScreen {...props()} />);
      fillDirection(true);
      fireEvent.click(within(card(DIRECTION)).getByRole('button', { name: 'Add rule' }));
      expect(screen.getByText('Rule added')).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(6000);
      });
      expect(screen.queryByText('Rule added')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the templates and the picker (6.2, 6.3, 15.9, 15.10)', () => {
  const shownCards = (): string[] =>
    Array.from(document.querySelectorAll('.template-card'))
      .filter((c) => c.getAttribute('data-shown') === 'true')
      .map((c) => c.getAttribute('aria-label') ?? '');

  it('has all five cards in the DOM in order, exactly one shown, the first kind by default', () => {
    render(<SayScreen {...props()} />);
    const labels = Array.from(document.querySelectorAll('.template-card')).map((c) => c.getAttribute('aria-label'));
    expect(labels).toEqual(TEMPLATES.map((t) => t.label));
    expect(shownCards()).toEqual([TEMPLATES[0]?.label]);
  });

  it('puts the last two cards inside the "More kinds of rule" panel', () => {
    render(<SayScreen {...props()} />);
    const button = screen.getByRole('button', { name: 'More kinds of rule' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    const panel = document.getElementById(button.getAttribute('aria-controls') ?? '') as HTMLElement;
    expect(Array.from(panel.querySelectorAll('.template-card')).map((c) => c.getAttribute('aria-label'))).toEqual([
      TEMPLATES[3]?.label,
      TEMPLATES[4]?.label,
    ]);
  });

  // Edited for D1 and J6 (spec cold-read-design, Requirement 33): the native radios of the picker
  // became the Mock's `.tpl` tiles, buttons with aria-pressed, at every width. The four cases below
  // press a tile where they chose a radio; what each one checks is unchanged.
  const kinds = (): HTMLElement[] =>
    within(screen.getByRole('group', { name: 'Kind of rule' }))
      .getAllByRole('button')
      .filter((b) => !b.classList.contains('morebtn'));
  const tile = (label: string): HTMLElement => {
    const found = kinds().find((b) => b.querySelector('b')?.textContent === label);
    if (found === undefined) throw new Error(`no tile ${label}`);
    return found;
  };

  it('lists three kind tiles, and five while "More kinds of rule" is open', () => {
    render(<SayScreen {...props()} />);
    expect(within(screen.getByRole('group', { name: 'Kind of rule' })).queryAllByRole('radio')).toHaveLength(0);
    expect(kinds()).toHaveLength(3);
    expect(kinds().map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
    fireEvent.click(screen.getByRole('button', { name: 'More kinds of rule' }));
    expect(kinds()).toHaveLength(5);
  });

  it('choosing a tile changes data-shown and aria-pressed only: no Rule, no slot text, no other call', () => {
    const p = props();
    render(<SayScreen {...p} />);
    fireEvent.change(within(card(DIRECTION)).getByRole('textbox', { name: 'Watched cell' }), { target: { value: 'E12' } });
    fireEvent.click(tile(DIRECTION));
    fireEvent.click(tile(TEMPLATES[2]?.label ?? ''));
    expect(shownCards()).toEqual([TEMPLATES[2]?.label]);
    expect(tile(TEMPLATES[2]?.label ?? '').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(tile(DIRECTION));
    expect((within(card(DIRECTION)).getByRole('textbox', { name: 'Watched cell' }) as HTMLInputElement).value).toBe('E12');
    for (const fn of [p.onAdd, p.onChange, p.onRemove, p.onCheck, p.onFix]) expect(fn).not.toHaveBeenCalled();
  });

  it('closing the panel while an extra kind is shown returns to the first kind', () => {
    render(<SayScreen {...props()} />);
    const more = screen.getByRole('button', { name: 'More kinds of rule' });
    fireEvent.click(more);
    fireEvent.click(tile(TEMPLATES[4]?.label ?? ''));
    expect(shownCards()).toEqual([TEMPLATES[4]?.label]);
    fireEvent.click(more);
    expect(shownCards()).toEqual([TEMPLATES[0]?.label]);
  });

  it('closing the panel while a first-three kind is shown keeps it', () => {
    render(<SayScreen {...props()} />);
    const more = screen.getByRole('button', { name: 'More kinds of rule' });
    fireEvent.click(more);
    fireEvent.click(tile(DIRECTION));
    fireEvent.click(more);
    expect(shownCards()).toEqual([DIRECTION]);
  });

  it('on a return from the Fix_Screen shows the draft template with its text', () => {
    const draft = { templateId: 'totals', slots: { total: 'E12', 'total.sheet': 'Sheet1' }, editing: null };
    render(<SayScreen {...props({ draft })} />);
    expect(shownCards()).toEqual(['Equals the sum of rows']);
    expect(screen.getByRole('button', { name: 'More kinds of rule' }).getAttribute('aria-expanded')).toBe('true');
    expect((within(card('Equals the sum of rows')).getByRole('textbox', { name: 'Total cell' }) as HTMLInputElement).value).toBe('E12');
  });
});
