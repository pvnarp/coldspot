// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SITE_CONFIG } from '../guided/siteConfig';
import { Landing } from './Landing';

// Task 7.1 (Requirements 4.6, 4.8, 16.3): the Landing shows a File_Problem when it is given one.
// The existing Landing.test.tsx is not changed. Limit: jsdom; the wiring in App is tested in
// App.problems.test.tsx.

afterEach(cleanup);

const PROBLEM = { text: 'The file could not be read.', fix: 'Save a fresh copy and open that.' };
const base = { busy: null, config: SITE_CONFIG, onOpenFiles: () => undefined, onOpenSample: () => undefined } as const;

describe('Landing with a File_Problem', () => {
  it('shows no alert when there is no problem', () => {
    render(<Landing {...base} problem={null} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the alert above the Drop_Zone, and the one Heat_Button is the picker', () => {
    const { container } = render(<Landing {...base} problem={PROBLEM} />);
    const alert = screen.getByRole('alert');
    const zone = screen.getByTestId('drop-zone');
    expect(alert.compareDocumentPosition(zone) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelectorAll('[data-heat]')).toHaveLength(1);
  });

  it('"Choose another file" opens the picker, and a chosen file goes to onOpenFiles unchanged', () => {
    const onOpenFiles = vi.fn();
    const { container } = render(<Landing {...base} onOpenFiles={onOpenFiles} problem={PROBLEM} />);
    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="file"]');
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Choose another file' }));
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
    const file = new File(['x'], 'a.xlsx');
    const picker = inputs[inputs.length - 1];
    if (picker === undefined) throw new Error('no file input');
    fireEvent.change(picker, { target: { files: [file] } });
    expect(onOpenFiles).toHaveBeenCalledWith([file]);
  });
});
