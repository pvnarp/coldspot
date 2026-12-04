// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { summarize } from '../model/summary';
import type { WorkbookModel } from '../model/workbook';
import { SAMPLE_WORKBOOKS } from '../samples/manifest';
import { DropZone } from './DropZone';
import { SampleList } from './SampleList';
import { WorkbookSummary } from './WorkbookSummary';

afterEach(cleanup);

function file(name: string): File {
  return new File(['x'], name);
}

function fileInput(): HTMLInputElement {
  const zone = screen.getByTestId('drop-zone');
  const input = zone.querySelector('input');
  if (input === null) {
    throw new Error('no file input');
  }
  return input;
}

function dropOn(files: File[]): void {
  fireEvent.drop(screen.getByTestId('drop-zone'), { dataTransfer: { files } });
}

function pick(files: File[]): void {
  fireEvent.change(fileInput(), { target: { files } });
}

describe('DropZone', () => {
  it('passes a dropped file to the one open function', () => {
    const onOpen = vi.fn();
    render(<DropZone onOpen={onOpen} disabled={false} />);
    const a = file('a.xlsx');
    dropOn([a]);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0]?.[0]).toEqual([a]);
  });

  it('passes a picked file to the same open function', () => {
    const onOpen = vi.fn();
    render(<DropZone onOpen={onOpen} disabled={false} />);
    const a = file('a.xlsx');
    pick([a]);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0]?.[0]).toEqual([a]);
  });

  it('passes two dropped files on as two, in order', () => {
    const onOpen = vi.fn();
    render(<DropZone onOpen={onOpen} disabled={false} />);
    const a = file('a.xlsx');
    const b = file('b.xlsx');
    dropOn([a, b]);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0]?.[0]).toEqual([a, b]);
  });

  it('resets the input value after a selection so the same file can be chosen again', () => {
    const onOpen = vi.fn();
    render(<DropZone onOpen={onOpen} disabled={false} />);
    const input = fileInput();
    const valueSetter = vi.fn();
    let stored = 'C:\\fakepath\\a.xlsx';
    Object.defineProperty(input, 'value', {
      configurable: true,
      get: () => stored,
      set: (v: string) => {
        stored = v;
        valueSetter(v);
      },
    });
    pick([file('a.xlsx')]);
    expect(valueSetter).toHaveBeenCalledWith('');
    expect(stored).toBe('');
    pick([file('a.xlsx')]);
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('ignores a drop and disables the picker while a load is in flight', () => {
    const onOpen = vi.fn();
    render(<DropZone onOpen={onOpen} disabled={true} />);
    dropOn([file('a.xlsx')]);
    expect(onOpen).not.toHaveBeenCalled();
    expect(fileInput().disabled).toBe(true);
  });

  it('does not call open for an empty drop', () => {
    const onOpen = vi.fn();
    render(<DropZone onOpen={onOpen} disabled={false} />);
    dropOn([]);
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('SampleList', () => {
  it('lists every manifest entry in order, each with the label Invented test material', () => {
    render(<SampleList onOpenSample={() => undefined} disabled={false} />);
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(SAMPLE_WORKBOOKS.length);
    SAMPLE_WORKBOOKS.forEach((sample, index) => {
      const item = items[index];
      if (item === undefined) {
        throw new Error('missing item');
      }
      expect(within(item).getByRole('button', { name: sample.label }).textContent).toContain(sample.label);
      expect(within(item).getByText('Invented test material')).toBeTruthy();
    });
  });

  it('opens the sample with its manifest id', () => {
    const onOpenSample = vi.fn();
    render(<SampleList onOpenSample={onOpenSample} disabled={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Findings tour' }));
    expect(onOpenSample).toHaveBeenCalledTimes(1);
    expect(onOpenSample).toHaveBeenCalledWith('findings-tour');
  });

  it('disables every sample button while a load is in flight', () => {
    const onOpenSample = vi.fn();
    render(<SampleList onOpenSample={onOpenSample} disabled={true} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(SAMPLE_WORKBOOKS.length);
    for (const button of buttons) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
    fireEvent.click(buttons[0] as HTMLElement);
    expect(onOpenSample).not.toHaveBeenCalled();
  });
});

describe('WorkbookSummary', () => {
  const model: WorkbookModel = {
    fileName: 'plan.xlsx',
    date1904: false,
    names: [],
    externalLinks: [],
    sheets: [
      {
        name: 'Data',
        visibility: 'visible',
        cells: [
          { address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } },
          { address: 'B1', kind: 'formula', formula: 'A1+1' },
          { address: 'C1', kind: 'formula', formula: 'A1+2' },
        ],
      },
      { name: 'Old', visibility: 'hidden', cells: [] },
      {
        name: 'Secret',
        visibility: 'veryHidden',
        // One array formula over four cells: the model holds the anchor only.
        cells: [{ address: 'A1', kind: 'formula', formula: 'SEQUENCE(4)', arrayRange: 'A1:A4' }],
      },
    ],
  };

  it('shows the file name, each sheet in order with hidden marks, and counts an array formula once', () => {
    render(<WorkbookSummary summary={summarize(model)} />);
    expect(screen.getByRole('heading').textContent).toBe('plan.xlsx');
    const items = screen.getAllByRole('listitem').map((item) => item.textContent);
    expect(items).toEqual([
      'Data: 2 formula cells',
      'Old (hidden): 0 formula cells',
      'Secret (very hidden): 1 formula cell',
    ]);
  });
});
