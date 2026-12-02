// The Landing (spec 3, Requirement 2). The Top_Band and the Footer_Credit come from `App`. The
// File_Problem display belongs to task 7.1, so `problem` is part of the props and is not shown here.

import { DropZone } from '../DropZone';
import type { BusyText } from '../DropZone';
import { SampleList } from '../SampleList';
import { Disclosure } from '../parts/Disclosure';
import { TintedCard } from '../parts/TintedCard';
import { HERO_SAMPLE_ID } from '../../samples/manifest';
import type { SampleId } from '../../samples/manifest';
import type { Problem } from '../guided/screenTypes';
import { judgeLinks } from '../guided/siteConfig';
import type { SiteConfig } from '../guided/siteConfig';

export const LANDING_TEXT = {
  headline: 'Your spreadsheet can look right and still pay the wrong amount.',
  audience:
    'For finance and operations teams who get spreadsheets from an AI assistant or a colleague and keep working in Excel.',
  cardHeading: 'What a check finds',
  finds: [
    'A refund and the same rebooking change what a sheet pays.',
    'More sales lead to less pay.',
    'A total is not the sum of its rows.',
    'A result leaves the range it should stay in.',
  ],
  shows: 'Coldspot shows the cell and the smallest breaking input it found.',
  notProof: 'Coldspot tests the scenarios it tries. A rule that holds is not a proof.',
  samples: 'Other sample sheets',
  privacy: 'Your file is read in this browser. Its contents are not sent anywhere.',
} as const;

export interface LandingProps {
  /** Shown by task 7.1. */
  problem: Problem | null;
  busy: 'file' | 'sample' | null;
  config: SiteConfig;
  onOpenFiles(files: File[]): void;
  onOpenSample(id: SampleId): void;
}

export function busyTextFor(busy: 'file' | 'sample' | null): BusyText | null {
  if (busy === 'file') return 'Reading your sheet';
  if (busy === 'sample') return 'Opening the sample';
  return null;
}

export function Landing({ busy, config, onOpenFiles, onOpenSample }: LandingProps): React.JSX.Element {
  const links = judgeLinks(config);
  return (
    <div className="screen-landing">
      <h1 className="landing-headline">{LANDING_TEXT.headline}</h1>
      <p className="landing-audience">{LANDING_TEXT.audience}</p>
      <TintedCard tint="neutral" heading={LANDING_TEXT.cardHeading}>
        <ul className="landing-finds">
          {LANDING_TEXT.finds.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p>{LANDING_TEXT.shows}</p>
        <p>{LANDING_TEXT.notProof}</p>
      </TintedCard>
      <DropZone onOpen={onOpenFiles} disabled={busy !== null} busyText={busyTextFor(busy)} variant="landing" />
      <Disclosure label={LANDING_TEXT.samples}>
        <SampleList onOpenSample={onOpenSample} disabled={busy !== null} exclude={HERO_SAMPLE_ID} />
      </Disclosure>
      {links.length === 0 ? null : (
        <p className="landing-links">
          {links.map((link) => (
            <a key={link.label} href={link.href} target="_blank" rel="noopener noreferrer">
              {link.label}
            </a>
          ))}
        </p>
      )}
      <p className="landing-privacy">{LANDING_TEXT.privacy}</p>
    </div>
  );
}
