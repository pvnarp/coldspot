// The injected clock and page yield for the rules check (task 13.4).
//
// This is the only file in `src/rules` that may read the time or schedule a timer. A scan test
// keeps `Math.random` and `Date.now` out of the rest of the folder.

/** Milliseconds from a monotonic clock. */
export function clock(): number {
  return performance.now();
}

/** Gives the page a turn: resolves after a zero-delay timer. */
export function yieldToPage(): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}
