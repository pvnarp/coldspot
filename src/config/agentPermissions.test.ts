import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// IAC-715, PR #88 review round 1. Pins what each Kiro custom agent may do: the builder can't ship
// and the shipper can't build.
//
// How the rules are judged: `decide` below is a model of Kiro CLI V3's permission evaluation,
// written from the Kiro docs (kiro.dev/docs/permissions and the CLI V3 migration guide), not
// Kiro's own code. Deny wins over allow whatever the rule order. A rule matches a subject when one
// `match` pattern matches it and no `exclude` pattern does. Shell patterns are globs where `*` is
// any run of characters and the whole command must match. Path patterns treat `**` as any run of
// characters, `*` as a run with no `/`, and a pattern with no wildcard also matches every path
// under it. Limits: paths are judged relative to the repo root, the real Kiro evaluator was not
// run here, and git config set outside a command (for example in .git/config) is not seen.

const ROOT = process.cwd();

type Effect = 'allow' | 'deny' | 'ask' | 'evaluate';

interface Rule {
  capability: string;
  match?: string[];
  exclude?: string[];
  effect: Effect;
}

interface Agent {
  name: string;
  tools: string[];
  permissions: { rules: Rule[] };
}

function loadAgent(name: string): Agent {
  return JSON.parse(readFileSync(join(ROOT, '.kiro/agents', `${name}.json`), 'utf8')) as Agent;
}

function readText(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

function escape(text: string): string {
  return text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

function shellGlob(pattern: string): RegExp {
  return new RegExp(`^${pattern.split('*').map(escape).join('.*')}$`, 's');
}

function pathMatches(pattern: string, path: string): boolean {
  if (!pattern.includes('*')) return path === pattern || path.startsWith(`${pattern}/`);
  // Seen live on 2026-12-02 (IAC-715): Kiro matched the deny `.kiro-pr-body.tmp.md/**` against the
  // bare path `.kiro-pr-body.tmp.md`, so a pattern ending in `/**` also matches the path before it.
  if (pattern.endsWith('/**') && path === pattern.slice(0, -3)) return true;
  const source = pattern
    .split('**')
    .map((part) => part.split('*').map(escape).join('[^/]*'))
    .join('.*');
  return new RegExp(`^${source}$`, 's').test(path);
}

function matches(capability: string, pattern: string, subject: string): boolean {
  return capability === 'fs_write' ? pathMatches(pattern, subject) : shellGlob(pattern).test(subject);
}

function ruleApplies(rule: Rule, subject: string): boolean {
  const hit = rule.match === undefined || rule.match.some((p) => matches(rule.capability, p, subject));
  const excluded = (rule.exclude ?? []).some((p) => matches(rule.capability, p, subject));
  return hit && !excluded;
}

function isCatchAll(rule: Rule): boolean {
  return rule.match !== undefined && rule.match.length === 1 && rule.match[0] === '*';
}

type Decision = 'allow' | 'deny' | 'ask' | 'none';

function decide(agent: Agent, capability: string, subject: string, rules: Rule[] = agent.permissions.rules): Decision {
  const effects = rules.filter((r) => r.capability === capability && ruleApplies(r, subject)).map((r) => r.effect);
  if (effects.includes('deny')) return 'deny';
  if (effects.includes('ask')) return 'ask';
  if (effects.includes('allow')) return 'allow';
  return 'none';
}

// Denied by a rule of its own, not only because the command falls outside the allow list.
function deniedBySpecificRule(agent: Agent, command: string): boolean {
  const specific = agent.permissions.rules.filter((r) => !(r.capability === 'shell' && isCatchAll(r)));
  return decide(agent, 'shell', command, specific) === 'deny';
}

// AGENTS.md rule N, from "N. " at the start of a line to the next numbered rule, with white space
// joined so a hard-wrapped sentence reads as one line.
function agentsRule(n: number): string {
  const text = readText('AGENTS.md');
  const start = text.indexOf(`\n${n}. `);
  const end = text.indexOf(`\n${n + 1}. `, start + 1);
  if (start < 0 || end < 0) throw new Error(`AGENTS.md has no rule ${n}`);
  return text.slice(start, end).replace(/\s+/g, ' ');
}

function normalized(path: string): string {
  return readText(path).replace(/\s+/g, ' ');
}

const shipper = loadAgent('shipper');
const coldspot = loadAgent('coldspot');
const reviewer = loadAgent('reviewer');

// The git forms the PR flow needs (finding 1), one concrete command each.
const SHIPPER_ALLOWED = [
  'git status',
  'git status --short',
  'git diff',
  'git diff --stat',
  'git log --oneline -3',
  'git show --stat ffe5160',
  'git fetch origin',
  'git switch main',
  'git switch iac-715-shipper-agent',
  'git switch --create iac-716-next origin/main',
  'git add AGENTS.md',
  'git add .kiro/agents/shipper.json',
  'git commit -m "Add a shipper agent that can\'t write code (IAC-715)"',
  'git push origin iac-715-shipper-agent',
  'git push -u origin iac-715-shipper-agent',
  'git merge main',
  'git merge origin/main',
  'git pull origin main',
  'git rev-parse --short HEAD',
  'git branch --show-current',
  'gh pr create --base main --title "Add x (IAC-715)" --body-file .kiro-pr-body.tmp.md',
  'gh pr merge 88 --squash --delete-branch',
  'bash local-ci/gate.sh quick',
];

// Git commands that rewrite tracked files or history (finding 1).
const SHIPPER_REWRITES = [
  'git restore AGENTS.md',
  'git restore --source=snapshot -- src/app/App.tsx',
  'git checkout snapshot/spec3-overnight -- src/app/App.tsx',
  'git checkout main',
  'git apply fix.patch',
  'git am fix.patch',
  'git stash',
  'git stash pop',
  'git reset --hard origin/main',
  'git clean -fdx',
  'git cherry-pick abc123',
  'git revert abc123',
  'git rebase main',
  'git rm AGENTS.md',
  'git mv AGENTS.md OTHER.md',
];

// Git commands that can start another program (finding 2).
const SHIPPER_LAUNCHERS = [
  'git -c core.pager=sh log',
  'git -c core.editor=sh commit',
  'git --config-env=core.pager=X log',
  'git log --config core.pager=sh',
  'git status --open-files-in-pager=sh',
  'git fetch origin --upload-pack=sh',
  'git push origin iac-1 --receive-pack=sh',
  'git push origin iac-1 --exec=sh',
  'GIT_PAGER=sh git log',
  'GIT_EXTERNAL_DIFF=sh git diff',
  'git grep -O sh needle',
  'git difftool main',
];

describe('shipper agent: git allow list (finding 1)', () => {
  it.each(SHIPPER_ALLOWED)('allows %s', (command) => {
    expect(decide(shipper, 'shell', command)).toBe('allow');
  });

  it.each(SHIPPER_REWRITES)('denies %s, which rewrites tracked files or history', (command) => {
    expect(decide(shipper, 'shell', command)).toBe('deny');
  });

  it('has no rule that allows every git command', () => {
    const broad = shipper.permissions.rules.filter(
      (r) => r.capability === 'shell' && r.effect === 'allow' && (r.match ?? []).some((p) => p === 'git *' || p === 'git'),
    );
    expect(broad).toEqual([]);
  });

  it.each([
    'git push --force origin iac-1',
    'git push -f origin iac-1',
    'git push origin iac-1 --force',
    'git push origin +iac-1',
    'git push origin iac-1:main',
    'git push origin iac-1 --delete',
    'git commit --amend',
    'git commit --no-verify -m x',
    'git commit -a -m x',
    'git add -A',
    'git add .',
    'git add --all',
    'git switch iac-1 --discard-changes',
    'git diff --output=AGENTS.md',
    'git merge main --no-verify',
  ])('denies %s, a git form outside the PR flow', (command) => {
    expect(decide(shipper, 'shell', command)).toBe('deny');
  });
});

describe('shipper agent: no other program (finding 2)', () => {
  it.each(SHIPPER_LAUNCHERS)('denies %s by a rule of its own', (command) => {
    expect(deniedBySpecificRule(shipper, command)).toBe(true);
    expect(decide(shipper, 'shell', command)).toBe('deny');
  });

  it.each([
    'docker compose run --rm dev npm test',
    'npm test',
    'node -e 1',
    'python3 -c 1',
    'bash scripts/test-hooks.sh',
    'bash local-ci/gate.sh',
    'codex exec -s read-only review',
    'git status > out.txt',
    'git log | sh',
    'git status; rm -rf src',
  ])('denies %s', (command) => {
    expect(decide(shipper, 'shell', command)).toBe('deny');
  });
});

describe('shipper agent: one file to write (finding 3)', () => {
  // IAC-715, after the live refusal of 2026-12-02: with every fs_write rule of the agent in place,
  // the PR body file is writable and a path under it is not.
  it('with every fs_write rule in place, may write .kiro-pr-body.tmp.md and not .kiro-pr-body.tmp.md/x', () => {
    const fsRules = shipper.permissions.rules.filter((r) => r.capability === 'fs_write');
    expect(fsRules.length).toBeGreaterThan(0);
    expect(decide(shipper, 'fs_write', '.kiro-pr-body.tmp.md', fsRules)).toBe('allow');
    expect(decide(shipper, 'fs_write', '.kiro-pr-body.tmp.md/x', fsRules)).toBe('deny');
  });
  it('may write .kiro-pr-body.tmp.md', () => {
    expect(decide(shipper, 'fs_write', '.kiro-pr-body.tmp.md')).toBe('allow');
  });

  it.each(['.kiro-pr-body.tmp.md/x', '.kiro-pr-body.tmp.md/a/b.ts'])('may not write %s under it', (path) => {
    expect(decide(shipper, 'fs_write', path)).toBe('deny');
  });

  it.each(['scratch.txt', 'AGENTS.md', 'src/app/App.tsx', '.kiro/agents/shipper.json', '.kiro-pr-body.tmp.md.bak'])(
    'may not write %s',
    (path) => {
      expect(decide(shipper, 'fs_write', path)).toBe('deny');
    },
  );
});

describe('the pull request body stays out of git (finding 4)', () => {
  it('.gitignore lists .kiro-pr-body.tmp.md', () => {
    const lines = readText('.gitignore').split('\n').map((line) => line.trim());
    expect(lines.some((line) => line === '.kiro-pr-body.tmp.md' || line === '/.kiro-pr-body.tmp.md')).toBe(true);
  });

  it('.gitignore still lists nothing that names .kiro', () => {
    const lines = readText('.gitignore')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'));
    for (const line of lines) expect(line.replace(/^\//, '').startsWith('.kiro/') || line === '.kiro').toBe(false);
  });
});

const CODEX_SENTENCE =
  'The Codex review is run by the maintainer in a plain terminal, outside every Kiro agent, and no Kiro agent gets a codex allow rule.';

describe('who runs the Codex review (finding 5)', () => {
  it.each([1, 5])('AGENTS.md rule %i says the maintainer runs it outside every Kiro agent', (n) => {
    expect(agentsRule(n)).toContain(CODEX_SENTENCE);
  });

  it.each(['shipper', 'coldspot', 'reviewer'])('the %s agent has no rule that allows codex', (name) => {
    const agent = loadAgent(name);
    const codexAllows = agent.permissions.rules.filter(
      (r) => r.effect === 'allow' && (r.match ?? []).some((p) => p.toLowerCase().includes('codex')),
    );
    expect(codexAllows).toEqual([]);
    expect(decide(agent, 'shell', 'codex exec -s read-only review')).not.toBe('allow');
  });
});

const ROLE_SENTENCES = [
  'The `coldspot` agent writes code, tests, specs and docs and runs commands only through `docker compose run --rm dev <command>`.',
  'The `reviewer` agent reads files and may run only the read-only host commands `git status`, `git diff`, `git show` and `git log`.',
  'The `shipper` agent runs only the allowed git forms, `gh` and `bash local-ci/gate.sh quick`, and writes only `.kiro-pr-body.tmp.md`.',
];

describe('the three agents are described the same way (finding 6)', () => {
  it.each(ROLE_SENTENCES)('AGENTS.md rule 5 says: %s', (sentence) => {
    expect(agentsRule(5)).toContain(sentence);
  });

  it.each(ROLE_SENTENCES)('.kiro/steering/tech.md says: %s', (sentence) => {
    expect(normalized('.kiro/steering/tech.md')).toContain(sentence);
  });

  it('tech.md says the container-only command form is how the coldspot agent runs commands', () => {
    expect(normalized('.kiro/steering/tech.md')).toContain('**How the coldspot agent runs commands.**');
  });

  it('the coldspot agent runs only the container form', () => {
    expect(coldspot.tools).not.toContain('@linear');
    expect(decide(coldspot, 'shell', 'docker compose run --rm dev npm test')).toBe('allow');
    for (const command of ['git status', 'gh pr list', 'bash local-ci/gate.sh quick', 'npm test']) {
      expect(decide(coldspot, 'shell', command)).toBe('deny');
    }
  });

  it('the reviewer agent has no write tool and runs only read-only git', () => {
    expect(reviewer.tools).not.toContain('write');
    for (const command of ['git status', 'git diff main...HEAD', 'git show HEAD', 'git log --oneline']) {
      expect(decide(reviewer, 'shell', command)).toBe('allow');
    }
    for (const command of ['git commit -m x', 'git push origin main', 'gh pr list', 'docker compose run --rm dev npm test']) {
      expect(decide(reviewer, 'shell', command)).toBe('deny');
    }
  });
});

// Gap 1 of round 1: gh narrowed to the forms the PR flow uses.
const SHIPPER_GH_ALLOWED = [
  'gh pr create --base main --title "Add x (IAC-715)" --body-file .kiro-pr-body.tmp.md',
  'gh pr edit 88 --body-file .kiro-pr-body.tmp.md',
  'gh pr view 88',
  'gh pr view',
  'gh pr checks 88',
  'gh pr merge 88 --squash --delete-branch --subject "Add x (IAC-715)"',
  'gh pr list',
  'gh pr list --state open',
  'gh api repos/pvnarp/coldspot',
  "gh api repos/pvnarp/coldspot/commits/HEAD --jq '.sha, .commit.author.name, .commit.verification.verified'",
];

const SHIPPER_GH_DENIED_SPECIFIC = [
  'gh pr checkout 88',
  'gh co 88',
  'gh alias set ship "!sh"',
  'gh extension install owner/ext',
  'gh ext install owner/ext',
  'gh repo delete pvnarp/coldspot',
  'gh repo clone pvnarp/coldspot',
  'gh auth token',
  'gh auth logout',
  'gh config set editor sh',
  'gh secret set TOKEN',
  'gh workflow run ci.yml',
  'gh api repos/pvnarp/coldspot/pulls/88 -X PATCH',
  'gh api repos/pvnarp/coldspot/pulls/88 --method PATCH',
  'gh api repos/pvnarp/coldspot/pulls/88 -f title=x',
  'gh api repos/pvnarp/coldspot/pulls/88 -F title=x',
  'gh api repos/pvnarp/coldspot/pulls/88 --field title=x',
  'gh api repos/pvnarp/coldspot/pulls/88 --raw-field title=x',
  'gh api repos/pvnarp/coldspot/pulls/88 --input body.json',
  'gh pr view 88 --web',
  'gh pr create --editor',
];

describe('shipper agent: gh narrowed to the PR flow (round 2, gap 1)', () => {
  it.each(SHIPPER_GH_ALLOWED)('allows %s', (command) => {
    expect(decide(shipper, 'shell', command)).toBe('allow');
  });

  it.each(SHIPPER_GH_DENIED_SPECIFIC)('denies %s by a rule of its own', (command) => {
    expect(deniedBySpecificRule(shipper, command)).toBe(true);
    expect(decide(shipper, 'shell', command)).toBe('deny');
  });

  it.each([
    'gh api repos/other/repo',
    'gh api repos/pvnarp/coldspot-evil/contents/x',
    'gh api graphql -f query=x',
    'gh api user',
    'gh issue create',
    'gh release create v1',
    'gh gist create AGENTS.md',
    'gh run rerun 1',
  ])('denies %s, a gh form outside the PR flow', (command) => {
    expect(decide(shipper, 'shell', command)).toBe('deny');
  });

  it('has no rule that allows every gh command', () => {
    const broad = shipper.permissions.rules.filter(
      (r) => r.capability === 'shell' && r.effect === 'allow' && (r.match ?? []).some((p) => p === 'gh *' || p === 'gh'),
    );
    expect(broad).toEqual([]);
  });
});

// Gap 2 of round 1: the reviewer's read-only git cannot write a file or start a program.
describe('reviewer agent: read-only git stays read only (round 2, gap 2)', () => {
  it.each([
    'git diff --output=AGENTS.md',
    'git diff main...HEAD --output AGENTS.md',
    'git diff --ext-diff',
    'git diff --textconv main',
    'git log -p --output=x.txt',
    'git show --output=x.txt HEAD',
  ])('denies %s by a rule of its own', (command) => {
    expect(deniedBySpecificRule(reviewer, command)).toBe(true);
    expect(decide(reviewer, 'shell', command)).toBe('deny');
  });

  it.each(['git status', 'git status --short', 'git diff', 'git diff main...HEAD', 'git diff --stat', 'git log --oneline -5', 'git show --stat HEAD'])(
    'still allows %s',
    (command) => {
      expect(decide(reviewer, 'shell', command)).toBe('allow');
    },
  );
});
