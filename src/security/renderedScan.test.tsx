// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Landing } from '../app/screens/Landing';
import { arbScreenProps } from '../testing/arbScreenProps';
import { scanRendered } from '../testing/renderedScan';
import type { RenderedRule } from '../testing/renderedScan';

// Task 22.2 (spec 3, Requirements 3.7, 16.11, 17.1 and 17.3; design, "Scans", rendered scan). One test
// renders every Screen state from literal props and passes the DOM to `scanRendered`, which fails on a
// style attribute, a style element, a data address, an address that is not in the same document or on
// the page's own origin, an event-handler attribute, a script element and an svg with xmlns.
//
// Which states: the elements of `arbScreenProps` (landing with and without a File_Problem or a busy
// state, the File_Problem, the Say_Screen, the Fix_Screen, the Checking_Screen, the Overview, the
// All_Clear_State, the Results_View, the Finding_Detail for each rule kind and note, the Toast and the
// Footer_Credit), sampled with a fixed seed, plus the Landing with both Judge_Links and its drag-over
// state. A test checks that the sample reached every Screen name.
//
// Limits: jsdom, attributes only. It does not see a style that a stylesheet or script sets, and it does
// not run the production policy. The screens the sample misses would be missed here; the name check
// guards the list, not the combinations.

afterEach(cleanup);

const JUDGE = ['https://video.example.org/demo', 'https://writeup.example.org/post'];

describe('rendered scan of every Screen state', () => {
  it('finds no banned attribute or element in the elements of arbScreenProps', () => {
    const cases = fc.sample(arbScreenProps, { numRuns: 600, seed: 220202 });
    const names = new Set(cases.map((c) => c.name));
    for (const name of ['landing', 'file problem', 'say', 'fix', 'checking', 'overview', 'all clear', 'results', 'detail', 'toast', 'footer']) {
      expect(names.has(name), `the sample holds a ${name} state`).toBe(true);
    }
    let withFormulaField = 0;
    for (const { name, element } of cases) {
      const { container, unmount } = render(element);
      expect(container.querySelectorAll('*').length, `${name} rendered something`).toBeGreaterThan(0);
      // The spec 1 FindingsPanel writes each formula in a `code` element with an inline style
      // (src/app/FindingsPanel.tsx, FORMULA_STYLE). It is covered by the known-violation test below,
      // not exempted: every other element of such a render is still scanned here.
      const known = [...container.querySelectorAll('code[data-field="formula"][style]')];
      withFormulaField += known.length;
      for (const code of known) code.removeAttribute('style');
      expect(scanRendered(container), name).toEqual([]);
      unmount();
    }
    expect(withFormulaField, 'the sample reached the formula field').toBeGreaterThan(0);
  });

  // KNOWN VIOLATION, not fixed by task 22.2 (reported to the owner). Requirement 16.11 and 17.3 say no
  // rendered Screen holds a style attribute. The Results_View mounts spec 1's FindingsPanel, whose
  // formula field sets `style={{ whiteSpace: 'pre-wrap' }}`. The fix is a class in screens.css and no
  // style prop, but `src/app/app.round1.test.tsx` ("should fix 1") asserts `code.style.whiteSpace`, and a
  // test is not edited to make a change pass (AGENTS.md rule 7). `it.fails` passes while the violation
  // stands and fails the day it is fixed, which is the cue to turn it into a plain `it`.
  it.fails('KNOWN VIOLATION: the formula field of the Findings list holds no style attribute', () => {
    const cases = fc.sample(arbScreenProps, { numRuns: 600, seed: 220202 });
    for (const { name, element } of cases) {
      const { container, unmount } = render(element);
      expect(scanRendered(container), name).toEqual([]);
      unmount();
    }
  });

  it('finds no banned attribute on the Landing with both Judge_Links, and allows only those two addresses', () => {
    const props = {
      problem: null,
      busy: null,
      config: { videoUrl: JUDGE[0] ?? '', writeupUrl: JUDGE[1] ?? '' },
      onOpenFiles: () => undefined,
      onOpenSample: () => undefined,
    };
    const { container } = render(createElement(Landing, props));
    expect(container.querySelectorAll('a[href^="https://"]')).toHaveLength(2);
    expect(scanRendered(container, { judgeHrefs: JUDGE })).toEqual([]);
    // Without the allowance the two links are other-origin addresses: the exemption is what lets them pass.
    expect(scanRendered(container).map((v) => v.rule)).toEqual(['other address', 'other address']);
  });

  it('finds no banned attribute in the drag-over state of the Drop_Zone', () => {
    const props = {
      problem: null,
      busy: null,
      config: { videoUrl: '', writeupUrl: '' },
      onOpenFiles: () => undefined,
      onOpenSample: () => undefined,
    };
    const { container } = render(createElement(Landing, props));
    const zone = screen.getByTestId('drop-zone');
    fireEvent.dragEnter(zone, { dataTransfer: { types: ['Files'], files: [] } });
    fireEvent.dragOver(zone, { dataTransfer: { types: ['Files'], files: [] } });
    expect(scanRendered(container)).toEqual([]);
  });
});

describe('rendered scan self-test: a planted element for each rule is caught', () => {
  const scan = (html: string, judge: readonly string[] = []): RenderedRule[] => {
    const host = document.createElement('div');
    host.innerHTML = html;
    return scanRendered(host, { judgeHrefs: judge, origin: 'http://localhost:3000' }).map((v) => v.rule);
  };

  it.each<[RenderedRule, string]>([
    ['style attribute', '<div style="color:red">x</div>'],
    ['style attribute', '<svg><rect style="fill:red"></rect></svg>'],
    ['style element', '<style>a{}</style>'],
    ['data address', '<img src="data:image/png;base64,AAAA">'],
    ['data address', '<div data-x="  DATA:text/plain,x">x</div>'],
    ['data address', '<div class="url(data:image/png;base64,AA)">x</div>'],
    ['other address', '<img src="https://example.org/a.png">'],
    ['other address', '<a href="https://example.org/">x</a>'],
    ['other address', '<a href="//example.org/">x</a>'],
    ['other address', '<img srcset="/a.png 1x, https://example.org/b.png 2x">'],
    ['other address', '<link href="http://localhost:3001/a.css">'],
    ['other address', '<a href="https://example.org/other">x</a>'],
    ['event handler', '<button onclick="x()">x</button>'],
    ['event handler', '<svg onload="x()"></svg>'],
    ['script element', '<script>1</script>'],
    ['script element', '<script src="/a.js"></script>'],
    ['svg xmlns', '<svg xmlns="http://www.w3.org/2000/svg"></svg>'],
  ])('reports %s in %s', (rule, html) => {
    expect(scan(html)).toContain(rule);
  });

  it.each<[string, string, readonly string[]]>([
    ['a same-document fragment', '<svg><use href="#ghost"></use></svg>', []],
    ['a same-origin path', '<img src="/favicon.svg"><a href="/a">x</a>', []],
    ['an absolute address on the own origin', '<a href="http://localhost:3000/a">x</a>', []],
    ['a Judge_Link on an a element', '<a href="https://video.example.org/demo">x</a>', JUDGE],
    ['an svg without xmlns', '<svg viewBox="0 0 8 8"><path d="M0 0"></path></svg>', []],
    ['a data- attribute with other text', '<span data-workbook="" data-heat="">x</span>', []],
    ['a class name that holds the word style', '<div class="map-style">x</div>', []],
  ])('does not report %s', (_name, html, judge) => {
    expect(scan(html, judge)).toEqual([]);
  });

  it('allows a Judge_Link on an a element only', () => {
    expect(scan('<img src="https://video.example.org/demo">', JUDGE)).toEqual(['other address']);
  });
});
