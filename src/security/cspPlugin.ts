// Vite plugin for the Content Security Policy (design Decision 2, mechanisms 2 to 4).
// The pure parts are exported so unit tests can check them without running a build.
// Every string is rendered from `buildPolicy` in `./csp`, so nothing can drift.

import type { Plugin } from 'vite';
import { buildPolicy, renderHeaderValue, renderHeadersFile, renderMetaContent } from './csp';

export const HEADERS_FILE_NAME = '_headers';
export const CSP_HEADER_NAME = 'Content-Security-Policy';

// Text of `dist/_headers`: one `/*` rule with the production policy.
export function productionHeadersFileText(): string {
  return renderHeadersFile(buildPolicy('production'));
}

// Header map for `preview.headers` (production policy).
export function previewHeaders(): Record<string, string> {
  return { [CSP_HEADER_NAME]: renderHeaderValue(buildPolicy('production')) };
}

// Header map for `server.headers` (development policy).
export function developmentHeaders(): Record<string, string> {
  return { [CSP_HEADER_NAME]: renderHeaderValue(buildPolicy('development')) };
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// The meta tag for the production page. It is a second layer and does not govern the worker.
export function productionMetaTag(): string {
  const content = renderMetaContent(buildPolicy('production'));
  return `<meta http-equiv="${CSP_HEADER_NAME}" content="${escapeAttribute(content)}" />`;
}

// Puts the production meta tag first in <head> in a production build, and returns the html
// unchanged otherwise. A meta policy only governs what follows it, so it goes first.
export function injectMeta(html: string, isProduction: boolean): string {
  if (!isProduction) return html;
  return html.replace(/<head(\s[^>]*)?>/i, (open) => `${open}\n    ${productionMetaTag()}`);
}

// Two conditions (PR #36 review round 1, blocking 1). Every `vite build` emits `_headers`, whatever
// its mode, so a deployed build always carries the policy (mechanism 2). The meta tag goes only into
// a production build, which Vite marks with `isProduction` (NODE_ENV production), not with the mode
// name: `vite build --mode development` is still a production build (mechanism 4).
export function cspPlugin(): Plugin {
  let isBuild = false;
  let isProductionBuild = false;
  return {
    name: 'coldspot-csp',
    configResolved(config): void {
      isBuild = config.command === 'build';
      isProductionBuild = isBuild && config.isProduction;
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html: string): string {
        return injectMeta(html, isProductionBuild);
      },
    },
    generateBundle(): void {
      if (!isBuild) return;
      this.emitFile({
        type: 'asset',
        fileName: HEADERS_FILE_NAME,
        source: productionHeadersFileText(),
      });
    },
  };
}
