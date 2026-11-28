// Tests for scripts/kiro-premerge-review.sh (IAC-517).
// The script runs for real under bash. Stand-in `git` and `kiro-cli` scripts sit first on PATH in
// a temporary folder, so no real git or Kiro CLI runs. Limits: this checks the script's control
// flow and the arguments it passes. It cannot show how the real Kiro CLI behaves.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve(__dirname, 'kiro-premerge-review.sh');

// Stand-in git: answers only the read-only commands the script uses. Anything else exits 99.
const GIT_STUB = `#!/bin/bash
echo "$*" >> "$STUB_DIR/git.log"
case "$1" in
  symbolic-ref) [ -n "$STUB_BRANCH" ] && echo "$STUB_BRANCH" && exit 0; exit 1 ;;
  status) [ -n "$STUB_DIRTY" ] && echo "?? file.txt"; exit 0 ;;
  rev-list) echo "\${STUB_AHEAD-2}"; exit 0 ;;
  rev-parse) echo "abc1234"; exit 0 ;;
  *) exit 99 ;;
esac
`;

// Stand-in kiro-cli: logs its arguments, picks the pass from the prompt and prints scripted text.
const KIRO_STUB = `#!/bin/bash
echo "called" >> "$STUB_DIR/kiro.log"
printf '%s\\n' "$*" >> "$STUB_DIR/kiro.args"
prompt="\${@: -1}"
case "$prompt" in
  "REQUIREMENTS ANALYSIS"*) pass=REQ; out=$STUB_REQ_OUT ;;
  *) pass=REV; out=$STUB_REV_OUT ;;
esac
[ "$STUB_FAIL_PASS" = "$pass" ] && { echo "boom" >&2; exit 7; }
printf '%b' "$out"
`;

let dir: string;
let outDir: string;

function run(args: string[], env: Record<string, string> = {}, withKiro = true) {
  const bin = join(dir, 'bin');
  if (!withKiro) rmSync(join(bin, 'kiro-cli'), { force: true });
  const result = spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      HOME: dir,
      TMPDIR: dir,
      STUB_DIR: dir,
      STUB_BRANCH: 'kiro-feature/x',
      STUB_REQ_OUT: 'req findings\\nVERDICT: PASS\\n',
      STUB_REV_OUT: 'review findings\\nVERDICT: PASS\\n',
      KIRO_REVIEW_DIR: outDir,
      ...env,
    },
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function kiroCalls(): number {
  const log = join(dir, 'kiro.log');
  return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'premerge-'));
  outDir = join(dir, 'reviews');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), GIT_STUB);
  writeFileSync(join(bin, 'kiro-cli'), KIRO_STUB);
  chmodSync(join(bin, 'git'), 0o755);
  chmodSync(join(bin, 'kiro-cli'), 0o755);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('kiro-premerge-review.sh refusals (exit 2, no kiro-cli call)', () => {
  it('refuses a Linear id that does not look like IAC-123', () => {
    for (const id of ['iac-1', 'IAC-', 'IAC-12a', 'ABC-123', 'IAC-1 2']) {
      const r = run([id]);
      expect(r.code, id).toBe(2);
      expect(r.stderr).toContain('IAC-123');
    }
    expect(kiroCalls()).toBe(0);
  });

  it('refuses a missing id and more than two arguments', () => {
    expect(run([]).code).toBe(2);
    expect(run(['IAC-1', 'a', 'b']).code).toBe(2);
    expect(kiroCalls()).toBe(0);
  });

  it('refuses on main', () => {
    const r = run(['IAC-517'], { STUB_BRANCH: 'main' });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('main');
    expect(kiroCalls()).toBe(0);
  });

  it('refuses a detached HEAD', () => {
    const r = run(['IAC-517'], { STUB_BRANCH: '' });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('detached');
    expect(kiroCalls()).toBe(0);
  });

  it('refuses uncommitted or untracked changes', () => {
    const r = run(['IAC-517'], { STUB_DIRTY: '1' });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('uncommitted');
    expect(kiroCalls()).toBe(0);
  });

  it('refuses when kiro-cli is not on PATH', () => {
    const r = run(['IAC-517'], {}, false);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('kiro-cli');
    expect(kiroCalls()).toBe(0);
  });

  it('refuses a branch with no commits ahead of main', () => {
    const r = run(['IAC-517'], { STUB_AHEAD: '0' });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('no commits ahead');
    expect(kiroCalls()).toBe(0);
  });
});

describe('kiro-premerge-review.sh runs', () => {
  it('exits 0 and writes both files when both passes end with VERDICT: PASS', () => {
    const r = run(['IAC-517', 'rules-check 28.1']);
    expect(r.code).toBe(0);
    const req = join(outDir, 'kiro-feature-x-abc1234-requirements.md');
    const rev = join(outDir, 'kiro-feature-x-abc1234-review.md');
    expect(readdirSync(outDir).sort()).toEqual([
      'kiro-feature-x-abc1234-requirements.md',
      'kiro-feature-x-abc1234-review.md',
    ]);
    expect(readFileSync(req, 'utf8')).toContain('req findings');
    expect(readFileSync(rev, 'utf8')).toContain('review findings');
    expect(r.stdout).toContain(req);
    expect(r.stdout).toContain(rev);
    expect(r.stdout).toContain('requirements verdict: PASS');
    expect(r.stdout).toContain('review verdict:       PASS');
    expect(kiroCalls()).toBe(2);
  });

  it('exits 1 when one pass ends with VERDICT: NEEDS_CHANGES', () => {
    const r = run(['IAC-517'], { STUB_REV_OUT: '1. a finding\\nVERDICT: NEEDS_CHANGES\\n' });
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('review verdict:       NEEDS_CHANGES');
    expect(r.stdout).toContain('requirements verdict: PASS');
  });

  it('exits 3 and names the pass when the verdict line is missing', () => {
    const r = run(['IAC-517'], { STUB_REQ_OUT: 'no verdict here\\n' });
    expect(r.code).toBe(3);
    expect(r.stderr).toContain('requirements pass has no valid verdict line');
  });

  it('exits 3 when the verdict line is malformed or not last', () => {
    const notLast = run(['IAC-517'], { STUB_REV_OUT: 'VERDICT: PASS\\nthanks\\n' });
    expect(notLast.code).toBe(3);
    expect(notLast.stderr).toContain('review pass');
    const extra = run(['IAC-517'], { STUB_REV_OUT: 'VERDICT: PASS.\\n' });
    expect(extra.code).toBe(3);
  });

  it('exits 3 and names the pass when kiro-cli exits non-zero', () => {
    const r = run(['IAC-517'], { STUB_FAIL_PASS: 'REV' });
    expect(r.code).toBe(3);
    expect(r.stderr).toContain('the review pass failed');
    const r2 = run(['IAC-517'], { STUB_FAIL_PASS: 'REQ' });
    expect(r2.code).toBe(3);
    expect(r2.stderr).toContain('the requirements pass failed');
  });

  it('passes the reviewer agent and --no-interactive to kiro-cli, with no trust-all flag', () => {
    run(['IAC-517', 'rules-check 28.1']);
    const lines = readFileSync(join(dir, 'kiro.args'), 'utf8').trim().split('\n');
    expect(lines.length).toBe(2);
    for (const line of lines) {
      expect(line.startsWith('chat --v3 --no-interactive --agent reviewer ')).toBe(true);
      expect(line).not.toContain('--trust-all-tools');
    }
  });

  it('puts the Linear id, spec task, branch, short sha and verdict rule in both prompts', () => {
    run(['IAC-517', 'rules-check 28.1']);
    const lines = readFileSync(join(dir, 'kiro.args'), 'utf8').trim().split('\n');
    expect(lines[0]).toContain('REQUIREMENTS ANALYSIS');
    expect(lines[1]).toContain('BRANCH REVIEW');
    for (const line of lines) {
      expect(line).toContain('IAC-517');
      expect(line).toContain('rules-check 28.1');
      expect(line).toContain('kiro-feature/x');
      expect(line).toContain('abc1234');
      expect(line).toContain('VERDICT: PASS');
      expect(line).toContain('VERDICT: NEEDS_CHANGES');
      expect(line).toContain('git diff main...HEAD');
    }
  });

  it('works without a spec task and says so in the prompts', () => {
    const r = run(['IAC-517']);
    expect(r.code).toBe(0);
    const lines = readFileSync(join(dir, 'kiro.args'), 'utf8').trim().split('\n');
    expect(lines[0]).toContain('no spec task');
    expect(lines[0]).toContain('commit subjects');
  });

  it('runs only read-only git commands', () => {
    run(['IAC-517']);
    const verbs = readFileSync(join(dir, 'git.log'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => l.split(' ')[0]);
    for (const v of verbs) expect(['symbolic-ref', 'status', 'rev-list', 'rev-parse']).toContain(v);
  });
});
