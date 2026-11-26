// Test-only static server for the browser tests (design Decision 2 and the Testing Strategy).
//
// It serves two origins on 127.0.0.1:
//   app origin       the production build in `dist/`, with the `/*` rule of the built
//                    `dist/_headers` file applied to every response of this origin (files, worker
//                    scripts, and the 404 and 405 answers), with one deliberate exception: a
//                    successful `/__e2e/` response asked for with `?nocsp=1` has no policy headers,
//                    for the second CSP canary. The test-only harness page and probe
//                    worker are built into a cache folder and served under `/__e2e/`, never from
//                    `dist/`. The harness page is served with a meta tag naming the two worker
//                    scripts that the built app entry in `dist/` starts, so the harness runs the
//                    shipped workers and not copies from its own build (PR #61 review round 1,
//                    blocking 1).
//   external origin  stands in for any other site. It records each request it receives, so a test
//                    can show whether anything reached it. `/__hits` lists the records and
//                    `/__reset` clears them (neither is recorded).
//
// Limit: it applies one `/*` rule. It cannot reproduce how Netlify matches rules, and it was not
// run against a deployed site.
//
// Run as `node e2e/server.ts` after `npm run build`. Only erasable TypeScript is used here, because
// Node strips the types without a build step.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_PORT = 4173;
export const EXTERNAL_PORT = 4174;
export const HARNESS_PREFIX = '/__e2e/';
export const PROBE_WORKER_PATH = `${HARNESS_PREFIX}probe.worker.js`;
export const HARNESS_PAGE_PATH = `${HARNESS_PREFIX}harness.html`;
/** The meta tag of the harness page that names the shipped worker scripts, as JSON. */
export const SHIPPED_WORKERS_META = 'coldspot-shipped-workers';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const DEFAULT_DIST = join(ROOT, 'dist');
const DEFAULT_HARNESS_OUT = join(ROOT, 'node_modules', '.cache', 'coldspot-e2e');

// The headers of the `/*` rule of a `_headers` file. Throws on a file that has any other rule, no
// `/*` rule, or a header line outside a rule, because the server cannot apply those faithfully.
// Several lines with one name are joined with a comma and a space, as Netlify does.
export function parseHeadersFile(text: string): Record<string, string> {
  const headers: Record<string, string> = {};
  let current: string | null = null;
  let sawStar = false;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === '' || raw.trim().startsWith('#')) continue;
    if (/^\s/.test(raw)) {
      if (current === null) throw new Error('A header line comes before any path rule.');
      if (current !== '/*') continue;
      const colon = raw.indexOf(':');
      if (colon < 0) throw new Error('A header line has no colon.');
      const name = raw.slice(0, colon).trim().toLowerCase();
      const value = raw.slice(colon + 1).trim();
      headers[name] = name in headers ? `${headers[name]}, ${value}` : value;
    } else {
      current = raw.trim();
      if (current !== '/*') throw new Error(`The server applies only the /* rule, and the file has another rule: ${current}`);
      sawStar = true;
    }
  }
  if (!sawStar) throw new Error('The headers file has no /* rule.');
  return headers;
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

// The file for a URL path under `base`, or undefined when it escapes `base` or is not a file.
// A path that is a directory gets its index.html.
export function resolveFile(base: string, urlPath: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return undefined;
  }
  if (decoded.includes('\0')) return undefined;
  const root = resolve(base);
  const candidate = normalize(join(root, decoded));
  if (candidate !== root && !candidate.startsWith(root + sep)) return undefined;
  if (!existsSync(candidate)) return undefined;
  if (statSync(candidate).isDirectory()) {
    const index = join(candidate, 'index.html');
    return existsSync(index) ? index : undefined;
  }
  return candidate;
}

export interface ShippedWorkers {
  /** Path of the Engine_Worker script that the built app entry starts, for example `/assets/engine.worker-abc.js`. */
  readonly engine: string;
  /** Path of the Import_Worker script that the built app entry starts. */
  readonly import: string;
}

// The worker scripts that the production app starts: the module entry named by `dist/index.html`
// is read, and each worker must be named there exactly once, under `/assets/`, and exist in
// `dist/`. Throws otherwise, so a build that changes how workers are named fails loudly instead of
// letting the harness fall back to another copy.
export function shippedWorkers(distDir: string = DEFAULT_DIST): ShippedWorkers {
  const html = readFileSync(join(distDir, 'index.html'), 'utf8');
  const entries = [...html.matchAll(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/g)].map((match) => match[1] ?? '');
  if (entries.length !== 1) throw new Error(`dist/index.html names ${String(entries.length)} module scripts, expected 1.`);
  const entryPath = resolveFile(distDir, entries[0] ?? '');
  if (entryPath === undefined) throw new Error('The module script of dist/index.html is not in dist/.');
  const code = readFileSync(entryPath, 'utf8');
  const find = (kind: 'engine' | 'import'): string => {
    const names = new Set([...code.matchAll(new RegExp(`/assets/${kind}\\.worker-[A-Za-z0-9_-]+\\.js`, 'g'))].map((match) => match[0]));
    if (names.size !== 1) throw new Error(`The app entry names ${String(names.size)} ${kind} worker scripts, expected 1.`);
    const [path] = [...names];
    if (path === undefined || resolveFile(distDir, path) === undefined) throw new Error(`The ${kind} worker script is not in dist/.`);
    return path;
  };
  return { engine: find('engine'), import: find('import') };
}

function escapeAttribute(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export interface ExternalHit {
  readonly method: string;
  readonly url: string;
  readonly body: string;
}

export interface ServerOptions {
  readonly distDir?: string;
  readonly harnessOutDir?: string;
  readonly appPort?: number;
  readonly externalPort?: number;
  /** Skips the harness build, for a caller that built it already. */
  readonly skipHarnessBuild?: boolean;
}

export interface RunningServers {
  readonly appOrigin: string;
  readonly externalOrigin: string;
  close: () => Promise<void>;
}

// Builds the harness page and the probe worker. The probe worker keeps a fixed file name, so a test
// can ask for it with and without the header.
async function buildHarness(outDir: string): Promise<void> {
  const { build } = await import('vite');
  // The React plugin of the production config, so the App that a lockdown test mounts is compiled
  // as in the app build.
  const { default: react } = await import('@vitejs/plugin-react');
  await build({
    configFile: false,
    root: HERE,
    plugins: [react()],
    base: HARNESS_PREFIX,
    logLevel: 'warn',
    worker: { format: 'es' },
    build: {
      outDir,
      emptyOutDir: true,
      assetsInlineLimit: 0,
      rollupOptions: {
        input: { harness: join(HERE, 'harness.html'), 'probe.worker': join(HERE, 'probe.worker.ts') },
        output: {
          entryFileNames: (chunk: { name: string }): string =>
            chunk.name === 'probe.worker' ? 'probe.worker.js' : 'assets/[name]-[hash].js',
        },
      },
    },
  });
}

function listen(server: Server, port: number): Promise<void> {
  return new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', fail);
      done();
    });
  });
}

function stop(server: Server): Promise<void> {
  return new Promise<void>((done) => {
    server.close(() => {
      done();
    });
    server.closeAllConnections();
  });
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise<string>((done) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      done(Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', () => {
      done('');
    });
  });
}

export async function startServers(options: ServerOptions = {}): Promise<RunningServers> {
  const distDir = options.distDir ?? DEFAULT_DIST;
  const harnessDir = options.harnessOutDir ?? DEFAULT_HARNESS_OUT;
  const appPort = options.appPort ?? APP_PORT;
  const externalPort = options.externalPort ?? EXTERNAL_PORT;

  // The artifact Netlify will receive. Reading it fails loudly when the build did not run.
  const headersPath = join(distDir, '_headers');
  if (!existsSync(headersPath)) {
    throw new Error(`No ${headersPath}. Run "npm run build" before the browser tests.`);
  }
  const policyHeaders = parseHeadersFile(readFileSync(headersPath, 'utf8'));
  const workersMeta = `<meta name="${SHIPPED_WORKERS_META}" content="${escapeAttribute(JSON.stringify(shippedWorkers(distDir)))}" />`;

  if (options.skipHarnessBuild !== true) await buildHarness(harnessDir);

  const hits: ExternalHit[] = [];
  const external = createServer((request: IncomingMessage, response: ServerResponse) => {
    const url = request.url ?? '/';
    if (url === '/__hits') {
      response.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      response.end(JSON.stringify(hits));
      return;
    }
    if (url === '/__reset') {
      hits.length = 0;
      response.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
      response.end('reset');
      return;
    }
    void readBody(request).then((body) => {
      hits.push({ method: request.method ?? 'GET', url, body });
      response.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
      response.end('external');
    });
  });

  const app = createServer((request: IncomingMessage, response: ServerResponse) => {
    const parsed = new URL(request.url ?? '/', 'http://app.invalid');
    const isHarness = parsed.pathname.startsWith(HARNESS_PREFIX);
    const file = isHarness
      ? resolveFile(harnessDir, parsed.pathname.slice(HARNESS_PREFIX.length))
      : resolveFile(distDir, parsed.pathname);
    if (file === undefined || (request.method !== 'GET' && request.method !== 'HEAD')) {
      // The policy headers go on the error answers too (PR #61 review round 1, should fix 4). A
      // request body is read to its end and dropped.
      request.resume();
      response.writeHead(file === undefined ? 404 : 405, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        ...policyHeaders,
      });
      response.end(file === undefined ? 'not found' : 'method not allowed');
      return;
    }
    // `?nocsp=1` serves the file without the policy header. It exists only for the second canary,
    // which shows that a test can tell a worker with the header from one without it.
    const withoutPolicy = isHarness && parsed.searchParams.get('nocsp') === '1';
    response.writeHead(200, {
      'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
      ...(withoutPolicy ? {} : policyHeaders),
    });
    const isHarnessPage = isHarness && file === join(resolve(harnessDir), 'harness.html');
    const body = isHarnessPage
      ? Buffer.from(readFileSync(file, 'utf8').replace('</head>', `  ${workersMeta}\n  </head>`), 'utf8')
      : readFileSync(file);
    response.end(request.method === 'HEAD' ? undefined : body);
  });

  await listen(external, externalPort);
  try {
    await listen(app, appPort);
  } catch (error) {
    await stop(external);
    throw error;
  }
  return {
    appOrigin: `http://127.0.0.1:${appPort}`,
    externalOrigin: `http://127.0.0.1:${externalPort}`,
    close: async (): Promise<void> => {
      await Promise.all([stop(app), stop(external)]);
    },
  };
}

// Starts the servers only when this file is the program that Node runs, so a test can import the
// pure functions above without starting anything.
const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  startServers().then(
    (running) => {
      process.stdout.write(`app ${running.appOrigin}\nexternal ${running.externalOrigin}\n`);
      const shutdown = (): void => {
        void running.close().then(() => process.exit(0));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : 'The test server failed to start.'}\n`);
      process.exit(1);
    },
  );
}
