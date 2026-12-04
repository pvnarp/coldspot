# Cold Read design: build notes

`cold-read-mock.html` in this folder is the owner's locked round 9 mock (the Mock). The app follows it
through `src/app/styles/tokens.css`, `coldBase.css` and `coldScreens.css`. The spec is
`.kiro/specs/cold-read-design/`. This file records the Companion_Token uses, the known contrast limits,
the differences from the Mock that are on purpose, and the side-by-side record.

## Contrast: Companion_Token uses

Ratios are WCAG 2 figures computed from token values by `src/app/styles/coldReadContrast.test.ts` and
`tokens.contrast.property.test.ts`, not browser measurements.

| Companion | Used for | Replaces | Ratio reached |
| --- | --- | --- | --- |
| `--heat-aa-a` (`#d4380d`) | the old alias `--color-heat` only, which `tokens.contrast.property.test.ts` needs at 4.5 with white | `--tangerine` | 4.80 with white |
| `--cold-ink` (`#1a5fc4`) | the old alias `--color-link`: text buttons, links, the disclosure label | `--cold` as small text | 6.04 on `--surface`, 5.27 on `--ref-bg` |
| `--control-line` (`#6b8396`) | the old alias `--color-border`, and the border of every text field in the column | `--line` and the Mock's `#c8d8e4` field border | 3.95 on `--surface` |

Declared and unused: `--heat-aa-b`, `--heat-aa`, `--broken-ink`, `--holds-ink`, `--cant-ink`.

## Known contrast limits (owner decision, 2026-12-04)

The owner chose the locked colours ("match the mock; core functionality over perfection"). These pairs
are set as the Mock sets them and fall below 4.5 for text. `coldReadContrast.test.ts` pins each figure.

| Pair | Where | Ratio |
| --- | --- | --- |
| white on `--tangerine` (heat gradient start) | every heat button, the current step circle | 2.59 |
| white on `--raspberry` (heat gradient end) | the same | 3.97 |
| `--broken` on `--broken-bg` | the first number tile of "What a check finds" (bold 13px) | 4.27 |
| `--holds` on `--holds-bg` | the third number tile (bold 13px) | 3.78 |
| `--cold` on `--ref-bg` | the other number tiles and the disclosure marker (bold 13px) | 4.16 |

White text on the band crosses the raspberry to tangerine end in the Step_Track's idle tiles. Those
tiles sit on `--band-scrim` (32% dark), estimated at about 4.9 by mixing by hand in design.md; not
measured in a browser.

## Differences from the Mock on purpose

- Media queries replace the Mock's container queries (`styles.test.ts` fails `@container`). The phone
  block is `max-width: 640px`; the Mock's narrow container is 560px, so the app switches 80px earlier.
- `clamp(1.5rem, 4.4vw, 2.6rem)` replaces `4.4cqi` in the Landing headline.
- Motion: only `--t-fast` (150ms), under `prefers-reduced-motion: no-preference`. No meter shine.
- The Step 2 slot inputs and the workbook name pill use the sans font, not mono:
  `e2e/sample-and-responsiveness.spec.ts` allows no font request after a sample opens.
- Text fields are 16px at phone width (`e2e-guided/layouts.spec.ts`).
- The Landing hero is placed in the band by CSS grid with `display: contents` (design.md, option B),
  because `e2e/lockdown.spec.ts` needs the heading in `<main>`.
- The Landing's "Other sample sheets" disclosure takes the demo card look; the Mock's demo card copy,
  "Use my own workbook", the case story, the badge, the judge links and the logo slot are not built.
- The app has no sheet preview grid, so the Mock's glowing ghost cell is not built. The map's Broken
  tile has a frost ring and glow, and the Overview summary line takes the verdict card with the ghost tile.
- Old rules overridden, not removed: the old look in `layout.css`, `screens.css` and `guided.css` stays,
  because tests read those files as text. No old rule was deleted.

## Style attributes

0 in jsdom on the Screens that mount from props, and 0 in Chromium on all ten Screens of the production
build (`e2e-guided/coldread.styles.spec.ts`, run 2026-12-04). The owner's figure of 33 was not reproduced.

## Side-by-side record (task 16.3)

Method: Claude Code screenshotted the production build (`dist` served with `dist/_headers`, 1280px) on
all seven Screens beside `cold-read-mock.html` and found no CSP errors and no unstyled classes. After the
one gap-fix pass below (2026-12-04), the builder re-ran `e2e-guided/coldread.shots.spec.ts` and viewed
the new Overview and Step 2 images at 1280px. The other Screens were not re-viewed after the pass, and
the 390px pairs were not re-viewed in this pass. Limits: Chromium only, by eye, the app's real text
differs from the Mock's, no pixel diff. Build date and commit: named by the shipper.

| Screen | Matches | Does not match |
| --- | --- | --- |
| Landing | Looks close to the Mock (Claude Code). | Mock-only copy and blocks (see out of scope). |
| Step 2, Say | Gap 6 fixed: cell and number slots are compact chips at desktop width (viewed). File line sits in the card under the heading (viewed). | Template tiles: the app expands every template. Real text differs. |
| Step 3, Checking | Count is mono at regular weight; the file line is under the heading. Meter fill is `--meter-fill`. | The Mock's meter shine is not built (motion rule). The 62% fill was not viewed at non-zero progress. |
| Overview | Gaps 1, 2, 3, 4 fixed: verdict card first, View_Switch pill on the page background, second card with count, map and rules; glowing ghost tile on the map (all viewed). | No sheet preview grid. Count and rule text differ. |
| Findings | Same split as the Overview (by structure test and CSS; image not re-viewed). | Group list text differs from the Mock's. |
| All clear | Same split; the file line follows the verdict block (structure test; image not re-viewed). | Mock-only "What next" card copy. |
| Finding detail | Looks close (Claude Code). File line moved under the heading. | The sheet preview grid. |

### Gaps and outcomes

1. Overview, Findings, All clear: split into `.screen-card-lead`, the View_Switch, and `.screen-card-body`
   (wrapper elements and classes only; text, roles and test ids kept). No test pinned the single card.
   `Overview.cards.test.tsx`, `coldGapPass.test.ts`.
2. View_Switch is an inline pill (`align-self: flex-start`, surface and shadow) on desktop; it stretches at phone width as in the Mock.
3. Broken map tile: white fill, cold border, scale 1.3, two frost drop-shadows. A filter takes no spread, so
   `--glow-cold` itself is not used. Raw colours are barred outside `tokens.css`, so the shadow uses `--frost`.
4. File line: moved into the first card by `FileLine` and `FileNameContext` (App provides the name). It has
   the status dot and the file name; the Mock's muted detail text is not added, because
   `shownWorkbookNames()` and the e2e test expect the element's text to be exactly the file name. The old
   pill stays only on the Landing under a File_Problem. Sans font kept.
5. Checking count: weight 600 to 400. The meter already used `--meter-fill` (frost, cold, raspberry), which is
   the Mock's `.bigmeter` gradient; `--ring` has four stops and was not used. A scan test pins the fill.
6. Step 2 slots: height 30px, radius 8, `--ref-bg` background, 1.5px border in `--control-line` (not the
   Mock's lighter `#9cc7e4`, which `--control-line` replaces for contrast), at 641px and wider only.
   The phone block keeps the 44px height and 16px text. Sans kept, because the no-request test blocks mono there.

### Out of scope

Mock-only copy (demo card text, "Use my own workbook", case story, badge, judge links, logo slot), the
Step 2 template tiles (the app expands every template), the sheet preview grid and the Mock's glowing
ghost cell in it, and the meter shine.
