// The Landing (spec 3, Requirement 2). The Top_Band and the Footer_Credit come from `App`. The
// File_Problem (task 7.1) shows above the Drop_Zone when `problem` is given.

import { useRef } from 'react';
import type { ReactNode } from 'react';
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
import { FileProblem } from './FileProblem';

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

/** The id of the Landing Drop_Zone's file input. The band's "Use my own workbook" label points at it. */
export const LANDING_FILE_INPUT_ID = 'landing-file-input';
const OPEN_HEADING = 'Open a sheet';

export interface LandingProps {
  /** The File_Problem to show above the Drop_Zone (Requirement 4, criterion 6). */
  problem: Problem | null;
  busy: 'file' | 'sample' | null;
  config: SiteConfig;
  onOpenFiles(files: File[]): void;
  onOpenSample(id: SampleId): void;
  /** What the kept workbook shows with a File_Problem (its name, notices and Findings), inside the card (C2). */
  problemDetail?: ReactNode;
}

export function busyTextFor(busy: 'file' | 'sample' | null): BusyText | null {
  if (busy === 'file') return 'Reading your sheet';
  if (busy === 'sample') return 'Opening the sample';
  return null;
}

export function Landing({ problem, busy, config, onOpenFiles, onOpenSample, problemDetail }: LandingProps): React.JSX.Element {
  const links = judgeLinks(config);
  const picker = useRef<HTMLInputElement>(null);
  // Round 4, 24.5: the compact layout (hero, second drop zone and samples link hidden) is for a problem
  // with a file. A failed sample fetch keeps the whole Landing, because the retry is "choose the sample again".
  const fileProblem = problem !== null && !/choose the sample again/i.test(problem.fix);
  return (
    <div className="screen-landing" {...(fileProblem ? { 'data-problem': 'true' } : {})}>
      <h1 className="landing-headline">{LANDING_TEXT.headline}</h1>
      <p className="landing-audience">{LANDING_TEXT.audience}</p>
      <TintedCard tint="neutral" heading={LANDING_TEXT.cardHeading} extraClass="loop">
        <ul className="landing-finds">
          {LANDING_TEXT.finds.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p className="fine">{LANDING_TEXT.shows}</p>
        <p className="fine">{LANDING_TEXT.notProof}</p>
      </TintedCard>
      <TintedCard tint="neutral" heading={OPEN_HEADING} extraClass="open-card">
        {problem === null ? null : (
          <>
            {problemDetail}
            <div className="problem-wrap">
              <FileProblem problem={problem} onChoose={() => picker.current?.click()} />
            </div>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              disabled={busy !== null}
              onChange={(event) => {
                const target = event.currentTarget;
                const files = Array.from(target.files ?? []);
                target.value = '';
                if (files.length > 0) onOpenFiles(files);
              }}
            />
          </>
        )}
        <DropZone
          onOpen={onOpenFiles}
          disabled={busy !== null}
          busyText={busyTextFor(busy)}
          variant="landing"
          inputId={LANDING_FILE_INPUT_ID}
        />
        <Disclosure label={LANDING_TEXT.samples}>
          <SampleList onOpenSample={onOpenSample} disabled={busy !== null} exclude={HERO_SAMPLE_ID} />
        </Disclosure>
        <p className="landing-privacy">{LANDING_TEXT.privacy}</p>
      </TintedCard>
      {links.length === 0 ? null : (
        <p className="landing-links">
          {links.map((link) => (
            <a key={link.label} href={link.href} target="_blank" rel="noopener noreferrer">
              {link.label}
            </a>
          ))}
        </p>
      )}
    </div>
  );
}
