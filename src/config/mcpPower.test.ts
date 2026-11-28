import { describe, expect, it } from 'vitest';
import agentText from '../../.kiro/agents/coldspot.json?raw';
import mcpText from '../../.kiro/settings/mcp.json?raw';
import pluginText from '../../powers/coldspot-ghost-check/plugin.json?raw';
import skillText from '../../powers/coldspot-ghost-check/skills/ghost-check/SKILL.md?raw';
import scriptText from '../../scripts/mcp-playwright.sh?raw';
import { isExactSemver } from './exactVersion';

// IAC-517: the Playwright MCP server config, its launcher script, the Coldspot
// power and the main agent's permission rules. These tests read the files as
// text and check their shape. They do not start the server or a browser.

function parseObject(text: string): Record<string, unknown> {
  const value: unknown = JSON.parse(text);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('expected a JSON object');
  }
  return Object.fromEntries(Object.entries(value));
}

const powerFiles = import.meta.glob<string>('../../powers/coldspot-ghost-check/**', {
  query: '?raw',
  import: 'default',
  eager: true,
});

describe('.kiro/settings/mcp.json', () => {
  const config = parseObject(mcpText);
  const servers = parseObject(JSON.stringify(config['mcpServers']));

  it('has exactly the playwright server', () => {
    expect(Object.keys(servers)).toEqual(['playwright']);
  });

  // Replaced in the PR #74 review fix (owner decision 2026-11-27): Kiro starts Docker itself, so
  // no repo script runs on the Mac outside the shell guard.
  it('starts the mcp compose service with docker, with Compose progress kept off stdout', () => {
    const server = parseObject(JSON.stringify(servers['playwright']));
    expect(server['command']).toBe('docker');
    expect(server['args']).toEqual(['compose', '--progress', 'quiet', 'run', '--rm', '-T', 'mcp']);
  });

  it('holds no env or headers', () => {
    const server = parseObject(JSON.stringify(servers['playwright']));
    expect(server).not.toHaveProperty('env');
    expect(server).not.toHaveProperty('headers');
    expect(Object.keys(config)).toEqual(['mcpServers']);
  });
});

describe('scripts/mcp-playwright.sh', () => {
  it('pins @playwright/mcp at exactly 0.0.83', () => {
    expect(scriptText).toContain('@playwright/mcp@0.0.83 ');
    expect(scriptText.match(/@playwright\/mcp@\S+/g)).toEqual(['@playwright/mcp@0.0.83']);
  });

  // Replaced in the PR #74 review fix: the script now runs inside the mcp service, which has no
  // network, and calls no docker itself.
  it('runs inside the container and calls no docker', () => {
    // Comments and the fetch hint name docker; no command line runs it.
    const commands = scriptText.split('\n').filter((line) => !/^\s*#/.test(line) && !/^\s*echo /.test(line));
    expect(commands.filter((line) => /\bdocker\b/.test(line))).toEqual([]);
    expect(scriptText.startsWith('#!/bin/sh\n')).toBe(true);
  });

  it('allows only the local test server origin', () => {
    const matches = scriptText.match(/--allowed-origins\s+"([^"]*)"/g) ?? [];
    expect(matches).toEqual(['--allowed-origins "http://127.0.0.1:4173"']);
  });

  it('runs isolated with an output folder under /tmp', () => {
    expect(scriptText).toMatch(/--isolated(\s|$)/);
    expect(scriptText).toMatch(/--output-dir \/tmp\//);
  });

  it('sends build and server output to stderr', () => {
    expect(scriptText).toContain('npm run build >&2');
    expect(scriptText).toContain('node e2e/server.ts >&2 &');
  });
});

describe('powers/coldspot-ghost-check', () => {
  const plugin = parseObject(pluginText);

  it('has every required plugin.json field', () => {
    expect(plugin['$schema']).toBe('https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
    expect(plugin['name']).toBe('coldspot-ghost-check');
    expect(plugin['license']).toBe('GPL-3.0-only');
    expect(plugin['author']).toEqual({ name: 'Pavan Aripakula' });
    expect(typeof plugin['description']).toBe('string');
    expect(String(plugin['description']).length).toBeGreaterThan(0);
  });

  it('has a semver version', () => {
    expect(isExactSemver(String(plugin['version']))).toBe(true);
    expect(plugin['version']).toBe('0.1.0');
  });

  it('has a non-empty keywords array of strings', () => {
    const keywords = plugin['keywords'];
    expect(Array.isArray(keywords)).toBe(true);
    expect((keywords as unknown[]).length).toBeGreaterThan(0);
    for (const keyword of keywords as unknown[]) expect(typeof keyword).toBe('string');
  });

  it('has no mcp.json, so the workspace server is not loaded twice', () => {
    const names = Object.keys(powerFiles);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name) => name.endsWith('/mcp.json'))).toEqual([]);
  });

  it('has a SKILL.md with name and description frontmatter', () => {
    const match = /^---\n([\s\S]*?)\n---\n/.exec(skillText);
    expect(match).not.toBeNull();
    const front = match?.[1] ?? '';
    expect(front).toMatch(/^name: \S+/m);
    expect(front).toMatch(/^description: \S.*/m);
  });
});

describe('.kiro/agents/coldspot.json', () => {
  const agent = parseObject(agentText);

  it('keeps its three permission rules unchanged', () => {
    const permissions = parseObject(JSON.stringify(agent['permissions']));
    expect(permissions['rules']).toEqual([
      { capability: 'shell', match: ['docker compose run --rm dev *'], effect: 'allow' },
      { capability: 'subagent', match: ['reviewer'], effect: 'allow' },
      { capability: 'shell', match: ['*'], exclude: ['docker compose run --rm dev *'], effect: 'deny' },
    ]);
  });

  it('uses the workspace MCP server tools', () => {
    expect(agent['includeMcpJson']).toBe(true);
    // Replaced in the PR #74 review fix: only the four tools the ghost check needs, not the whole
    // server (which includes browser_run_code_unsafe).
    const tools = agent['tools'] as unknown[];
    // Round 2: no wildcard or other MCP selector beside the four names.
    expect(tools.filter((tool) => tool === '*' || String(tool).startsWith('@'))).toEqual([
      '@playwright/browser_navigate',
      '@playwright/browser_snapshot',
      '@playwright/browser_click',
      '@playwright/browser_wait_for',
    ]);
  });

  it('includes the IDE-installed powers', () => {
    expect(agent['includePowers']).toBe(true);
  });
});
