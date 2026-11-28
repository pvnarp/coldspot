import { describe, expect, it } from 'vitest';
import skillText from '../../powers/coldspot-ghost-check/skills/ghost-check/SKILL.md?raw';
import scriptText from '../../scripts/mcp-playwright.sh?raw';

// IAC-517 follow-up: start the Playwright MCP server before the app build finishes.
//
// Kiro CLI v3 rebuilds its tool list on each model request. In a headless run on 2026-11-27 the
// server connected 3.8 s after the session started, after the build and the server wait, and Kiro's
// second request went out before that, so the browser tools were missing from the session. Starting
// the MCP server first, with the build and the test server in the background, and keeping the npx
// cache in the node_modules volume, brought `initialize` from about 3.2 s to about 0.8 s in three
// warm runs from the Mac (1.6 s on the run that filled the cache). These tests read the files as
// text; they do not start the server.

// The part of the container command before the MCP server starts.
function beforeMcp(): string {
  const at = scriptText.indexOf('exec npx -y @playwright/mcp@');
  expect(at).toBeGreaterThan(0);
  return scriptText.slice(0, at);
}

describe('scripts/mcp-playwright.sh startup', () => {
  it('does not wait for the test server before it starts the MCP server', () => {
    expect(beforeMcp()).not.toMatch(/\buntil\b/);
    expect(beforeMcp()).not.toContain('sleep');
  });

  it('runs the build and the test server in one background group with no stdin and no stdout', () => {
    expect(beforeMcp()).toContain(
      '(\n  npm run build >&2\n  node e2e/server.ts >&2 &\n  wait\n) </dev/null >&2 2>&1 &\n',
    );
  });

  it('keeps the npx cache in the node_modules volume', () => {
    expect(scriptText).toContain('npm_config_cache=/app/node_modules/.cache/npm exec npx -y @playwright/mcp@0.0.83 ');
  });
});

describe('ghost-check skill startup', () => {
  it('tells the agent to wait and retry while the app is still building', () => {
    expect(skillText).toContain('browser_wait_for');
    expect(skillText).toMatch(/still building/);
  });
});
