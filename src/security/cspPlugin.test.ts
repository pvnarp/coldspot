import { describe, expect, it } from 'vitest';
import type { Plugin, ResolvedConfig } from 'vite';
import config from '../../vite.config';
import { buildPolicy, DEV_SERVER_PORT, renderHeaderValue, renderMetaContent } from './csp';
import {
  cspPlugin,
  developmentHeaders,
  injectMeta,
  previewHeaders,
  productionHeadersFileText,
  productionMetaTag,
} from './cspPlugin';

const PRODUCTION_VALUE = renderHeaderValue(buildPolicy('production'));
const DEVELOPMENT_VALUE = renderHeaderValue(buildPolicy('development'));

const HTML = '<!doctype html>\n<html lang="en">\n  <head>\n    <title>T</title>\n  </head>\n  <body></body>\n</html>\n';

interface Emitted {
  readonly type: string;
  readonly fileName: string;
  readonly source: string;
}

// Runs the plugin hooks the way Vite would, with a fake resolved config.
// `isProduction` is set as Vite sets it by default: NODE_ENV production for a build or preview in
// production mode (added in PR #36 review round 1, when the plugin started to read it).
function runPlugin(command: 'build' | 'serve', mode: string): { html: string; emitted: Emitted[] } {
  const plugin: Plugin = cspPlugin();
  const resolved = { command, mode, isProduction: mode === 'production' } as ResolvedConfig;
  const configResolved = plugin.configResolved as (c: ResolvedConfig) => void;
  configResolved(resolved);
  const transform = plugin.transformIndexHtml as unknown as {
    handler: (h: string) => string;
  };
  const html = transform.handler(HTML);
  const emitted: Emitted[] = [];
  const generate = plugin.generateBundle as unknown as (this: {
    emitFile: (f: Emitted) => void;
  }) => void;
  generate.call({ emitFile: (f: Emitted) => emitted.push(f) });
  return { html, emitted };
}

describe('productionHeadersFileText', () => {
  it('is exactly one /* rule with the production header value', () => {
    expect(productionHeadersFileText()).toBe(`/*\n  Content-Security-Policy: ${PRODUCTION_VALUE}\n`);
  });

  it('has one path line and one policy line and no other rule', () => {
    const lines = productionHeadersFileText().split('\n').filter((l) => l.length > 0);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('/*');
    expect(lines[1]).toBe(`  Content-Security-Policy: ${PRODUCTION_VALUE}`);
  });
});

describe('header maps', () => {
  it('preview headers carry exactly the production policy', () => {
    expect(previewHeaders()).toEqual({ 'Content-Security-Policy': PRODUCTION_VALUE });
  });

  it('server headers carry exactly the development policy', () => {
    expect(developmentHeaders()).toEqual({ 'Content-Security-Policy': DEVELOPMENT_VALUE });
    expect(DEVELOPMENT_VALUE).not.toBe(PRODUCTION_VALUE);
  });
});

describe('meta tag', () => {
  it('holds the meta content of the production policy, without frame-ancestors', () => {
    const content = renderMetaContent(buildPolicy('production'));
    expect(productionMetaTag()).toBe(
      `<meta http-equiv="Content-Security-Policy" content="${content}" />`,
    );
    expect(productionMetaTag()).not.toContain('frame-ancestors');
  });

  it('is injected first in head in production', () => {
    const out = injectMeta(HTML, true);
    expect(out).toBe(HTML.replace('<head>', `<head>\n    ${productionMetaTag()}`));
    expect(out.indexOf('Content-Security-Policy')).toBeLessThan(out.indexOf('<title>'));
  });

  it('is not injected in development', () => {
    expect(injectMeta(HTML, false)).toBe(HTML);
  });
});

describe('plugin hooks', () => {
  it('a production build injects the meta tag and emits _headers once', () => {
    const { html, emitted } = runPlugin('build', 'production');
    expect(html).toBe(injectMeta(HTML, true));
    expect(emitted).toEqual([
      { type: 'asset', fileName: '_headers', source: productionHeadersFileText() },
    ]);
  });

  it('the dev server injects no meta tag and emits nothing', () => {
    const { html, emitted } = runPlugin('serve', 'development');
    expect(html).toBe(HTML);
    expect(emitted).toEqual([]);
  });

  it('vite preview (command serve, production mode) injects nothing of its own', () => {
    const { html, emitted } = runPlugin('serve', 'production');
    expect(html).toBe(HTML);
    expect(emitted).toEqual([]);
  });
});

describe('vite.config.ts wiring', () => {
  it('sets preview and server headers, keeps assetsInlineLimit 0 and uses the plugin', () => {
    expect(config.preview?.headers).toEqual(previewHeaders());
    expect(config.server?.headers).toEqual(developmentHeaders());
    expect(config.build?.assetsInlineLimit).toBe(0);
    const names = (config.plugins ?? [])
      .flat()
      .map((p) => (typeof p === 'object' && p !== null && 'name' in p ? p.name : ''));
    expect(names).toContain('coldspot-csp');
  });

  // IAC-623: the dev policy allows a websocket only on this port, so the server must not move
  // to another one when it is taken.
  it('pins the dev server to the port the dev policy allows', () => {
    expect(config.server?.port).toBe(DEV_SERVER_PORT);
    expect(config.server?.strictPort).toBe(true);
  });

  // PR #40 review round 1, should fix: preview inherits server.strictPort, so it is set apart.
  // The preview server serves the production policy, which allows no websocket, so it may still
  // move to the next free port when its own is taken.
  it('lets the preview server move off a taken port', () => {
    expect(config.preview?.strictPort).toBe(false);
  });
});
