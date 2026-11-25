import { describe, expect, it } from 'vitest';
import {
  buildPolicy,
  DEV_SERVER_PORT,
  renderHeaderValue,
  renderHeadersFile,
  renderMetaContent,
  type Policy,
} from './csp';

const EXPECTED_PRODUCTION =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; " +
  "connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function sourcesOf(policy: Policy, name: string): readonly string[] | undefined {
  return policy.find((d) => d.name === name)?.sources;
}

// Checkers over a rendered header value, so tests can also be run on bad input.
function violations(value: string): string[] {
  const found: string[] = [];
  const tokens = value.split(/[\s;]+/).filter((t) => t.length > 0);
  if (tokens.includes('*')) found.push('wildcard');
  if (tokens.some((t) => /^https?:/i.test(t))) found.push('scheme source');
  if (tokens.includes("'unsafe-eval'")) found.push('unsafe-eval');
  if (tokens.includes("'unsafe-inline'")) found.push('unsafe-inline');
  return found;
}

describe('production policy (Decision 2)', () => {
  const policy = buildPolicy('production');
  const header = renderHeaderValue(policy);

  it('renders exactly the policy of Decision 2', () => {
    expect(header).toBe(EXPECTED_PRODUCTION);
  });

  it('has no wildcard, no http or https source, no unsafe-eval, no unsafe-inline', () => {
    expect(violations(header)).toEqual([]);
  });

  it('connect-src is exactly self and worker-src is exactly self', () => {
    expect(sourcesOf(policy, 'connect-src')).toEqual(["'self'"]);
    expect(sourcesOf(policy, 'worker-src')).toEqual(["'self'"]);
    expect(sourcesOf(policy, 'default-src')).toEqual(["'none'"]);
  });

  it('lists each directive once', () => {
    const names = policy.map((d) => d.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('violation checker (can fail)', () => {
  it('flags each forbidden form', () => {
    expect(violations("connect-src *")).toEqual(['wildcard']);
    expect(violations("connect-src https://example.test")).toEqual(['scheme source']);
    expect(violations("connect-src http:")).toEqual(['scheme source']);
    expect(violations("script-src 'self' 'unsafe-eval'")).toEqual(['unsafe-eval']);
    expect(violations("script-src 'self' 'unsafe-inline'")).toEqual(['unsafe-inline']);
  });
});

describe('meta content', () => {
  it('is the header value without frame-ancestors, report-uri and sandbox', () => {
    const meta = renderMetaContent(buildPolicy('production'));
    expect(meta).toBe(EXPECTED_PRODUCTION.replace('; frame-ancestors \'none\'', ''));
    expect(meta).not.toContain('frame-ancestors');
  });

  it('drops report-uri and sandbox when a policy has them', () => {
    const policy: Policy = [
      { name: 'default-src', sources: ["'none'"] },
      { name: 'report-uri', sources: ['/r'] },
      { name: 'sandbox', sources: [] },
      { name: 'frame-ancestors', sources: ["'none'"] },
    ];
    expect(renderMetaContent(policy)).toBe("default-src 'none'");
  });
});

describe('_headers text', () => {
  const text = renderHeadersFile(buildPolicy('production'));

  it('has exactly one path rule, /*, and one policy line equal to the header value', () => {
    expect(text).toBe(`/*\n  Content-Security-Policy: ${EXPECTED_PRODUCTION}\n`);
    const lines = text.split('\n').filter((l) => l.length > 0);
    const pathLines = lines.filter((l) => !l.startsWith(' ') && !l.startsWith('#'));
    expect(pathLines).toEqual(['/*']);
    expect(lines.filter((l) => l.includes('Content-Security-Policy:'))).toHaveLength(1);
  });

  it('is built from the same function as the header value', () => {
    const policy = buildPolicy('production');
    expect(text).toContain(renderHeaderValue(policy));
    expect(renderMetaContent(policy)).toBe(
      renderHeaderValue(policy.filter((d) => d.name !== 'frame-ancestors')),
    );
  });
});

describe('development policy', () => {
  const policy = buildPolicy('development');

  it('allows what the React plugin and HMR need and differs from production', () => {
    expect(sourcesOf(policy, 'script-src')).toContain("'unsafe-inline'");
    // Owner call 2026-11-25 (IAC-623): websockets only to the hot-reload server, which Vite opens
    // at the page's own host and port, so the earlier `toContain('ws:')` is replaced.
    expect(sourcesOf(policy, 'connect-src')).toEqual([
      "'self'",
      `ws://localhost:${DEV_SERVER_PORT}`,
      `ws://127.0.0.1:${DEV_SERVER_PORT}`,
    ]);
    expect(renderHeaderValue(policy)).not.toBe(EXPECTED_PRODUCTION);
  });

  it('allows no websocket to any other address (IAC-623)', () => {
    const tokens = renderHeaderValue(policy).split(/[\s;]+/);
    expect(tokens.filter((t) => /^wss?:$/i.test(t))).toEqual([]);
    expect(tokens.filter((t) => /^wss:/i.test(t))).toEqual([]);
    const sockets = tokens.filter((t) => /^ws:/i.test(t));
    expect(sockets.length).toBeGreaterThan(0);
    for (const s of sockets) expect(s).toMatch(new RegExp(`^ws://(localhost|127\\.0\\.0\\.1):${DEV_SERVER_PORT}$`));
    expect(DEV_SERVER_PORT).toBe(5173);
  });

  it('still has no wildcard, no http or https source and no unsafe-eval', () => {
    expect(violations(renderHeaderValue(policy)).filter((v) => v !== 'unsafe-inline')).toEqual([]);
  });
});
