// Task 6.1, Requirements 2.7, 2.8 and 18.6: the Site_Config and its Judge_Links.
import { describe, expect, it } from 'vitest';
import { HERO_SAMPLE_ID, SAMPLE_WORKBOOKS } from '../../samples/manifest';
import { OG_IMAGE_URL, SITE_CONFIG, judgeLinks } from './siteConfig';

describe('judgeLinks', () => {
  it('gives no link for empty addresses', () => {
    expect(judgeLinks({ videoUrl: '', writeupUrl: '' })).toEqual([]);
  });

  it('gives no link for an http:// address', () => {
    expect(judgeLinks({ videoUrl: 'http://example.com/v', writeupUrl: '' })).toEqual([]);
  });

  it('gives no link for text that is not an address', () => {
    expect(judgeLinks({ videoUrl: 'https://', writeupUrl: 'not an address' })).toEqual([]);
  });

  it('gives one link for one good address', () => {
    expect(judgeLinks({ videoUrl: '', writeupUrl: 'https://example.com/writeup' })).toEqual([
      { label: 'Read the writeup', href: 'https://example.com/writeup' },
    ]);
  });

  it('gives the video first and then the writeup for two good addresses', () => {
    expect(judgeLinks({ videoUrl: 'https://example.com/v', writeupUrl: 'https://example.com/w' })).toEqual([
      { label: 'Watch the video', href: 'https://example.com/v' },
      { label: 'Read the writeup', href: 'https://example.com/w' },
    ]);
  });
});

describe('SITE_CONFIG and the Hero_Sample id', () => {
  it('starts with both values empty', () => {
    expect(SITE_CONFIG).toEqual({ videoUrl: '', writeupUrl: '' });
  });

  it('holds one https share image address', () => {
    expect(OG_IMAGE_URL.startsWith('https://')).toBe(true);
  });

  it('names a sample of the manifest', () => {
    expect(HERO_SAMPLE_ID).toBe('commission-ai-built');
    expect(SAMPLE_WORKBOOKS.some((sample) => sample.id === HERO_SAMPLE_ID)).toBe(true);
  });
});
