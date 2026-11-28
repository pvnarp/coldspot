import { describe, expect, it } from 'vitest';
import composeText from '../../compose.yaml?raw';
import skillText from '../../powers/coldspot-ghost-check/skills/ghost-check/SKILL.md?raw';
import scriptText from '../../scripts/mcp-playwright.sh?raw';

// IAC-517 follow-ups to the Playwright MCP launcher. These tests read the files as text; they do
// not start the server. The lifecycle runs (a fresh start, a failed build, a closed client) were
// checked by hand from the Mac and are listed in pull request #74, not run by the gate, because the
// gate's tests run inside the container without Docker.
//
// Startup: Kiro CLI v3 rebuilds its tool list on each model request. In a headless run on
// 2026-11-27 the server connected 3.8 s after the session started, after the build and the server
// wait, and Kiro's second request went out before that, so the browser tools were missing. Starting
// the MCP server first, with the build and the test server in the background, brought `initialize`
// from about 3.2 s to about 0.8 s in three warm runs from the Mac (1.6 s on the run that filled the
// npx cache).
//
// PR #74 review round 1 (owner decision 2026-11-27): the server runs in the compose service `mcp`,
// which has no network, so the browser reaches nothing but the container's own loopback, redirects
// included. The package is fetched once by the `mcp-fetch` service into a volume and started
// offline. A failed build or a stopped test server stops the MCP server, so the failure reaches Kiro.

// The lines of the compose service with this name, up to the next service or top-level key.
function serviceBlock(name: string): string {
  const lines = composeText.split('\n');
  const start = lines.indexOf(`  ${name}:`);
  expect(start).toBeGreaterThan(0);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^ {2}\S/.test(line) || /^\S/.test(line));
  return rest.slice(0, end < 0 ? rest.length : end).join('\n');
}

// The part of the script before the MCP server starts.
function beforeMcp(): string {
  const at = scriptText.indexOf('exec npx --offline -y @playwright/mcp@');
  expect(at).toBeGreaterThan(0);
  return scriptText.slice(0, at);
}

describe('compose.yaml mcp services', () => {
  it('runs the mcp service with no network and no published port', () => {
    const block = serviceBlock('mcp');
    expect(block).toMatch(/^ {4}network_mode: none$/m);
    expect(block).toMatch(/^ {4}ports: !reset \[\]$/m);
    expect(block).toMatch(/^ {4}command: \["sh", "scripts\/mcp-playwright\.sh"\]$/m);
    expect(block).toMatch(/^ {6}- mcp_npm:\/home\/node\/\.npm$/m);
  });

  it('fetches the same pinned package in mcp-fetch, into the same volume', () => {
    const block = serviceBlock('mcp-fetch');
    expect(block).toMatch(/^ {4}command: \["npx", "-y", "@playwright\/mcp@0\.0\.83", "--version"\]$/m);
    expect(block).toMatch(/^ {6}- mcp_npm:\/home\/node\/\.npm$/m);
    expect(block).not.toMatch(/network_mode/);
  });

  // A new named volume takes the owner of the image folder it mounts over. Without this folder
  // in the image it mounted root-owned and mcp-fetch failed with EACCES (2026-11-27).
  it('creates the npm cache folder for the node user in the image', () => {
    expect(composeText).toContain(
      'RUN mkdir -p /app/node_modules /home/node/.npm && chown -R node:node /app /home/node/.npm',
    );
  });

  // Round 3: the fetch is per volume, not per machine.
  it('describes the fetch as once per volume', () => {
    expect(composeText).not.toMatch(/once per machine/);
    expect(composeText).toMatch(/again whenever the mcp_npm volume is new/);
  });

  it('keeps both services out of a plain docker compose up', () => {
    expect(serviceBlock('mcp')).toMatch(/^ {4}profiles: \["mcp"\]$/m);
    expect(serviceBlock('mcp-fetch')).toMatch(/^ {4}profiles: \["mcp"\]$/m);
    expect(composeText).toMatch(/^ {2}mcp_npm:$/m);
  });
});

describe('scripts/mcp-playwright.sh startup', () => {
  it('does not wait for the test server before it starts the MCP server', () => {
    expect(beforeMcp()).not.toMatch(/\buntil\b/);
    expect(beforeMcp()).not.toContain('sleep');
  });

  it('stops the MCP server when the build fails or the test server stops', () => {
    expect(beforeMcp()).toContain('mcp_pid=$$');
    expect(beforeMcp()).toContain(
      '  npm run build >&2 || stop "the app build failed"\n' +
        '  node e2e/server.ts >&2 &\n' +
        '  wait $! || true\n' +
        '  stop "the test server stopped"\n' +
        ') </dev/null >&2 2>&1 &\n',
    );
    expect(beforeMcp()).toMatch(/kill "\$mcp_pid"/);
  });

  // Round 2: the hint must be printed, not only named in a comment, and the preflight must look
  // for the pinned version, not any cached copy.
  it('starts the cached package offline and says how to fetch it when it is missing', () => {
    expect(beforeMcp()).toMatch(/^\s*echo "mcp-playwright: @playwright\/mcp 0\.0\.83 is not fetched.*docker compose run --rm mcp-fetch/m);
    expect(beforeMcp()).toContain('grep -l \'"version": "0.0.83"\'');
    expect(scriptText).toContain('exec npx --offline -y @playwright/mcp@0.0.83 ');
  });

  it('checks that the headless shell is a regular executable file', () => {
    expect(beforeMcp()).toContain('if [ ! -f "$1" ] || [ ! -x "$1" ]; then');
  });
});

describe('ghost-check skill', () => {
  // Round 2: retry a refused connection, report the last error when retries run out, and name a
  // cause only when an error message names it. The container has its own loopback servers, so the
  // skill does not say the browser reaches nothing else.
  it('retries a refused connection and reports failures without guessing their cause', () => {
    expect(skillText).toContain('browser_wait_for');
    expect(skillText).toContain('ERR_CONNECTION_REFUSED');
    expect(skillText).toMatch(/report the last error/);
    expect(skillText).toMatch(/only if an error message names it/);
    expect(skillText).not.toMatch(/can reach no other origin/);
    expect(skillText).toMatch(/no network/);
  });

  // Kiro's delayed-start run (docs/ghost-check-run.md) found two unclear points: whether "up to
  // 12 times" counts the first navigation, and whether a refused connection is a tool error to
  // report or the retry case.
  it('counts the retries exactly and names the refused connection as the retry case', () => {
    expect(skillText).toMatch(/navigate again, up to 12 more times \(13 navigations in all\)/);
    expect(skillText).toMatch(/Any other error from a browser tool/);
    // PR #75 Codex round 1: the retry sentence must name the refused connection itself.
    expect(skillText).toContain('fail with `net::ERR_CONNECTION_REFUSED`. That error is the retry case: call `browser_wait_for`');
  });

  // Round 3: a tool that does not answer is not proof the server closed. Report the last tool
  // error, and say the server closed only when the client reports a disconnect.
  it('reports the last tool error and keeps "closed" for an explicit disconnect', () => {
    expect(skillText).toMatch(/report the last tool error as shown/);
    expect(skillText).toMatch(/only if the error says the MCP server disconnected or closed/);
    expect(skillText).not.toMatch(/If the browser tools stop answering, report that the MCP server has closed/);
  });

  it('reports a sample with no rules, and a held rule, as shown', () => {
    expect(skillText).toMatch(/no "Check rules" button/);
    expect(skillText).toMatch(/A held rule shows no/);
  });

  it('says the agent changes no file, not that nothing is written', () => {
    expect(skillText).toMatch(/rebuilds `dist\/`/);
  });
});
