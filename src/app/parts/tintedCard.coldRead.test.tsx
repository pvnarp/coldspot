// @vitest-environment jsdom
// Cold Read task 5.1: TintedCard carries the card class and keeps its tint class.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TintedCard } from './TintedCard';
import type { Tint } from './TintedCard';

afterEach(cleanup);

describe('TintedCard, Cold Read', () => {
  it.each(['neutral', 'broken', 'holds', 'cant_test', 'needs_fix'] as const)('%s keeps card and its tint class', (tint: Tint) => {
    const { container } = render(<TintedCard tint={tint} heading="h">x</TintedCard>);
    const section = container.querySelector('section');
    expect(section?.classList.contains('card')).toBe(true);
    expect(section?.classList.contains(`tint-${tint}`)).toBe(true);
  });
});
