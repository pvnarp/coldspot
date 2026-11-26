/* eslint-disable no-restricted-globals -- test-only probe worker. It has no lockdown module on purpose, so the CSP canary (task 25.2) can tell the header from the lockdown. */
// Test-only worker for the browser tests. It is never part of the production build.
// It receives a URL, tries to fetch it, and answers with what happened and with every
// securitypolicyviolation event its own global scope raised.

interface ProbeViolation {
  readonly violatedDirective: string;
  readonly blockedURI: string;
}

interface ProbeScope {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage: (message: unknown) => void;
  addEventListener: (type: 'securitypolicyviolation', listener: (event: SecurityPolicyViolationEvent) => void) => void;
}

const scope = self as unknown as ProbeScope;
const violations: ProbeViolation[] = [];
const waiting: (() => void)[] = [];

// The longest the worker waits for the violation event of a blocked fetch. It is a bound on a
// wait that ends on the event, not a delay the answer relies on.
const VIOLATION_WAIT_MS = 5000;

scope.addEventListener('securitypolicyviolation', (event) => {
  violations.push({ violatedDirective: event.violatedDirective, blockedURI: event.blockedURI });
  for (const wake of waiting.splice(0)) wake();
});

// Resolves once a violation that names the target has been recorded since `before`, or when the
// bound runs out. PR #61 review round 1, should fix 3: the old wait read the list after one
// zero-delay timer, so a violation event queued later than that one task was missed.
function violationFor(target: string, before: number): Promise<void> {
  const seen = (): boolean => violations.slice(before).some((entry) => entry.blockedURI === target);
  return new Promise<void>((resolve) => {
    if (seen()) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, VIOLATION_WAIT_MS);
    const check = (): void => {
      if (seen()) {
        clearTimeout(timer);
        resolve();
      } else {
        waiting.push(check);
      }
    };
    waiting.push(check);
  });
}

scope.onmessage = (event): void => {
  const target = String(event.data);
  const before = violations.length;
  fetch(target)
    .then(
      (response) => ({ ok: true as const, status: response.status }),
      (error: unknown) => ({ ok: false as const, name: error instanceof Error ? error.name : 'unknown' }),
    )
    .then(async (result) => {
      // A blocked fetch waits for its own violation event. A fetch that went through answers at
      // once: the external origin's hit log, not the empty list, is what shows it was not blocked.
      if (!result.ok) await violationFor(target, before);
      scope.postMessage({ ...result, violations: violations.slice(before) });
    })
    .catch(() => undefined);
};

scope.postMessage({ ready: true });
