// The one module that holds the values the owner fills in later: the address of the video and the
// address of the writeup (spec 3, Requirement 2, criteria 7 and 8, and Requirement 18, criterion 6).
// It is not read from the page address, from storage or from the network.

export interface SiteConfig {
  videoUrl: string;
  writeupUrl: string;
}

/** Both values start empty, so the Landing shows no Judge_Link until the owner edits this file. */
export const SITE_CONFIG: SiteConfig = { videoUrl: '', writeupUrl: '' };

/** The single share image address of Requirement 18, criterion 6. */
export const OG_IMAGE_URL = 'https://coldspot-app.netlify.app/og-image.png';

/** The two links of the footer (cold-read-design, Requirement 34, criterion 19). */
export const KIRO_URL = 'https://kiro.dev';
export const SOURCE_URL = 'https://github.com/pvnarp/coldspot';

export interface JudgeLink {
  label: 'Watch the video' | 'Read the writeup';
  href: string;
}

// An address counts only when it starts with `https://` and parses as an address.
function usable(value: string): boolean {
  if (!value.startsWith('https://')) return false;
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

/** One entry for each usable address, the video first. An empty or bad address gives no entry. */
export function judgeLinks(config: SiteConfig): JudgeLink[] {
  const links: JudgeLink[] = [];
  if (usable(config.videoUrl)) links.push({ label: 'Watch the video', href: config.videoUrl });
  if (usable(config.writeupUrl)) links.push({ label: 'Read the writeup', href: config.writeupUrl });
  return links;
}
