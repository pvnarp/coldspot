import fc from 'fast-check';

// The fixed seed of the coverage-floor samples (task 18.3; design, Testing Strategy, "Coverage
// floors"). A floor counted over these cases does not depend on the run's random seed.
export const FLOOR_SEED = 23;

// Runs `check` over `numRuns` cases of `arb` drawn with the fixed seed, through fast-check, so a
// failing case is shrunk and reported with its seed like any property failure (PR #31 review
// round 1, should fix 3). The explicit seed wins over FC_SEED, so the cases are the same on every
// run.
export function runFixedSample<T>(arb: fc.Arbitrary<T>, numRuns: number, check: (value: T) => void): void {
  fc.assert(
    fc.property(arb, (value) => {
      check(value);
    }),
    { seed: FLOOR_SEED, numRuns },
  );
}
