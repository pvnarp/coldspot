// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkbookModel } from '../../model/workbook';
import type { FixDraft } from '../guided/navState';
import { SayScreen } from './SayScreen';
import type { SayScreenProps } from './SayScreen';

// Task 10.3 (Requirement 6, criteria 9 and 10; design "Phone layouts", item 4). The return from the
// Fix_Screen: the Say_Screen shows the draft's template with its text, and after a pass the Toast
// "Rule added" shows at once. Limit: jsdom, literal props. jsdom applies no media query, so these
// tests check `data-shown`, not what is visible.

afterEach(cleanup);

const MODEL: WorkbookModel = {
  fileName: 'm.xlsx',
  date1904: false,
  sheets: [{ name: 'Sheet1', visibility: 'visible', cells: [{ address: 'B2', kind: 'constant', value: { type: 'number', value: 3 } }] }],
  names: [],
  externalLinks: [],
};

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

const TOTALS: FixDraft = {
  templateId: 'totals',
  slots: { total: 'Q1', 'total.sheet': 'Sheet1', rows: 'B2:B3', 'rows.sheet': 'Sheet1' },
  editing: null,
};

describe('return from the Fix_Screen (6.9, 6.10)', () => {
  it('shows the draft template with its text, opens the extra kinds when it is one of them', () => {
    render(<SayScreen {...props({ draft: TOTALS })} />);
    const card = screen.getByRole('group', { name: 'Equals the sum of rows' });
    expect(card.getAttribute('data-shown')).toBe('true');
    expect((within(card).getByRole('textbox', { name: 'Total cell' }) as HTMLInputElement).value).toBe('Q1');
    expect(screen.getByRole('button', { name: 'More kinds of rule' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('shows the Toast "Rule added" at once after a pass, and none otherwise', () => {
    const { unmount } = render(<SayScreen {...props({ justAdded: true })} />);
    expect(screen.getByText('Rule added')).toBeTruthy();
    unmount();
    render(<SayScreen {...props()} />);
    expect(screen.queryByText('Rule added')).toBeNull();
  });
});
