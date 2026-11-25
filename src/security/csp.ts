// The one source of the Content Security Policy (design Decision 2, mechanism 1).
// The header value, the meta content value and the `_headers` file text are all
// rendered from the same Policy, so they cannot drift apart.

export type PolicyMode = 'production' | 'development';

export interface Directive {
  readonly name: string;
  readonly sources: readonly string[];
}

export type Policy = readonly Directive[];

// Directives a meta tag ignores (or the browser rejects there).
const META_IGNORED: readonly string[] = ['frame-ancestors', 'report-uri', 'sandbox'];

const PRODUCTION_POLICY: Policy = [
  { name: 'default-src', sources: ["'none'"] },
  { name: 'script-src', sources: ["'self'"] },
  { name: 'style-src', sources: ["'self'"] },
  { name: 'img-src', sources: ["'self'"] },
  { name: 'font-src', sources: ["'self'"] },
  { name: 'connect-src', sources: ["'self'"] },
  { name: 'worker-src', sources: ["'self'"] },
  { name: 'manifest-src', sources: ["'self'"] },
  { name: 'object-src', sources: ["'none'"] },
  { name: 'base-uri', sources: ["'none'"] },
  { name: 'form-action', sources: ["'none'"] },
  { name: 'frame-ancestors', sources: ["'none'"] },
];

// The port `vite dev` listens on. vite.config.ts pins it with strictPort, so the
// server stops rather than move to a port the development policy does not allow.
export const DEV_SERVER_PORT = 5173;

// Vite's hot-reload client opens its websocket at the page's own host and port.
// The dev server is opened as localhost or 127.0.0.1, so those two websocket
// addresses are the only ones allowed (owner call 2026-11-25, IAC-623); no bare
// ws: or wss: scheme source, which would allow any address.
const HOT_RELOAD_SOCKETS: readonly string[] = [
  `ws://localhost:${DEV_SERVER_PORT}`,
  `ws://127.0.0.1:${DEV_SERVER_PORT}`,
];

// The React plugin injects an inline preamble script and Vite injects inline
// styles, and HMR uses a websocket to the dev server. Nothing else is relaxed:
// frame-ancestors stays 'none', and images and workers stay 'self' (PR #36
// review round 1, should fix 1). Never asserted against the strict policy.
const DEVELOPMENT_POLICY: Policy = [
  { name: 'default-src', sources: ["'none'"] },
  { name: 'script-src', sources: ["'self'", "'unsafe-inline'"] },
  { name: 'style-src', sources: ["'self'", "'unsafe-inline'"] },
  { name: 'img-src', sources: ["'self'"] },
  { name: 'font-src', sources: ["'self'"] },
  { name: 'connect-src', sources: ["'self'", ...HOT_RELOAD_SOCKETS] },
  { name: 'worker-src', sources: ["'self'"] },
  { name: 'manifest-src', sources: ["'self'"] },
  { name: 'object-src', sources: ["'none'"] },
  { name: 'base-uri', sources: ["'none'"] },
  { name: 'form-action', sources: ["'none'"] },
  { name: 'frame-ancestors', sources: ["'none'"] },
];

export function buildPolicy(mode: PolicyMode): Policy {
  return mode === 'production' ? PRODUCTION_POLICY : DEVELOPMENT_POLICY;
}

function renderDirectives(directives: Policy): string {
  return directives.map((d) => [d.name, ...d.sources].join(' ')).join('; ');
}

export function renderHeaderValue(policy: Policy): string {
  return renderDirectives(policy);
}

export function renderMetaContent(policy: Policy): string {
  return renderDirectives(policy.filter((d) => !META_IGNORED.includes(d.name)));
}

// Exactly one rule, `/*`, with one Content-Security-Policy line. A second rule
// would make Netlify join the same header from every matching rule.
export function renderHeadersFile(policy: Policy): string {
  return `/*\n  Content-Security-Policy: ${renderHeaderValue(policy)}\n`;
}
