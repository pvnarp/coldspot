// Test helper (cold-read-design task 2.1): every element with a style attribute under a container, as
// its tag, its class and the first 40 characters of the attribute.

export interface StyleAttributeHit {
  tag: string;
  className: string;
  style: string;
}

export function styleAttributes(container: ParentNode): StyleAttributeHit[] {
  return [...container.querySelectorAll('[style]')].map((element) => ({
    tag: element.tagName.toLowerCase(),
    className: element.getAttribute('class') ?? '',
    style: (element.getAttribute('style') ?? '').slice(0, 40),
  }));
}
