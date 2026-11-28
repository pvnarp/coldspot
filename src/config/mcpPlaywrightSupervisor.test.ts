import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// PR #74 review round 2: a process-level check of scripts/mcp-playwright.sh. It runs the real
// script with sh (dash in the dev image) and puts stand-ins for npm, node and npx first on PATH, so
// no app build, test server or browser runs. The stand-ins:
//   npm  prints "BUILD OUT" on stdout, waits STUB_BUILD_SECONDS, then exits STUB_BUILD_EXIT.
//   node prints "SERVER UP", waits STUB_SERVER_SECONDS, then exits.
//   npx  prints its arguments on stderr, then becomes cat, echoing stdin to stdout as a stand-in
//        MCP server that ends when stdin closes.
// The package cache and the browser folder are temporary folders, named through npm_config_cache
// and PLAYWRIGHT_BROWSERS_PATH, which npm and Playwright also read. Docker, the container and its
// removal are not covered here; pull request #74 lists those checks, run by hand from the Mac.

type Run = { code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string };

const roots: string[] = [];
const groups: number[] = [];

afterEach(() => {
  for (const pid of groups.splice(0)) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // The group has already exited.
    }
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function stub(dir: string, name: string, body: string): void {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
}

function setUp(options: { cachedVersion?: string } = {}): Record<string, string> {
  const root = mkdtempSync(join(tmpdir(), 'mcp-supervisor-'));
  roots.push(root);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  stub(bin, 'npm', 'echo "BUILD OUT"; sleep "${STUB_BUILD_SECONDS:-0}"; echo "BUILD DONE" >&2; exit "${STUB_BUILD_EXIT:-0}"');
  stub(bin, 'node', 'echo "SERVER UP"; sleep "${STUB_SERVER_SECONDS:-30}"; echo "SERVER EXIT" >&2; exit 1');
  stub(bin, 'npx', 'echo "NPX $*" >&2; exec cat');

  const cache = join(root, 'npm');
  if (options.cachedVersion !== undefined) {
    const pkg = join(cache, '_npx', 'abc123', 'node_modules', '@playwright', 'mcp');
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, 'package.json'), `{\n  "name": "@playwright/mcp",\n  "version": "${options.cachedVersion}"\n}\n`);
  }

  const browsers = join(root, 'browsers');
  const shellDir = join(browsers, 'chromium_headless_shell-1248', 'chrome-headless-shell-linux-arm64');
  mkdirSync(shellDir, { recursive: true });
  stub(shellDir, 'chrome-headless-shell', 'exit 0');

  return {
    PATH: `${bin}:${process.env['PATH'] ?? '/usr/bin:/bin'}`,
    HOME: root,
    npm_config_cache: cache,
    PLAYWRIGHT_BROWSERS_PATH: browsers,
  };
}

// Starts the script, writes `input` to its stdin after `writeAfterMs`, closes stdin after
// `closeAfterMs` (or never), and resolves when the script's own process exits.
function runScript(
  env: Record<string, string>,
  options: { input?: string; writeAfterMs?: number; closeAfterMs?: number; timeoutMs?: number } = {},
): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn('sh', ['scripts/mcp-playwright.sh'], { env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    if (child.pid !== undefined) groups.push(child.pid);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    if (options.input !== undefined) {
      setTimeout(() => child.stdin.write(options.input), options.writeAfterMs ?? 0);
    }
    if (options.closeAfterMs !== undefined) setTimeout(() => child.stdin.end(), options.closeAfterMs);
    const timer = setTimeout(() => reject(new Error(`still running; stderr so far:\n${stderr}`)), options.timeoutMs ?? 8000);
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      // Let the last output arrive.
      setTimeout(() => resolve({ code, signal, stdout, stderr }), 100);
    });
  });
}

describe('scripts/mcp-playwright.sh as a process', () => {
  it('refuses to start, with the fetch instruction, when the package is not fetched', async () => {
    const run = await runScript(setUp());
    expect(run.code).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('docker compose run --rm mcp-fetch');
    expect(run.stderr).not.toContain('NPX');
  });

  it('refuses to start when only another version is cached', async () => {
    const run = await runScript(setUp({ cachedVersion: '0.0.70' }));
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('docker compose run --rm mcp-fetch');
    expect(run.stderr).not.toContain('NPX');
  });

  it('starts the pinned package offline before the build ends, with only MCP traffic on stdout', async () => {
    const env = { ...setUp({ cachedVersion: '0.0.83' }), STUB_BUILD_SECONDS: '2' };
    const run = await runScript(env, { input: 'ping\n', writeAfterMs: 300, closeAfterMs: 800 });
    expect(run.stdout).toBe('ping\n');
    expect(run.stderr).toContain('BUILD OUT');
    expect(run.stderr).toMatch(/NPX --offline -y @playwright\/mcp@0\.0\.83 /);
    expect(run.stderr).toContain('--allowed-origins http://127.0.0.1:4173');
    // The echo came back and stdin closed before the two-second build finished.
    expect(run.stderr).not.toContain('BUILD DONE');
  });

  it('stops the MCP server when the build fails', async () => {
    const env = { ...setUp({ cachedVersion: '0.0.83' }), STUB_BUILD_SECONDS: '1', STUB_BUILD_EXIT: '1' };
    const run = await runScript(env);
    expect(run.signal ?? run.code).not.toBe(0);
    expect(run.stderr).toContain('mcp-playwright: the app build failed, so the MCP server is stopping');
    expect(run.stderr).not.toContain('SERVER UP');
  });

  it('stops the MCP server when the test server exits', async () => {
    const env = { ...setUp({ cachedVersion: '0.0.83' }), STUB_SERVER_SECONDS: '1' };
    const run = await runScript(env);
    expect(run.signal ?? run.code).not.toBe(0);
    expect(run.stderr).toContain('SERVER UP');
    expect(run.stderr).toContain('mcp-playwright: the test server stopped, so the MCP server is stopping');
  });

  it('refuses a headless shell path that is a directory', async () => {
    const env = setUp({ cachedVersion: '0.0.83' });
    const shell = join(
      env['PLAYWRIGHT_BROWSERS_PATH'] ?? '',
      'chromium_headless_shell-1248',
      'chrome-headless-shell-linux-arm64',
      'chrome-headless-shell',
    );
    rmSync(shell);
    mkdirSync(shell);
    const run = await runScript(env);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('no executable headless shell found');
  });
});
