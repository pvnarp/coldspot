import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { APP_ORIGIN } from './fixtures';
import { parseHeadersFile } from './server';

// The test server's app origin applies the `/*` rule of the built `dist/_headers` to every answer,
// the 404 for a missing file and the 405 for a method other than GET or HEAD included (PR #61
// review round 1, should fix 4). The policy is compared with the built file, header by header. The
// one deliberate exception, a successful `/__e2e/` response asked for with `?nocsp=1`, is checked in
// harness.spec.ts.

const policy = parseHeadersFile(readFileSync(resolve(process.cwd(), 'dist', '_headers'), 'utf8'));

test.describe('test server headers', () => {
  test('the built file has a policy to compare with', () => {
    expect(policy['content-security-policy']).toContain("default-src 'none'");
  });

  for (const [label, method, path, status] of [
    ['a file', 'GET', '/', 200],
    ['a missing file', 'GET', '/assets/missing-file.js', 404],
    ['a missing file with HEAD', 'HEAD', '/assets/missing-file.js', 404],
    ['a POST to a file', 'POST', '/index.html', 405],
    ['a POST to a missing path', 'POST', '/__lockdown-probe/x', 404],
  ] as const) {
    test(`${label} answers ${String(status)} with every header of the /* rule`, async ({ request }) => {
      const response = await request.fetch(`${APP_ORIGIN}${path}`, { method, ...(method === 'POST' ? { data: 'body' } : {}) });
      expect(response.status()).toBe(status);
      const headers = response.headers();
      for (const [name, value] of Object.entries(policy)) expect(headers[name], name).toBe(value);
    });
  }
});
