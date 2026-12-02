// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCellIndex } from '../../rules/cellIndex';
import type { WorkbookModel } from '../../model/workbook';
import { TEMPLATES, templateOf } from '../guided/templates';
import { RuleTemplate } from '../screens/RuleTemplate';
import { CellSlot } from './CellSlot';
import { RangeFields } from './RangeFields';
import { TemplatePicker } from './TemplatePicker';

// Task 9.3. Limit: jsdom tests from literal props. jsdom applies no CSS, so what is visible is not
// checked, only attributes. Focus order is checked with focus() and document.activeElement, not
// with a Tab key press: `@testing-library/user-event` is not a dependency. The real Tab-key case
// belongs to the Browser_Guided_Tests of task 24.
// Old RuleEditor.test.tsx case re-covered: "has no default value in any Probe_Range field, for every kind".

afterEach(cleanup);

function model(sheets: string[]): WorkbookModel {
  return {
    fileName: 'm.xlsx',
    date1904: false,
    sheets: sheets.map((name) => ({
      name,
      visibility: 'visible' as const,
      cells: [
        { address: 'B2', kind: 'constant' as const, value: { type: 'number' as const, value: 3 } },
        { address: 'E12', kind: 'formula' as const, formula: 'B2*2' },
      ],
    })),
    names: [],
    externalLinks: [],
  };
}

describe('CellSlot', () => {
  it('has the role as accessible name and the example as placeholder', () => {
    render(<CellSlot role="Watched cell" value="" placeholder="E12" sheets={['Sheet1']} sheet="Sheet1" onSheetChange={vi.fn()} onChange={vi.fn()} />);
    const input = screen.getByRole('textbox', { name: 'Watched cell' });
    expect(input.getAttribute('placeholder')).toBe('E12');
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('shows a sheet select only with several sheets, and reports a choice', () => {
    const onSheetChange = vi.fn();
    render(<CellSlot role="Refund cell" value="" placeholder="C2" sheets={['Pay', 'Fees']} sheet="Pay" onSheetChange={onSheetChange} onChange={vi.fn()} />);
    const select = screen.getByRole('combobox', { name: 'Refund cell sheet' });
    fireEvent.change(select, { target: { value: 'Fees' } });
    expect(onSheetChange).toHaveBeenCalledWith('Fees');
  });

  it('passes typed text, aria-invalid and aria-describedby', () => {
    const onChange = vi.fn();
    render(<CellSlot role="Watched cell" value="" placeholder="E12" sheets={['S']} sheet="S" invalid hintId="h1" onSheetChange={vi.fn()} onChange={onChange} />);
    const input = screen.getByRole('textbox', { name: 'Watched cell' });
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe('h1');
    fireEvent.change(input, { target: { value: 'e12' } });
    expect(onChange).toHaveBeenCalledWith('e12');
  });
});

describe('RangeFields', () => {
  it('writes the line for a cell with three empty required number fields', () => {
    const onChange = vi.fn();
    const { container } = render(<RangeFields lead="Try values for B2" from="" to="" step="" onChange={onChange} />);
    expect(container.textContent).toBe('Try values for B2 from  to  in steps of .');
    const fields = screen.getAllByRole('spinbutton') as HTMLInputElement[];
    expect(fields).toHaveLength(3);
    for (const f of fields) {
      expect(f.value).toBe('');
      expect(f.required).toBe(true);
    }
    fireEvent.change(fields[1] as HTMLInputElement, { target: { value: '9' } });
    expect(onChange).toHaveBeenCalledWith({ to: '9' });
  });

  it('writes the refund amounts line', () => {
    const { container } = render(<RangeFields lead="Try refund amounts" from="1" to="5" step="1" onChange={vi.fn()} />);
    expect(container.textContent).toBe('Try refund amounts from  to  in steps of .');
    expect((screen.getAllByRole('spinbutton') as HTMLInputElement[]).map((f) => f.value)).toEqual(['1', '5', '1']);
  });
});

describe('TemplatePicker', () => {
  const options = TEMPLATES.slice(0, 3).map((t) => ({ id: t.id, label: t.label }));

  it('is a fieldset "Kind of rule" with one radio per option it is given', () => {
    render(<TemplatePicker options={options} shown="direction" onShow={vi.fn()} />);
    const group = screen.getByRole('group', { name: 'Kind of rule' });
    const radios = within(group).getAllByRole('radio') as HTMLInputElement[];
    expect(radios).toHaveLength(3);
    expect(radios.map((r) => r.checked)).toEqual([false, true, false]);
  });

  it('calls onShow only, with the id', () => {
    const onShow = vi.fn();
    render(<TemplatePicker options={options} shown="direction" onShow={onShow} />);
    fireEvent.click(screen.getByRole('radio', { name: options[2]?.label ?? '' }));
    expect(onShow).toHaveBeenCalledTimes(1);
    expect(onShow).toHaveBeenCalledWith('bounds');
  });
});

describe('RuleTemplate', () => {
  const one = model(['Sheet1']);
  const many = model(['Pay', 'Fees']);

  function card(m: WorkbookModel, extra: Partial<React.ComponentProps<typeof RuleTemplate>> = {}): void {
    render(
      <RuleTemplate
        template={templateOf('direction')}
        sheets={m.sheets.map((s) => s.name)}
        index={buildCellIndex(m)}
        shown
        onSubmit={vi.fn()}
        {...extra}
      />,
    );
  }

  it('has slots, then the Probe_Range line, with no default value', () => {
    card(one);
    for (const name of ['Watched cell', 'Input cell']) {
      const box = screen.getByRole('textbox', { name }) as HTMLInputElement;
      expect(box.value).toBe('');
    }
    const fields = screen.getAllByRole('spinbutton') as HTMLInputElement[];
    expect(fields).toHaveLength(3);
    expect(fields.every((f) => f.value === '')).toBe(true);
  });

  it('shows the sheet select only with several sheets', () => {
    card(one);
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    cleanup();
    card(many);
    expect(screen.getAllByRole('combobox')).toHaveLength(2);
  });

  it('moves focus in the order of the sentence (focus order by focus(), not the Tab key)', () => {
    card(many, { template: templateOf('offsetting_pair') });
    const order = Array.from(document.querySelectorAll<HTMLElement>('input, select, button')).map(
      (el) => el.getAttribute('aria-label') ?? el.textContent ?? '',
    );
    const roles = ['Watched cell', 'Refund cell', 'Rebooking cell', 'Base cell'];
    const firstSeen = roles.map((r) => order.indexOf(r));
    expect(firstSeen.every((i) => i >= 0)).toBe(true);
    expect([...firstSeen].sort((a, b) => a - b)).toEqual(firstSeen);
    for (const r of roles) {
      const box = screen.getByRole('textbox', { name: r });
      box.focus();
      expect(document.activeElement).toBe(box);
    }
  });

  it('shows the live sentence once every slot holds text and the draft binds', () => {
    card(one);
    const type = (name: string, value: string): void => {
      fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
    };
    type('Watched cell', 'E12');
    type('Input cell', 'B2');
    expect(document.querySelector('.template-sentence')).toBeNull();
    const [from, to, step] = screen.getAllByRole('spinbutton');
    fireEvent.change(from as HTMLElement, { target: { value: '0' } });
    fireEvent.change(to as HTMLElement, { target: { value: '5' } });
    fireEvent.change(step as HTMLElement, { target: { value: '1' } });
    expect(screen.getByText('Sheet1!E12 should never go down when Sheet1!B2 goes up.')).toBeTruthy();
  });

  it('shows no sentence when the draft does not bind', () => {
    card(one);
    fireEvent.change(screen.getByRole('textbox', { name: 'Watched cell' }), { target: { value: 'not a cell' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Input cell' }), { target: { value: 'B2' } });
    for (const f of screen.getAllByRole('spinbutton')) fireEvent.change(f, { target: { value: '1' } });
    expect(document.querySelector('.template-sentence')).toBeNull();
  });

  it('follows data-shown from the prop and keeps text while hidden', () => {
    const props = {
      template: templateOf('direction'),
      sheets: ['Sheet1'],
      index: buildCellIndex(one),
      onSubmit: vi.fn(),
    };
    const { rerender, container } = render(<RuleTemplate {...props} shown />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.getAttribute('data-shown')).toBe('true');
    fireEvent.change(screen.getByRole('textbox', { name: 'Watched cell' }), { target: { value: 'E12' } });
    rerender(<RuleTemplate {...props} shown={false} />);
    expect(root.getAttribute('data-shown')).toBe('false');
    rerender(<RuleTemplate {...props} shown />);
    expect((screen.getByRole('textbox', { name: 'Watched cell' }) as HTMLInputElement).value).toBe('E12');
  });

  it('submits the spec and the slot text on "Add rule"', () => {
    const onSubmit = vi.fn();
    card(one, { onSubmit });
    fireEvent.change(screen.getByRole('textbox', { name: 'Watched cell' }), { target: { value: 'E12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const [spec, slots] = onSubmit.mock.calls[0] as [{ kind: string }, Record<string, string>];
    expect(spec.kind).toBe('direction');
    expect(slots.watched).toBe('E12');
    expect(slots['watched.sheet']).toBe('Sheet1');
  });

  it('starts from given slot text', () => {
    card(one, { initialSlots: { watched: 'E12', 'watched.sheet': 'Sheet1' } });
    expect((screen.getByRole('textbox', { name: 'Watched cell' }) as HTMLInputElement).value).toBe('E12');
  });
});
