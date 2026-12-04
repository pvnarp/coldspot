import { describe, expect, it } from 'vitest';
import { COPY_TEXT_FILE, GUIDED_FILES, SITE_CONFIG_FILE, guidedScopedFiles, scanGuidedSource, scanGuidedTree } from '../testing/guidedScan';
import type { GuidedRule } from '../testing/guidedScan';

// Task 22.1 (spec 3, Requirements 6.12, 16.11, 16.12, 17.1, 17.4, 17.6, 17.7, 20.1, 20.2, 20.6; design,
// "Scans", source scan). The scan of the new code, next to `rulesScan.test.ts`.
//
// Scope: every production file under src/app/screens, src/app/parts, src/app/guided and
// src/app/clipboard, and the new files of src/rules/view and src/rules/number that
// `src/testing/guidedScan.ts` lists. Test files are left out. `RuleResultView.tsx` is out of scope (it
// holds an inline style object and is unmounted, design decision 4). `rulesScan.test.ts`, `csp.ts` and
// `sourceScan.ts` are not edited. Limits are in the header of `guidedScan.ts`: it reads names in
// source text, not meaning, and it does not run the app.

const FILE = 'src/app/screens/X.tsx';
const rulesOf = (file: string, code: string): GuidedRule[] => scanGuidedSource(file, code).map((v) => v.rule);

describe('guided source scan of the new screens, parts, guided state, clipboard and view files', () => {
  it('finds no style, data address, other-origin address, xmlns, storage, URL state, clipboard or clock use', () => {
    const { files, violations } = scanGuidedTree();
    expect(violations).toEqual([]);
    // The scan must have looked at real code (not an empty scope): one file of each folder and each listed file.
    expect(files.length).toBeGreaterThan(40);
    expect(files).toEqual(
      expect.arrayContaining([
        'src/app/screens/FindingDetail.tsx',
        'src/app/screens/ResultsView.tsx',
        'src/app/parts/CompareRow.tsx',
        'src/app/parts/TriedStrip.tsx',
        'src/app/parts/CopyBlock.tsx',
        'src/app/parts/RecheckRow.tsx',
        'src/app/guided/useGuidedRun.ts',
        COPY_TEXT_FILE,
        SITE_CONFIG_FILE,
        ...GUIDED_FILES,
      ]),
    );
    expect(files.some((file) => /\.test\.tsx?$/.test(file))).toBe(false);
    expect(files).not.toContain('src/app/RuleResultView.tsx');
    expect(files.every((file) => file.startsWith('src/'))).toBe(true);
    expect(guidedScopedFiles()).toEqual(files);
  });

  it('lists only files that exist (a renamed file fails here, not silently)', () => {
    // scanGuidedTree reads every listed file, so a missing one throws; this names the intent.
    expect(() => scanGuidedTree()).not.toThrow();
  });
});

describe('guided source scan self-test: a planted snippet for each rule is caught', () => {
  it.each<[GuidedRule, string, string, string]>([
    ['style', 'a style prop', FILE, 'const a = <div style={{ color: "red" }} />;'],
    ['style', 'a style prop on a component', FILE, 'const a = <Card style={s} />;'],
    ['style', 'a style key in an object of props', FILE, "const p = { style: 'x' };"],
    ['style', 'style= as text', FILE, "const h = '<div style=\"a:b\">';"],
    ['style', 'setAttribute style', FILE, "el.setAttribute('style', 'a:b');"],
    ['style', 'setAttribute style in capitals', FILE, "el.setAttribute('STYLE', 'a:b');"],
    ['style', 'cssText', FILE, "el.cssText = 'a:b';"],
    ['style', 'cssText as a string key', FILE, "el['cssText'] = 'a:b';"],
    ['style', 'a .style. assignment', FILE, "el.style.color = 'red';"],
    ['style', 'an element access to style', FILE, "el['style'].color = 'red';"],
    ['style', 'a style element', FILE, 'const a = <style>{css}</style>;'],
    ['style', 'a self-closing style element', FILE, 'const a = <style />;'],
    ['style', 'a style element as text', FILE, "const h = '<style>a{}</style>';"],
    ['data:', 'a data address in a string', FILE, "const u = 'data:image/png;base64,AAAA';"],
    ['data:', 'a data address in a template', FILE, 'const u = `data:text/plain,${x}`;'],
    ['data:', 'a data address in an attribute', FILE, 'const a = <img src="data:image/png;base64,AAAA" />;'],
    ['address', 'an https literal', FILE, "const u = 'https://example.org/x';"],
    ['address', 'an http literal', FILE, "const u = 'http://example.org/x';"],
    ['address', 'an https literal outside siteConfig.ts, in a guided file', 'src/app/guided/other.ts', "const u = 'https://x.org';"],
    ['xmlns', 'an xmlns attribute', FILE, 'const a = <svg xmlns="x" />;'],
    ['xmlns', 'an xmlns identifier', FILE, "const o = { xmlns: 'x' };"],
    ['xmlns', 'an xmlns string', FILE, "el.setAttribute('xmlns', 'x');"],
    ['storage', 'localStorage', FILE, "localStorage.setItem('a', 'b');"],
    ['storage', 'sessionStorage', FILE, "sessionStorage.getItem('a');"],
    ['storage', 'indexedDB', FILE, "indexedDB.open('a');"],
    ['storage', 'document.cookie', FILE, "const c = document.cookie;"],
    ['storage', 'a cookie string key', FILE, "const c = document['cookie'];"],
    ['storage', 'history.pushState', FILE, "history.pushState({}, '', '/a');"],
    ['storage', 'history.replaceState', FILE, "window.history.replaceState({}, '', '/a');"],
    ['storage', 'location.hash read', FILE, 'const h = location.hash;'],
    ['storage', 'window.location.hash write', FILE, "window.location.hash = 'a';"],
    ['clipboard', 'navigator.clipboard', FILE, "await navigator.clipboard.writeText('a');"],
    ['clipboard', 'navigator.clipboard as a string key', 'src/app/guided/x.ts', "await navigator['clipboard'].writeText('a');"],
    ['clock or random', 'Math.random in src/rules/view', 'src/rules/view/x.ts', 'const r = Math.random();'],
    ['clock or random', 'Date.now in src/rules/view', 'src/rules/view/x.ts', 'const t = Date.now();'],
    ['clock or random', 'Math.random as a string key in src/rules/view', 'src/rules/view/x.ts', "const r = Math['random']();"],
  ])('reports %s: %s', (rule, _name, file, code) => {
    expect(rulesOf(file, code)).toContain(rule);
  });

  it('reports the line of a violation', () => {
    expect(scanGuidedSource(FILE, 'const a = 1;\n\nlocalStorage.clear();\n')).toEqual([{ file: FILE, line: 3, rule: 'storage' }]);
  });

  it.each<[string, string, string]>([
    ['https text in siteConfig.ts', SITE_CONFIG_FILE, "export const OG = 'https://coldspot-app.netlify.app/og-image.png';"],
    ['navigator.clipboard in copyText.ts', COPY_TEXT_FILE, "await navigator.clipboard.writeText('a');"],
    ['Math.random outside src/rules/view', 'src/app/guided/x.ts', 'const r = Math.random();'],
    ['Date.now outside src/rules/view', 'src/app/screens/X.tsx', 'const t = Date.now();'],
    ['a class name that holds the word style', FILE, "const a = <div className='map-style' />;"],
    ['a comment that names the APIs', FILE, '// localStorage, el.style.color, style={}, data:x, https://x.org, navigator.clipboard'],
    ['a block comment that names the APIs', FILE, '/* document.cookie and history.pushState and <style> */'],
    ['a data- attribute', FILE, "const a = <span data-workbook='' data-heat='' />;"],
    ['an SVG written without xmlns', FILE, 'const a = <svg viewBox="0 0 8 8"><use href="#ghost" /></svg>;'],
    ['a fragment url in a string', FILE, "const f = 'url(#pat-cannot-test)';"],
    ['a hash that is not the location hash', FILE, 'const h = digest.hash;'],
    ['a clipboard name that is a function of its own', FILE, 'const ok = await writeClipboard(text);'],
    ['Math.floor and Date constructors in src/rules/view', 'src/rules/view/x.ts', 'const n = Math.floor(x); const d = new Date(0);'],
    ['words that only contain a rule name', FILE, 'const metadata: string = "Workbook data";'],
  ])('does not report %s', (_name, file, code) => {
    expect(scanGuidedSource(file, code)).toEqual([]);
  });

  it('applies the siteConfig exemption to the address rule only', () => {
    expect(rulesOf(SITE_CONFIG_FILE, "const a = 'https://x.org'; localStorage.clear();")).toEqual(['storage']);
  });
});
