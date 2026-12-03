// Phone_Width rules (guided-check-ui task 19.1, Requirement 15). The checks read layout.css and the
// source files as text. jsdom applies no media query, so what is visible at each width is left to the
// Browser_Guided_Tests of task 24.2. Also pins the Checking_Screen spinner (a ring, not a "C").
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HIT_SIZE, hitOrigin } from '../parts/tileShapes';

const STYLES = fileURLToPath(new URL('./', import.meta.url));
const APP = fileURLToPath(new URL('../', import.meta.url));
const noComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');
const layout = noComments(readFileSync(join(STYLES, 'layout.css'), 'utf8'));
const screensCss = noComments(readFileSync(join(STYLES, 'screens.css'), 'utf8'));

interface Block {
  readonly prelude: string;
  readonly body: string;
}

// Top-level blocks of a stylesheet: the prelude before each brace pair and the text inside it.
function topBlocks(css: string): Block[] {
  const blocks: Block[] = [];
  let depth = 0;
  let start = 0;
  let prelude = '';
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '{') {
      if (depth === 0) {
        prelude = css.slice(start, i).trim();
        start = i + 1;
      }
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        blocks.push({ prelude, body: css.slice(start, i) });
        start = i + 1;
      }
    }
  }
  return blocks;
}

const PHONE = '@media (max-width: 640px)';
const blocks = topBlocks(layout);
const phoneBlocks = blocks.filter((b) => b.prelude === PHONE);
const outside = blocks.filter((b) => b.prelude !== PHONE);
const outsideText = outside.map((b) => `${b.prelude} {${b.body}}`).join('\n');

const SCREENS = [
  'screen-landing',
  'screen-say',
  'screen-fix',
  'screen-checking',
  'screen-overview',
  'screen-results',
  'screen-detail',
];

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) found.push(path);
  }
  return found;
}

describe('layout.css Phone_Width blocks', () => {
  it('uses only the one phone query', () => {
    for (const b of blocks.filter((x) => x.prelude.startsWith('@'))) expect(b.prelude).toBe(PHONE);
  });

  for (const cls of SCREENS) {
    it(`${cls} has a phone block that sets its one column layout`, () => {
      const own = phoneBlocks.filter((b) => b.body.includes(`.${cls} {`));
      expect(own.length).toBe(1);
      expect(own[0]?.body).toMatch(new RegExp(`\\.${cls} \\{[^}]*flex-direction: column`));
    });

    it(`${cls} is the root class of a Screen component`, () => {
      const hits = sourceFiles(join(APP, 'screens')).filter((f) => readFileSync(f, 'utf8').includes(`className="${cls}"`));
      expect(hits.length).toBe(1);
    });
  }

  it('hides the unshown template cards only inside the .screen-say phone block', () => {
    const selector = '.template-card[data-shown="false"]';
    const say = phoneBlocks.filter((b) => b.body.includes(`.screen-say ${selector}`));
    expect(say.length).toBe(1);
    expect(say[0]?.body).toMatch(/\.screen-say \.template-card\[data-shown="false"\] \{\s*display: none;/);
    expect(outsideText).not.toContain('data-shown');
    expect(screensCss).not.toContain('data-shown');
  });

  it('hides the template picker outside the block and shows it inside the .screen-say block', () => {
    expect(outsideText).toMatch(/\.template-picker\s*\{\s*display: none;/);
    const say = phoneBlocks.find((b) => b.body.includes('.screen-say .template-picker {'));
    expect(say?.body).toMatch(/\.screen-say \.template-picker \{\s*display: block;/);
  });

  it('hides the phone-only step line and drop-zone text outside the block', () => {
    expect(outsideText).toMatch(/\.step-phone[^{]*\{\s*display: none;/);
    expect(outsideText).toMatch(/\.drop-zone-phone-text[^{]*\{\s*display: none;/);
  });

  it('gives buttons, step entries and links 44 px tap areas and fields 16 px text at phone width', () => {
    const all = phoneBlocks.map((b) => b.body).join('\n');
    expect(all).toMatch(/\.step-button,[^{]*\{[^}]*min-height: var\(--size-tap\)/);
    expect(all).toMatch(/\.heat-button,[^{]*\{[^}]*min-height: var\(--size-tap\)/);
    expect(all).toMatch(/\.screen-landing a \{[^}]*min-height: var\(--size-tap\)/);
    expect(all).toMatch(/input,\s*select,\s*textarea \{\s*font-size: var\(--size-field-text\)/);
    expect(readFileSync(join(STYLES, 'tokens.css'), 'utf8')).toMatch(/--size-tap:\s*2\.75rem/);
    expect(readFileSync(join(STYLES, 'tokens.css'), 'utf8')).toMatch(/--size-field-text:\s*16px/);
  });

  it('puts "Choose a file" first in the Drop_Zone and the Recheck_Row, stacks the Compare_Row, cards the rules and scrolls the map', () => {
    const all = phoneBlocks.map((b) => b.body).join('\n');
    expect(all).toMatch(/\.drop-zone-button \{\s*order: 0;/);
    expect(all).toMatch(/\.drop-zone-phone-text \{\s*display: block;\s*order: 1;/);
    expect(all).toMatch(/\.recheck-row \.drop-zone \{\s*order: 0;/);
    expect(all).toMatch(/\.screen-detail \.compare-row \{\s*grid-template-columns: 1fr;/);
    expect(all).toMatch(/\.screen-results \.overview-rule \{[^}]*border:/);
    expect(all).toMatch(/\.screen-overview \.map-frame \{[^}]*overflow: auto/);
  });

  it('shows the "Choose an .xlsx or .xlsm file" text in the DropZone markup, and the Step_Track phone line and numbers', () => {
    const drop = readFileSync(join(APP, 'DropZone.tsx'), 'utf8');
    expect(drop).toContain('<p className="drop-zone-phone-text">Choose an .xlsx or .xlsm file</p>');
    const track = readFileSync(join(APP, 'screens', 'StepTrack.tsx'), 'utf8');
    expect(track).toContain('className="step-phone"');
    expect(layout).toMatch(/\.step-button::before,\s*\.step-plain::before \{\s*content: counter\(step\) \/ "";/);
  });
});

describe('Step_Track phone button text (Requirement 15, Requirement 1.3)', () => {
  it('keeps the "," separators inside a visually hidden step-sep span', () => {
    const track = readFileSync(join(APP, 'screens', 'StepTrack.tsx'), 'utf8');
    expect(track).toContain('<span className="step-sep">,</span>{" "}<span className="step-mark">current</span>');
    expect(track).toContain('<span className="step-sep">,</span>{" "}<span className="step-mark">done</span>');
    expect(track.match(/<span className="step-sep">,<\/span>/g)?.length).toBe(2);
  });
  it('hides the whole .step-text run at phone width by clipping, never display: none', () => {
    const all = phoneBlocks.map((b) => b.body).join('\n');
    const m = all.match(/\.step-text \{([^}]*)\}/);
    expect(m).not.toBeNull();
    expect(m?.[1]).toMatch(/position: absolute/);
    expect(m?.[1]).toMatch(/clip-path: inset\(50%\)/);
    expect(m?.[1]).not.toMatch(/display:\s*none|visibility:\s*hidden/);
    expect(all).not.toMatch(/\.step-(label|sep|mark)[^{]*\{/);
  });
  it('wraps the label, separator and state of each Step in one .step-text span', () => {
    const track = readFileSync(join(APP, 'screens', 'StepTrack.tsx'), 'utf8');
    expect(track.match(/<span className="step-text">/g)?.length).toBe(1);
    const start = track.indexOf('<span className="step-text">');
    const end = track.indexOf('</span>\n', track.lastIndexOf('step-mark'));
    const inner = track.slice(start, end);
    expect(inner).toContain('step-label');
    expect(inner).toContain('step-sep');
    expect(inner).toContain('step-mark');
  });
});

describe('Phone_Width hit areas, box sizing and tokens (Requirement 15.3, 15.5, 16.1)', () => {
  const tokens = readFileSync(join(STYLES, 'tokens.css'), 'utf8');
  const phoneText = phoneBlocks.map((b) => b.body).join('\n');

  it('gives the Landing buttons, the disclosure button and each Screen button a 44 px minimum height', () => {
    expect(phoneText).toMatch(/\.screen-landing button \{[^}]*min-width: var\(--size-tap\)[^}]*min-height: var\(--size-tap\)/);
    for (const cls of ['screen-say', 'screen-fix', 'screen-overview', 'screen-results', 'screen-detail']) {
      expect(phoneText, cls).toMatch(new RegExp(`\\.${cls} button[^{]*\\{[^}]*min-height: var\\(--size-tap\\)`));
    }
  });

  it('draws a transparent 44 by 44 hit region in each Broken tile, shown only at phone width', () => {
    const map = readFileSync(join(APP, 'screens', 'WorkbookMap.tsx'), 'utf8');
    expect(map).toContain('className="map-hit"');
    expect(map).toMatch(/className="map-hit"[^>]*width=\{HIT_SIZE\} height=\{HIT_SIZE\}/);
    expect(HIT_SIZE).toBe(44);
    expect(HIT_SIZE).toBe(2.75 * 16);
    expect(tokens).toMatch(/--size-tap:\s*2\.75rem/);
    expect(screensCss).toMatch(/\.map-hit \{\s*display: none;\s*fill: transparent;/);
    expect(phoneText).toMatch(/\.screen-overview \.map-hit \{\s*display: inline;\s*pointer-events: all;/);
    expect(screensCss).toMatch(/\.map-svg > \.tile \{\s*pointer-events: none;/);
  });

  it('keeps the hit region of a Broken tile inside the map where the map is big enough', () => {
    expect(hitOrigin(0, 0, 10, 10)).toEqual({ x: 0, y: 0 });
    expect(hitOrigin(5, 5, 10, 10)).toEqual({ x: 5 * 14 + 7 - 22, y: 5 * 14 + 7 - 22 });
    expect(hitOrigin(9, 9, 10, 10)).toEqual({ x: 140 - 44, y: 140 - 44 });
    expect(hitOrigin(0, 0, 1, 1)).toEqual({ x: 0, y: 0 });
  });

  it('sizes the CopyBlock fallback textarea with border-box', () => {
    expect(screensCss).toMatch(/\.copy-block \{[^}]*box-sizing: border-box;[^}]*width: 100%/);
  });

  it('writes no 1px in layout.css or screens.css; the border width and clip size are tokens', () => {
    expect(layout).not.toMatch(/\b1px\b/);
    expect(screensCss).not.toMatch(/\b1px\b/);
    expect(tokens).toMatch(/--border-width:\s*1px/);
    expect(tokens).toMatch(/--clip-size:\s*1px/);
    expect(layout).toContain('border: var(--border-width) solid var(--color-border)');
    expect(layout).toMatch(/\.step-text \{[^}]*width: var\(--clip-size\)[^}]*height: var\(--clip-size\)/);
  });
});

describe('no code under src/app reads a width', () => {
  const files = sourceFiles(APP);
  it('scans a non-empty set of files', () => {
    expect(files.length).toBeGreaterThan(20);
  });
  it('has no innerWidth, clientWidth or matchMedia with a width', () => {
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/innerWidth|clientWidth|offsetWidth|getBoundingClientRect/);
      for (const m of text.matchAll(/matchMedia\(([^)]*)\)/g)) {
        expect(m[1] ?? '', file).not.toMatch(/width/i);
      }
    }
  });
});

describe('Checking_Screen spinner (Requirement 8, 16.9, 16.10)', () => {
  const rule = (css: string, selector: string): string => {
    const m = [...css.matchAll(new RegExp(`${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`, 'g'))];
    return m.map((x) => x[1] ?? '').join('\n');
  };
  it('is a full ring: no side of its border is transparent, so it does not read as the letter C', () => {
    const body = rule(screensCss, '.checking-spinner');
    expect(body).toMatch(/border:\s*3px solid var\(--color-text\)/);
    expect(body).not.toMatch(/transparent/);
    expect(body).toMatch(/border-radius:\s*50%/);
  });
  it('animates only inside the no-preference block, and the markup holds no text', () => {
    const motion = topBlocks(screensCss).find((b) => b.prelude === '@media (prefers-reduced-motion: no-preference)');
    expect(motion?.body).toContain('animation: checking-pulse');
    const outsideMotion = topBlocks(screensCss).filter((b) => b.prelude !== '@media (prefers-reduced-motion: no-preference)');
    expect(outsideMotion.map((b) => b.body).join('\n')).not.toContain('animation');
    const source = readFileSync(join(APP, 'screens', 'CheckingScreen.tsx'), 'utf8');
    expect(source).toContain('<span className="checking-spinner" aria-hidden="true" />');
  });
});
