// @vitest-environment jsdom
// Task 6.2, Requirement 3: the rewritten Drop_Zone and the SampleList exclusion.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SAMPLE_WORKBOOKS } from '../samples/manifest';
import { DropZone } from './DropZone';
import { SampleList } from './SampleList';

afterEach(cleanup);

const EMPTY_TEXT = 'Drop an .xlsx or .xlsm file here, or choose one';
const FILES = { dataTransfer: { types: ['Files'], files: [] as File[] } };
const TEXT_DRAG = { dataTransfer: { types: ['text/plain'], files: [] as File[] } };

function zone(): HTMLElement {
  return screen.getByTestId('drop-zone');
}

describe('DropZone', () => {
  it('shows the empty text, the Choose a file button and the limit text', () => {
    render(<DropZone onOpen={vi.fn()} disabled={false} busyText={null} />);
    expect(screen.getByText(EMPTY_TEXT)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Choose a file' })).toBeTruthy();
    expect(screen.getByText('Up to 10 MiB. One file at a time.')).toBeTruthy();
  });

  it('the Choose a file button opens the file picker', () => {
    render(<DropZone onOpen={vi.fn()} disabled={false} busyText={null} />);
    const input = zone().querySelector('input');
    if (input === null) throw new Error('no file input');
    const click = vi.spyOn(input, 'click').mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Choose a file' }));
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('shows the drag-over text and class on a drag with files', () => {
    render(<DropZone onOpen={vi.fn()} disabled={false} busyText={null} />);
    fireEvent.dragEnter(zone(), FILES);
    expect(screen.getByText('Drop to open')).toBeTruthy();
    expect(zone().className).toContain('drop-zone-over');
  });

  it('does not change for a drag with no file', () => {
    render(<DropZone onOpen={vi.fn()} disabled={false} busyText={null} />);
    fireEvent.dragEnter(zone(), TEXT_DRAG);
    expect(screen.getByText(EMPTY_TEXT)).toBeTruthy();
    expect(zone().className).not.toContain('drop-zone-over');
  });

  it('stays steady while the drag moves over child elements', () => {
    render(<DropZone onOpen={vi.fn()} disabled={false} busyText={null} />);
    const child = screen.getByText('Up to 10 MiB. One file at a time.');
    fireEvent.dragEnter(zone(), FILES);
    fireEvent.dragEnter(child, FILES);
    fireEvent.dragLeave(zone(), FILES);
    expect(zone().className).toContain('drop-zone-over');
    fireEvent.dragLeave(child, FILES);
    expect(zone().className).not.toContain('drop-zone-over');
  });

  it('returns to empty on a drop and passes the files on unchanged', () => {
    const onOpen = vi.fn();
    render(<DropZone onOpen={onOpen} disabled={false} busyText={null} />);
    const a = new File(['a'], 'a.xlsx');
    const b = new File(['b'], 'b.xlsx');
    fireEvent.dragEnter(zone(), FILES);
    fireEvent.drop(zone(), { dataTransfer: { types: ['Files'], files: [a, b] } });
    expect(onOpen).toHaveBeenCalledWith([a, b]);
    expect(screen.getByText(EMPTY_TEXT)).toBeTruthy();
  });

  it('passes a picker selection on unchanged', () => {
    const onOpen = vi.fn();
    render(<DropZone onOpen={onOpen} disabled={false} busyText={null} />);
    const input = zone().querySelector('input');
    if (input === null) throw new Error('no file input');
    const file = new File(['a'], 'a.xlsx');
    fireEvent.change(input, { target: { files: [file] } });
    expect(onOpen).toHaveBeenCalledWith([file]);
  });

  it.each([
    ['Reading your sheet' as const],
    ['Opening the sample' as const],
  ])('is disabled and shows %s in a status node', (text) => {
    const onOpen = vi.fn();
    render(<DropZone onOpen={onOpen} disabled busyText={text} />);
    expect(screen.getByRole('status').textContent).toBe(text);
    expect((screen.getByRole('button', { name: 'Choose a file' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.drop(zone(), { dataTransfer: { types: ['Files'], files: [new File(['a'], 'a.xlsx')] } });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('shows no status node when it is not busy', () => {
    render(<DropZone onOpen={vi.fn()} disabled={false} busyText={null} />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('sets no style attribute on any element', () => {
    const { container } = render(<DropZone onOpen={vi.fn()} disabled busyText="Reading your sheet" />);
    fireEvent.dragEnter(zone(), FILES);
    expect(container.querySelectorAll('[style]')).toHaveLength(0);
  });
});

describe('SampleList exclude', () => {
  it('leaves out the excluded id and lists every other sample', () => {
    render(<SampleList onOpenSample={vi.fn()} disabled={false} exclude="commission-ai-built" />);
    const names = screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'));
    expect(names).toEqual(SAMPLE_WORKBOOKS.filter((s) => s.id !== 'commission-ai-built').map((s) => s.label));
  });

  it('lists every sample when nothing is excluded', () => {
    render(<SampleList onOpenSample={vi.fn()} disabled={false} />);
    expect(screen.getAllByRole('button')).toHaveLength(SAMPLE_WORKBOOKS.length);
  });
});
