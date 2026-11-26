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

scope.addEventListener('securitypolicyviolation', (event) => {
  violations.push({ violatedDirective: event.violatedDirective, blockedURI: event.blockedURI });
});

scope.onmessage = (event): void => {
  const target = String(event.data);
  const before = violations.length;
  fetch(target)
    .then(
      (response) => ({ ok: true as const, status: response.status }),
      (error: unknown) => ({ ok: false as const, name: error instanceof Error ? error.name : 'unknown' }),
    )
    .then(
      // A violation event is queued as a task, so wait one macrotask before reading the list.
      (result) => new Promise<void>((resolve) => {
        setTimeout(() => {
          scope.postMessage({ ...result, violations: violations.slice(before) });
          resolve();
        }, 0);
      }),
    )
    .catch(() => undefined);
};

scope.postMessage({ ready: true });
