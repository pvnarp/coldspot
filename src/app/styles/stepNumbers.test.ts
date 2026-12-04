// Cold Read task 3.5 (b): a CSS text scan of coldBase.css for the step number fix. Limit: a text
// scan, not a CSS parser and not a painted page. e2e-guided/coldread.steps.spec.ts reads the paint.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const CSS = readFileSync(fileURLToPath(new URL('./coldBase.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function blocks(css: string): { prelude: string; body: string }[] {
  const out: { prelude: string; body: string }[] = [];
  let depth = 0;
  let start = 0;
  let prelude = '';
  for (let i = 0; i < css.length; i += 1) {
    if (css[i] === '{') {
      if (depth === 0) {
        prelude = css.slice(start, i).trim();
        start = i + 1;
      }
      depth += 1;
    } else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        out.push({ prelude, body: css.slice(start, i) });
        start = i + 1;
      }
    }
  }
  return out;
}

const top = blocks(CSS);
const outside = top.filter((b) => !b.prelude.startsWith('@'));

describe('coldBase.css step numbers', () => {
  it('clips .step-text outside any media block', () => {
    const rule = outside.find((b) => b.prelude.split(',').map((s) => s.trim()).includes('.step-text'));
    expect(rule).toBeDefined();
    expect(rule?.body).toMatch(/position:\s*absolute/);
    expect(rule?.body).toMatch(/clip-path:\s*inset\(50%\)/);
    expect(rule?.body).toMatch(/overflow:\s*hidden/);
  });

  it('draws the number from data-no and the name from data-name', () => {
    expect(outside.some((b) => b.prelude.includes('.step-button::before') && /attr\(data-no\)/.test(b.body))).toBe(true);
    expect(outside.some((b) => b.prelude.includes('.step-button::after') && /attr\(data-name\)/.test(b.body))).toBe(true);
  });

  it('gives each generated text an empty alternative after a plain fallback', () => {
    const body = outside.find((b) => b.prelude.includes('.step-button::before') && /attr\(data-no\)/.test(b.body))?.body ?? '';
    const decls = [...body.matchAll(/content:\s*([^;]+);/g)].map((m) => m[1]);
    expect(decls).toEqual(['attr(data-no)', 'attr(data-no) / ""']);
  });

  it('never hides .step-text with display: none', () => {
    for (const b of top) expect(`${b.prelude} {${b.body}}`).not.toMatch(/\.step-text[^{]*\{[^}]*display:\s*none/);
  });

  it('a planted display: none on .step-text would be caught by the same pattern', () => {
    expect('.step-text { display: none; }').toMatch(/\.step-text[^{]*\{[^}]*display:\s*none/);
  });
});
