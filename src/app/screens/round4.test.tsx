// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MACROS_MESSAGE } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import type { RuleSpec } from '../../rules/types';
import type { FixHint } from '../../rules/view/fixHints';
import { DropZone } from '../DropZone';
import { SITE_CONFIG } from '../guided/siteConfig';
import { MacrosWarning } from '../parts/MacrosWarning';
import { FileProblem, splitTitle } from './FileProblem';
import { FixScreen } from './FixScreen';
import { Landing } from './Landing';
import { FILLED_TEXT, SayScreen } from './SayScreen';
import type { SayScreenProps } from './SayScreen';

// Spec cold-read-design, Requirement 33 (task group 21): J1, D1 to D4, E1, E2, C1 to C3 and B1 in
// the markup. Limit: jsdom applies no CSS, so these tests check elements, classes and attributes,
// not what is drawn. The styles are scanned in styles/round4.test.ts.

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

function sayProps(extra: Partial<SayScreenProps> = {}): SayScreenProps {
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

describe('J1: the filled line of the sample run', () => {
  it('shows the Mock sentence only while the sample run fills Step 2', () => {
    const view = render(<SayScreen {...sayProps({ filledNote: true })} />);
    expect(document.querySelector('.filled')?.textContent).toBe(FILLED_TEXT);
    expect(FILLED_TEXT).toBe('Coldspot filled this rule for the sample. Checking it next.');
    view.unmount();
    render(<SayScreen {...sayProps()} />);
    expect(document.querySelector('.filled')).toBeNull();
  });
});

describe('D1: kind tiles and one sentence', () => {
  it('puts "1. Pick a kind of rule" before the tiles and "2. Point it at cells" in each card', () => {
    render(<SayScreen {...sayProps()} />);
    const caps = [...document.querySelectorAll('.screen-say .cap')].map((c) => c.textContent);
    expect(caps[0]).toBe('1. Pick a kind of rule');
    expect(caps.filter((c) => c === '2. Point it at cells')).toHaveLength(5);
    const tiles = document.querySelectorAll('.tpls .tpl:not(.morebtn)');
    expect(tiles).toHaveLength(3);
    for (const tile of tiles) {
      expect(tile.querySelector('.ti')?.getAttribute('aria-hidden')).toBe('true');
      expect(tile.querySelector('b')?.textContent).not.toBe('');
      expect(tile.querySelector('small')?.textContent).not.toBe('');
    }
  });

  it('keeps exactly one card shown, the chosen one, and no radio anywhere', () => {
    render(<SayScreen {...sayProps()} />);
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(document.querySelectorAll('.template-card[data-shown="true"]')).toHaveLength(1);
  });
});

describe('D2: slot chips', () => {
  it('draws each cell slot and number slot as a `.slotw` chip inside the sentence', () => {
    render(<SayScreen {...sayProps()} />);
    const sentence = card('Stays between two numbers').querySelector('.sentence');
    expect(sentence?.querySelectorAll('.slotw')).toHaveLength(4);
    expect(sentence?.querySelectorAll('.slotw.num')).toHaveLength(2);
  });
});

describe('D3: How far to test', () => {
  // Edited for 24.0d (Requirement 36, criterion 4): the disclosure starts closed, with a note beside it
  // while a range is empty. It opens when "Add rule" is pressed with a range empty.
  it('starts closed with a "needs ranges" note while a range field is empty, and holds labelled from, to and step fields', () => {
    render(<SayScreen {...sayProps()} />);
    const details = card('Never goes down').querySelector('details.adv') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary .adv-note')?.textContent).toBe('needs ranges');
    expect(details.querySelector('summary')?.textContent).toBe('How far to testneeds ranges');
    expect(details.querySelector('.def')).not.toBeNull();
    expect(within(details).getAllByRole('spinbutton', { hidden: true })).toHaveLength(3);
    expect(details.querySelector('.fld .fr.three')).not.toBeNull();
  });

  it('opens by itself on "Add rule" with the ranges empty', () => {
    render(<SayScreen {...sayProps()} />);
    const details = card('Never goes down').querySelector('details.adv') as HTMLDetailsElement;
    fireEvent.click(within(card('Never goes down')).getByRole('button', { name: 'Add rule' }));
    expect(details.open).toBe(true);
  });
  it('starts closed for a rule that comes filled (Change)', () => {
    render(<SayScreen {...sayProps({ entries: [{ rule: { id: 1, revision: 1, spec: GOOD }, result: null }] })} />);
    fireEvent.click(screen.getByRole('button', { name: /^Change/ }));
    const details = card('Never goes down').querySelector('details.adv') as HTMLDetailsElement;
    expect(details.open).toBe(false);
  });

  it('a card with no range has no disclosure', () => {
    render(<SayScreen {...sayProps()} />);
    fireEvent.click(screen.getByRole('button', { name: 'More kinds of rule' }));
    expect(card('Unchanged when rows are re-sorted').querySelector('details')).toBeNull();
  });
});

describe('D4: the foot row', () => {
  // Edited for 24.0d: "Check rules" is the heat button of the shown card's own foot row, beside the
  // text button "Add another rule" (its name is still "Add rule", the old text is kept visually hidden).
  it('has the text button in the card foot, and "Check rules" as the heat button of the same foot row', () => {
    render(<SayScreen {...sayProps({ entries: [{ rule: { id: 1, revision: 1, spec: GOOD }, result: null }] })} />);
    const add = within(card('Unchanged when a refund is offset')).getByRole('button', { name: 'Add rule' });
    expect(add.closest('.foot')).not.toBeNull();
    expect(add.classList.contains('text')).toBe(true);
    expect(add.textContent).toContain('Add another rule');
    const check = screen.getByRole('button', { name: 'Check rules' });
    expect(check.closest('.foot')).toBe(add.closest('.foot'));
    expect(check.getAttribute('data-heat')).toBe('true');
  });
});

describe('E1 and E2: rule errors inline in the form', () => {
  const DRAFT = {
    templateId: 'direction',
    slots: { watched: 'Q99', 'watched.sheet': 'Sheet1', input: 'A1', 'input.sheet': 'Sheet1', 'input.min': '0', 'input.max': '3', 'input.step': '0' },
    editing: null,
  } as const;
  const H_WATCHED: FixHint = { slotId: 'watched', hint: 'Sheet1!Q99 is empty.', fix: 'Pick a cell that holds a number.' };
  const H_RANGE: FixHint = { slotId: 'input.range', hint: 'The step for Sheet1!A1 is not above zero.', fix: 'Use a step that is bigger than zero.' };

  function fix(hints: FixHint[]): void {
    render(
      <FixScreen
        draft={{ ...DRAFT, slots: { ...DRAFT.slots } }}
        sheets={['Sheet1']}
        hints={hints}
        fields={{ 'input.range': ['step'] }}
        onEdit={vi.fn()}
        onAdd={vi.fn()}
        onBack={vi.fn()}
      />,
    );
  }

  it('puts a slot hint under the sentence as one `.hint.warn` line, inside the form', () => {
    fix([H_WATCHED, H_RANGE]);
    const form = document.querySelector('.template-card') as HTMLElement;
    const line = form.querySelector('.hint.warn');
    expect(line?.textContent).toBe(`${H_WATCHED.hint} ${H_WATCHED.fix}`);
    expect(form.querySelector('.sentence')?.compareDocumentPosition(line as Node) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(document.querySelectorAll('.screen-fix > .fix-hints')).toHaveLength(0);
  });

  it('marks the bad slot chip, opens How far to test and puts the range hint as an `.err` line under its fields', () => {
    fix([H_WATCHED, H_RANGE]);
    expect(screen.getByRole('textbox', { name: 'Watched cell' }).closest('.slotw')?.classList.contains('bad')).toBe(true);
    expect(screen.getByRole('textbox', { name: 'Input cell' }).closest('.slotw')?.classList.contains('bad')).toBe(false);
    const details = document.querySelector('details.adv') as HTMLDetailsElement;
    expect(details.open).toBe(true);
    const err = details.querySelector('.err');
    expect(err?.textContent).toBe(`${H_RANGE.hint} ${H_RANGE.fix}`);
    const step = screen.getAllByRole('spinbutton')[2] as HTMLElement;
    expect(step.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(step.getAttribute('aria-describedby') ?? 'none')).toBe(err);
  });

  it('says how many parts to fix in the foot and disables the heat button there', () => {
    fix([H_WATCHED, H_RANGE]);
    const foot = document.querySelector('.template-card .foot') as HTMLElement;
    expect(foot.querySelector('.why')?.textContent).toBe('Fix the 2 marked parts to check this rule.');
    const heat = within(foot).getByRole('button', { name: 'Add rule' }) as HTMLButtonElement;
    expect(heat.disabled).toBe(true);
    cleanup();
    fix([H_WATCHED]);
    expect(document.querySelector('.template-card .foot .why')?.textContent).toBe('Fix the marked part to check this rule.');
  });

  it('keeps a range hint whose slot the card does not draw, under the sentence', () => {
    fix([{ slotId: 'other.range', hint: 'Odd range.', fix: 'Change it.' }]);
    expect(document.querySelector('.hint.warn')?.textContent).toBe('Odd range. Change it.');
  });
});

describe('C1: the file problem panel', () => {
  it('splits a message into its first sentence and the rest', () => {
    expect(splitTitle('One. Two three. Four.')).toEqual({ title: 'One.', rest: 'Two three. Four.' });
    expect(splitTitle('Only one.')).toEqual({ title: 'Only one.', rest: '' });
    expect(splitTitle('No stop')).toEqual({ title: 'No stop', rest: '' });
    expect(splitTitle('Size 10.5 MiB is too large. Limit 10 MiB.')).toEqual({ title: 'Size 10.5 MiB is too large.', rest: 'Limit 10 MiB.' });
  });

  it('draws the tile, a bold title, the said box and the todo line, and keeps the text order', () => {
    const problem = { text: 'The file is too large. It is 12 MiB and the limit is 10 MiB.', fix: 'Save a smaller copy.' };
    render(<FileProblem problem={problem} onChoose={vi.fn()} />);
    const alert = screen.getByRole('alert');
    expect(alert.classList.contains('problem')).toBe(true);
    expect(alert.querySelector('.pi')?.getAttribute('aria-hidden')).toBe('true');
    expect(alert.querySelector('.pi')?.textContent).toBe('');
    expect(alert.querySelector('.ptitle')?.textContent).toBe('The file is too large.');
    expect(alert.querySelector('.said')?.textContent).toBe('It is 12 MiB and the limit is 10 MiB.');
    expect(alert.querySelector('.todo')?.textContent).toBe('Save a smaller copy.');
    expect(alert.querySelector('.file-problem-text')?.textContent).toBe(`${problem.text} ${problem.fix}`);
    expect(alert.querySelector('.foot [data-heat]')?.textContent).toBe('Choose another file');
  });

  it('has no "Run the sample instead" button, which the worker lockdown test would see as extra page text', () => {
    render(
      <Landing problem={{ text: 'Bad file.', fix: 'Try again.' }} busy={null} config={SITE_CONFIG} onOpenFiles={vi.fn()} onOpenSample={vi.fn()} />,
    );
    expect(screen.queryByRole('button', { name: 'Run the sample instead' })).toBeNull();
    expect(screen.getByRole('alert').closest('.problem-wrap')).not.toBeNull();
  });
});

describe('C2: the kept workbook sits in the card', () => {
  it('puts the given detail inside the "Open a sheet" card, before the problem', () => {
    render(
      <Landing
        problem={{ text: 'No formulas.', fix: 'Open another.' }}
        busy={null}
        config={SITE_CONFIG}
        onOpenFiles={vi.fn()}
        onOpenSample={vi.fn()}
        problemDetail={<p data-testid="detail">kept.xlsx</p>}
      />,
    );
    const detail = screen.getByTestId('detail');
    const cardEl = detail.closest('.open-card');
    expect(cardEl).not.toBeNull();
    expect(detail.compareDocumentPosition(screen.getByRole('alert')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('C3: the macros note as the info panel', () => {
  it('is a `.problem.info` with the tile and the text in one node', () => {
    const { container } = render(<MacrosWarning text={MACROS_MESSAGE} />);
    const panel = container.querySelector('.macros-warning.problem.info');
    expect(panel).not.toBeNull();
    expect(panel?.querySelector('.pi')?.getAttribute('aria-hidden')).toBe('true');
    expect(panel?.querySelector('.todo')?.textContent).toBe(`${MACROS_MESSAGE} Results cover the formulas only.`);
  });
});

describe('B1: the Landing drop zone', () => {
  it('has the upload tile on the Landing and on the recheck card (G9)', () => {
    const view = render(<DropZone onOpen={vi.fn()} disabled={false} variant="landing" />);
    const ico = view.container.querySelector('.drop-zone-landing .ico');
    expect(ico?.getAttribute('aria-hidden')).toBe('true');
    expect(ico?.querySelector('svg')).not.toBeNull();
    expect(view.container.querySelector('[style]')).toBeNull();
    view.unmount();
    const recheck = render(<DropZone onOpen={vi.fn()} disabled={false} variant="recheck" />);
    // G9: the Fixed it? card has the same upload tile.
    expect(recheck.container.querySelector('.ico')).not.toBeNull();
  });
});
