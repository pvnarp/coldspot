// Task 22.2 (spec 3, Requirements 3.7, 16.11, 17.1 and 17.3; design, "Scans", rendered scan). One helper
// that reads a rendered DOM and lists what the production policy would block or what the design bans:
// - style attribute: any element with a `style` attribute;
// - style element: a `<style>` element;
// - data address: an attribute whose value starts with `data:` or holds `url(data:`;
// - other address: an `src`, `href`, `srcset`, `poster`, `action` or `xlink:href` value that is not
//   in the same document (`#fragment`) or on the page's own origin. The addresses in `judgeHrefs` are
//   allowed on an `<a>` element only (the Judge_Links of the Landing);
// - event handler: an attribute whose name starts with `on`;
// - script element: any `<script>`;
// - svg xmlns: an `svg` element with an `xmlns` attribute.
//
// Limits: it reads the DOM that jsdom builds from React's output. It sees attributes, not computed
// styles, and it cannot see a style that a stylesheet sets. It does not enforce a policy; the browser
// tests and the production policy do that. Plain DOM, no React import.

export type RenderedRule =
  | 'style attribute'
  | 'style element'
  | 'data address'
  | 'other address'
  | 'event handler'
  | 'script element'
  | 'svg xmlns';

export interface RenderedViolation {
  readonly rule: RenderedRule;
  /** The tag name and the attribute, for the failure message. Never holds more than the attribute name and value. */
  readonly where: string;
}

export interface RenderedOptions {
  /** Addresses allowed on an `<a>` element (the Judge_Links). */
  readonly judgeHrefs?: readonly string[];
  /** The page's own origin. Defaults to `window.location.origin`. */
  readonly origin?: string;
}

const ADDRESS_ATTRIBUTES: ReadonlySet<string> = new Set(['src', 'href', 'srcset', 'poster', 'action', 'xlink:href', 'data', 'formaction']);

function sameDocumentOrOrigin(value: string, origin: string): boolean {
  const text = value.trim();
  if (text === '') return true;
  if (text.startsWith('#')) return true;
  try {
    return new URL(text, origin).origin === origin;
  } catch {
    return false;
  }
}

function addressesOf(attribute: string, value: string): string[] {
  // srcset holds a comma list of "address descriptor" pairs.
  if (attribute === 'srcset') return value.split(',').map((part) => part.trim().split(/\s+/)[0] ?? '');
  return [value];
}

export function scanRendered(root: ParentNode, options: RenderedOptions = {}): readonly RenderedViolation[] {
  const origin = options.origin ?? window.location.origin;
  const judge = new Set(options.judgeHrefs ?? []);
  const found: RenderedViolation[] = [];
  for (const element of root.querySelectorAll('*')) {
    const tag = element.tagName.toLowerCase();
    if (tag === 'style') found.push({ rule: 'style element', where: tag });
    if (tag === 'script') found.push({ rule: 'script element', where: tag });
    if (tag === 'svg' && element.hasAttribute('xmlns')) found.push({ rule: 'svg xmlns', where: tag });
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value;
      const where = `${tag}[${name}]`;
      if (name === 'style') found.push({ rule: 'style attribute', where });
      if (/^\s*data:/i.test(value) || /url\(\s*['"]?\s*data:/i.test(value)) found.push({ rule: 'data address', where });
      if (name.startsWith('on')) found.push({ rule: 'event handler', where });
      if (ADDRESS_ATTRIBUTES.has(name)) {
        for (const address of addressesOf(name, value)) {
          if (tag === 'a' && judge.has(address)) continue;
          if (!sameDocumentOrOrigin(address, origin)) found.push({ rule: 'other address', where });
        }
      }
    }
  }
  return found;
}
