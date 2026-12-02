// Reads the Reduced_Motion setting (spec 3, Requirement 8, criterion 8; design, "Reduced motion").
// It is used only to choose markup, for example no spinner element. Code never sets a style: all
// motion lives in the stylesheets, behind `@media (prefers-reduced-motion: no-preference)`.

import { useSyncExternalStore } from 'react';

const QUERY = '(prefers-reduced-motion: reduce)';

function media(): MediaQueryList | null {
  return typeof window === 'undefined' || typeof window.matchMedia !== 'function' ? null : window.matchMedia(QUERY);
}

function subscribe(onChange: () => void): () => void {
  const list = media();
  if (list === null) return () => undefined;
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}

function snapshot(): boolean {
  return media()?.matches ?? false;
}

/** True while the browser setting `prefers-reduced-motion: reduce` is on. False when it cannot be read. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
