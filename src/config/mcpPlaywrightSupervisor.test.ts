import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// PR #74 review rounds 2 and 3: a process-level check of scripts/mcp-playwright.sh. It runs the
// real script with sh (dash in the dev image) and puts stand-ins for npm, node and npx first on
// PATH, so no app build, test server or browser runs. The stand-ins:
//   npm  prints "BUILD OUT" on stdout, waits until the file STUB_BUILD_GATE exists, prints
//        "BUILD DONE" on stderr, then exits STUB_BUILD_EXIT.
//   node prints "SERVER UP" on stdout, waits until the file STUB_SERVER_GATE exists, then exits.
//   npx  exits 3 unless the --executable-path it got is an executable file, prints its
//        arguments on stderr, then becomes cat, echoing stdin to stdout as a stand-in MCP server
//        that exits 0 when stdin closes.
// The tests wait on what they observe (a line on a stream, the process exit), not on timers; the
// test runner's timeout is the only clock. The package cache and the browser folder are temporary
// folders, named through npm_config_cache and PLAYWRIGHT_BROWSERS_PATH, which npm and Playwright
// also read. Docker, the container and its removal are not covered here; pull request #74 lists
// those checks, run by hand from the Mac.

type Stubs = { env: Record<string, string>; buildGate: string; serverGate: string; shell: string };

const roots: string[] = [];
const groups: number[] = [];

function killGroup(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // The group has already exited.
  }
}

afterEach(() => {
  for (const pid of groups.splice(0)) killGroup(pid);
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function stub(dir: string, name: string, body: string): string {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

function setUp(options: { cachedVersion?: string } = {}): Stubs {
  const root = mkdtempSync(join(tmpdir(), 'mcp-supervisor-'));
  roots.push(root);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const buildGate = join(root, 'build-gate');
  const serverGate = join(root, 'server-gate');
  stub(
    bin,
    'npm',
    'echo "BUILD OUT"; while [ ! -e "$STUB_BUILD_GATE" ]; do sleep 0.05; done; echo "BUILD DONE" >&2; exit "${STUB_BUILD_EXIT:-0}"',
  );
  stub(bin, 'node', 'echo "SERVER UP"; while [ ! -e "$STUB_SERVER_GATE" ]; do sleep 0.05; done; echo "SERVER EXIT" >&2; exit 1');
  stub(
    bin,
    'npx',
    [
      'path=',
      'prev=',
      'for arg in "$@"; do [ "$prev" = "--executable-path" ] && path=$arg; prev=$arg; done',
      'if [ ! -f "$path" ] || [ ! -x "$path" ]; then echo "NPX bad executable path: $path" >&2; exit 3; fi',
      'echo "NPX $*" >&2',
      'exec cat',
    ].join('\n'),
  );

  const cache = join(root, 'npm');
  if (options.cachedVersion !== undefined) {
    const pkg = join(cache, '_npx', 'abc123', 'node_modules', '@playwright', 'mcp');
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, 'package.json'), `{\n  "name": "@playwright/mcp",\n  "version": "${options.cachedVersion}"\n}\n`);
  }

  const browsers = join(root, 'browsers');
  const shellDir = join(browsers, 'chromium_headless_shell-1248', 'chrome-headless-shell-linux-arm64');
  mkdirSync(shellDir, { recursive: true });
  const shell = stub(shellDir, 'chrome-headless-shell', 'exit 0');

  return {
    env: {
      PATH: `${bin}:${process.env['PATH'] ?? '/usr/bin:/bin'}`,
      HOME: root,
      npm_config_cache: cache,
      PLAYWRIGHT_BROWSERS_PATH: browsers,
      STUB_BUILD_GATE: buildGate,
      STUB_SERVER_GATE: serverGate,
    },
    buildGate,
    serverGate,
    shell,
  };
}

// A running launcher. `exited` resolves with the launcher's own exit; then the rest of its process
// group (the background build or server stand-in) is killed, so `closed` can resolve once every
// holder of stdout and stderr is gone, and the streams are complete.
class Launcher {
  stdout = '';
  stderr = '';
  readonly exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  readonly closed: Promise<void>;
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiters: { test: () => boolean; resolve: () => void }[] = [];

  constructor(env: Record<string, string>) {
    this.child = spawn('sh', ['scripts/mcp-playwright.sh'], { env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const pid = this.child.pid;
    if (pid !== undefined) groups.push(pid);
    this.child.stdout.on('data', (chunk: Buffer) => {
      this.stdout += chunk.toString();
      this.check();
    });
    this.child.stderr.on('data', (chunk: Buffer) => {
      this.stderr += chunk.toString();
      this.check();
    });
    this.exited = new Promise((resolve) => {
      this.child.on('exit', (code, signal) => {
        if (pid !== undefined) killGroup(pid);
        resolve({ code, signal });
      });
    });
    this.closed = new Promise((resolve) => this.child.on('close', () => resolve()));
  }

  write(text: string): void {
    this.child.stdin.write(text);
  }

  endInput(): void {
    this.child.stdin.end();
  }

  // Resolves when the predicate holds on the output seen so far.
  until(test: () => boolean): Promise<void> {
    if (test()) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push({ test, resolve }));
  }

  private check(): void {
    for (const waiter of this.waiters.splice(0)) {
      if (waiter.test()) waiter.resolve();
      else this.waiters.push(waiter);
    }
  }
}

async function finish(launcher: Launcher): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  const result = await launcher.exited;
  await launcher.closed;
  return result;
}

describe('scripts/mcp-playwright.sh as a process', () => {
  it('refuses to start, with the fetch instruction, when the package is not fetched', async () => {
    const launcher = new Launcher(setUp().env);
    const result = await finish(launcher);
    expect(result.code).toBe(1);
    expect(launcher.stdout).toBe('');
    expect(launcher.stderr).toContain('docker compose run --rm mcp-fetch');
    expect(launcher.stderr).not.toContain('NPX');
  });

  it('refuses to start when only another version is cached', async () => {
    const launcher = new Launcher(setUp({ cachedVersion: '0.0.70' }).env);
    const result = await finish(launcher);
    expect(result.code).toBe(1);
    expect(launcher.stderr).toContain('docker compose run --rm mcp-fetch');
    expect(launcher.stderr).not.toContain('NPX');
  });

  it('answers before the build ends, keeps stdout for MCP only, and exits 0 when stdin closes', async () => {
    const stubs = setUp({ cachedVersion: '0.0.83' });
    const launcher = new Launcher(stubs.env);
    launcher.write('ping\n');
    await launcher.until(() => launcher.stdout.includes('ping\n') && launcher.stderr.includes('BUILD OUT'));
    // The build is still held at its gate, so the answer came first.
    expect(launcher.stderr).not.toContain('BUILD DONE');
    writeFileSync(stubs.buildGate, '');
    await launcher.until(() => launcher.stderr.includes('SERVER UP'));
    launcher.endInput();
    const result = await finish(launcher);
    expect(result).toEqual({ code: 0, signal: null });
    expect(launcher.stdout).toBe('ping\n');
    expect(launcher.stderr).toMatch(/NPX --offline -y @playwright\/mcp@0\.0\.83 /);
    expect(launcher.stderr).toContain(`--executable-path ${stubs.shell} `);
    expect(launcher.stderr).toContain('--allowed-origins http://127.0.0.1:4173');
  });

  it('stops the MCP server when the build fails', async () => {
    const stubs = setUp({ cachedVersion: '0.0.83' });
    const launcher = new Launcher({ ...stubs.env, STUB_BUILD_EXIT: '1' });
    await launcher.until(() => launcher.stderr.includes('NPX'));
    writeFileSync(stubs.buildGate, '');
    const result = await finish(launcher);
    expect(result.signal ?? result.code).not.toBe(0);
    expect(launcher.stdout).toBe('');
    expect(launcher.stderr).toContain('mcp-playwright: the app build failed, so the MCP server is stopping');
    expect(launcher.stderr).not.toContain('SERVER UP');
  });

  it('stops the MCP server when the test server exits', async () => {
    const stubs = setUp({ cachedVersion: '0.0.83' });
    writeFileSync(stubs.buildGate, '');
    const launcher = new Launcher(stubs.env);
    await launcher.until(() => launcher.stderr.includes('SERVER UP') && launcher.stderr.includes('NPX'));
    writeFileSync(stubs.serverGate, '');
    const result = await finish(launcher);
    expect(result.signal ?? result.code).not.toBe(0);
    expect(launcher.stdout).toBe('');
    expect(launcher.stderr).toContain('mcp-playwright: the test server stopped, so the MCP server is stopping');
  });

  it('refuses a headless shell path that is a directory', async () => {
    const stubs = setUp({ cachedVersion: '0.0.83' });
    rmSync(stubs.shell);
    mkdirSync(stubs.shell);
    const launcher = new Launcher(stubs.env);
    const result = await finish(launcher);
    expect(result.code).toBe(1);
    expect(launcher.stderr).toContain('no executable headless shell found');
    expect(launcher.stderr).not.toContain('NPX');
  });
});
