// Shared steps for App-level tests of the guided page (task 17.1). They drive the real screens through
// Testing Library: wait for the Say_Screen, add one "Never goes down" rule on B1 for A1, run the Check,
// and open the "Sheet notes" of the Results_View. Limit: jsdom, so no layout is measured.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect } from 'vitest';

export const SLOW = { timeout: 5000 };

/** Waits until the Say_Screen shows (a workbook with a Formula_Cell loaded). */
export async function findSayScreen(): Promise<HTMLElement> {
  return screen.findByRole('heading', { name: 'Say what should hold' }, SLOW);
}

/** Fills the "Never goes down" card (watched B1, input A1, values 0 to 3 step 1) and adds the rule. */
export async function addDirectionRule(): Promise<void> {
  const card = within(await screen.findByRole('group', { name: 'Never goes down' }, SLOW));
  fireEvent.change(card.getByRole('textbox', { name: 'Watched cell' }), { target: { value: 'B1' } });
  fireEvent.change(card.getByRole('textbox', { name: 'Input cell' }), { target: { value: 'A1' } });
  const [from, to, step] = card.getAllByRole('spinbutton');
  fireEvent.change(from as HTMLElement, { target: { value: '0' } });
  fireEvent.change(to as HTMLElement, { target: { value: '3' } });
  fireEvent.change(step as HTMLElement, { target: { value: '1' } });
  fireEvent.click(card.getByRole('button', { name: 'Add rule' }));
}

/** From the Say_Screen: adds one rule, checks, and waits for the Overview or the All_Clear_State. */
export async function addRuleAndCheck(): Promise<void> {
  await addDirectionRule();
  fireEvent.click(await screen.findByRole('button', { name: 'Check rules' }, SLOW));
  await waitFor(() => expect(document.title).toMatch(/^Coldspot: (Overview|All clear)$/), SLOW);
}

/** From the Overview: opens the Results_View, then its "Sheet notes". */
export async function openSheetNotes(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Findings' }, SLOW));
  await waitFor(() => expect(document.title).toBe('Coldspot: Findings'), SLOW);
  fireEvent.click(await screen.findByRole('button', { name: 'Sheet notes' }, SLOW));
}

/** The file names the page shows as the loaded workbook (spec 1, Requirement 1.4), in document order. */
export function shownWorkbookNames(): string[] {
  return Array.from(document.querySelectorAll('.workbook-name')).map((node) => node.textContent ?? '');
}

/** Asserts that exactly one file name shows, and that it is `name`. */
export function expectWorkbookName(name: string): void {
  expect(shownWorkbookNames()).toEqual([name]);
}

/** Presses a Step_Track entry by its number, for example 1 for "1 Open a sheet". */
export function chooseStep(step: 1 | 2 | 3): void {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${step} `) }));
}
