// Test-only static server for the browser tests (design Decision 2 and the Testing Strategy).
//
// It serves two origins on 127.0.0.1:
//   app origin       the production build in `dist/`, with the `/*` rule of the built
//                    `dist/_headers` file applied to every response, worker scripts included.
//                    The test-only harness page and probe worker are built into a cache folder and
//                    served under `/__e2e/`, never from `dist/`.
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
  await build({
    configFile: false,
    root: HERE,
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
      response.writeHead(file === undefined ? 404 : 405, { 'content-type': 'text/plain' });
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
    response.end(request.method === 'HEAD' ? undefined : readFileSync(file));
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
