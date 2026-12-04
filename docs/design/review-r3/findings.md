# Deep UI and UX review, round 3: live site against the round 9 mock

Reviewer: Claude Code, 2026-12-04, at the owner's request. The owner reported that something still felt off after PR #111.
- **Fixes:** Kiro builds them under `.kiro/specs/cold-read-design`.
- **Out of scope here:** the workbook map and the Checking progress bar. Kiro is fixing both in group 18.
- **Still skipped, as decided:** mock-only marketing copy and Step 2's template tiles.

## How it was done

- **Live site:** coldspot-app.netlify.app (main `029fae7`, deploy `6b128214391ab15f3d3a9668`), in Chromium at 1440 x 900 and 390 x 844.
- **Path:** the full demo path by clicking:
  - Landing, with its hover, focus and Tab order;
  - "Other sample sheets", opened and closed;
  - a `.txt` file dropped on the Landing;
  - Run the sample, Checking, Overview, Findings and "Sheet notes";
  - Finding detail, "What was tried", Copy, and Back to findings;
  - Step 2 from the tracker, a cell slot focused, then filled with an invalid value, then "Add rule";
  - Step 1, the "Planted pair: clean copy" sample, Check rules, All clear, and "Add a rule".
- **Mock:** `docs/design/cold-read-mock.html` in the same browser, with each frame set to 1440 and to 390px. Every disclosure was opened in a second pass, and the heat, quiet, onband, text and field states were read.
- **Measurements:** every visible element that draws text, a fill, a border or a shadow was read with `getComputedStyle` and `getBoundingClientRect`, on both sides. Hover and focus were read as the change in computed style. The numbers below come from those dumps, not from eyeballing.
- **Files here:**
  - `live1440-*.png`, `live390-*.png`, `mock1440-*.png` and `mock390-*.png`;
  - crops of the problem areas, `crop*.png`.

## What is right

- **Behaviour:** every click on the path landed on the right screen at both widths.
  - Copy put `Tracker!B19 = 10000000`, `Tracker!B20 = -5000000` and `Tracker!B21 = 5000000` on the clipboard, and announced "Copied the breaking input".
  - "Add a rule" on All clear opens Step 2.
- **Errors:** none in the console, no warnings, no failed requests and no CSP violations, in any state at either width.
- **Sideways scroll:** none on any screen at either width.
- **Hover:** matches the mock. Heat buttons lift 1px, and quiet buttons get the cold border.
- **Focus:** fields get the 3px ring, as in the mock. The app also draws a visible 3px focus outline on every control, where the mock has only the browser default. This is better than the mock; keep it.
- **Tab order on the Landing:** Run the sample, Use my own workbook, the current step, Choose a file, then Other sample sheets.

## Findings, ranked by what a judge notices first

1. **Step 2: empty slots look filled, and invalid fields never turn red** (`crop-step2-invalid.png`).
   - The slot placeholders ("F2", "C2", "D2", "B2") are drawn in the same `--ref-ink` as typed values, so a judge reads the sentence as already filled in.
   - Pressing "Add rule" after typing one value opens "This rule needs a fix" with errors such as "Tracker! is not an address Coldspot can read." The message names the sheet with an empty address, because the field was empty, not wrong.
   - The 7 fields marked `aria-invalid="true"` show no red. The mock's invalid field has a `--broken` border, a `#fff7fa` fill and an `.err` line under it.
   - **Fix:**
     - draw placeholders in `--ink-3`, so they read as hints;
     - for an empty slot, say that it is empty (for example "Fill in the cell for ...") instead of "Tracker! is not an address";
     - style `[aria-invalid="true"]` fields as the mock does.
   - Keep the fix screen, its flow and its tests.
2. **Recheck card is broken at phone width, and heavy at 1440** (`crop390-recheck.png`, `crop1440-recheck.png`).
   - At 390px the dashed card is about 560px tall. The drop controls sit at the top, then a large empty area, then "Fixed the sheet? Drop the new file..." stranded near the bottom.
   - At 1440px the card holds a whole second drop zone (icon, text, button and the size limit) beside the text. The mock's `.redrop` is one row: upload icon, "**Fixed it?** Drop the new file here..." text, and the quiet "Choose a file" button.
   - **Fix:** lay it out as the mock's one row at desktop width and as a compact stack at phone width. Keep the existing drop behaviour and copy.
3. **"Use my own workbook" renders in Arial and sits out of line** (`crop-landing-band.png`).
   - It has a computed font-family of Arial and `line-height: normal`, so the button does not inherit the font. Its padding is `0 18px` against the mock's `9px 16px`.
   - Its box runs from y 361 to 402, while Run the sample runs from 347 to 397, so the two buttons don't share a centre line.
   - The mock has both buttons in Plus Jakarta Sans 13 to 15px/700, centred in one row.
   - The same missing `font: inherit` shows on a Step 2 input at 390px.
   - **Fix:** `font: inherit` on all buttons and inputs, and `align-items: center` on the band's button row.
4. **Old ink colour on six text styles.**
   - These have a computed colour of `#1f2328`, the old palette, instead of the mock's `--ink` `#0c2132`:
     - the Landing card headings "Open a sheet" and "What a check finds";
     - the four loop list items;
     - the All clear h1 and its lead line;
     - the bad-file message;
     - the Copy toast.
   - The loop card heading is also 13px/700 uppercase in `#1f2328`. The mock's `.cap` is 12px/700 uppercase, `--ink-2` `#4c6679`, with 0.96px tracking.
   - **Fix:** point the old text colour at `--ink`. If `ghostBacking.fix2.test.ts` pins `--color-text`, change the usage, not the pinned token, and say so.
5. **Compare row values don't line up** (Findings and Finding detail).
   - The labels are 12.8px with 1.024px tracking. The long label "pay after the refund and rebooking" wraps to two lines and pushes its value to y 533, against y 523 in the other two boxes.
   - The mock's labels are 11.2px/700 uppercase on one line, and all three values sit on one line at 18.4px. The app's values are 16.8px.
   - **Fix:**
     - labels at the mock's 11.2px with 0.784px tracking;
     - values at 18.4px;
     - each box as a grid that pins the value to the bottom, so a wrapped label never shifts it.
6. **Finding detail header pill.**
   - The pill reads "BROKEN AT TRACKER!M21" in IBM Plex Mono uppercase, 216px wide.
   - The mock has a sans "BROKEN" heat pill (73px, Plus Jakarta 11.2px/800) and a separate mono ref chip for `Tracker!M21`.
   - The lead sentence is 17px/700; the mock's `.means` is 20px/700.
   - **Fix:** split the pill into a sans pill and a ref chip, keeping the accessible text that tests read (for example a visually hidden " at "), and set the lead at 20px.
7. **Findings card opens with an orphan neutral pill.**
   - The card starts with a lone "1 broken" pill at the top right (`#0c2132` on `#f3f7fb`), with the "BROKEN (1)" label on the next line.
   - The mock puts the heading and the pills on one row, and colours each pill by status: broken `#d61f5b` on `#fde8ef`, holds `#0f8a60` on `#def4ea`, can't test `#ad6800` on `#fff0d8`.
   - **Fix:** colour the pills by status, and put them on the same row as the "Broken (1)" label.
8. **The finding card says its numbers twice.** The prose line "Tracker!M21 was $6,701.93 before the refund and $10,052.89 after the refund and rebooking." sits directly above the compare row with the same three figures. The mock has no prose line there.
   - **Fix:** keep the sentence for tests and screen readers, but make it the muted small line under the compare row, or visually hidden if no test reads its position.
9. **Step 2 at phone width looks unfinished** (`live390-step2.png`).
   - The existing rule's Change and Remove buttons wrap onto two separate lines under the sentence.
   - The "Kind of rule" picker is native browser radios, with a plain fieldset legend outside the panel.
   - **Fix:**
     - Change and Remove side by side under the sentence;
     - the radios styled with the tokens (`accent-color: var(--cold)`, rows in `--surface-2` with radius 12);
     - the legend styled as the mock's `.cap`.
   - Template tiles stay out of scope.
10. **Landing phone margins differ from every other screen.** At 390px the Landing band and cards are inset 40px (cards 310px wide). Findings and the other screens use 12px (cards 366px wide), and the mock uses 16px in the band and 12px for cards.
    - **Fix:** one phone inset for every screen.
11. **Bad-file state shows two heat buttons and two "choose" buttons** (`crop-bad-file.png`).
    - The error panel has a heat "Choose another file", while Run the sample is already heat in the band. The mock's rule is one heat button per view.
    - The drop zone's "Choose a file" sits right under it, doing the same thing.
    - **Fix:** make the error's button quiet. If no test pins it, drop the duplicate.
12. **Footer has no links.** It is one line of text. The mock's footer row has "Built with **Kiro**" and "Source on GitHub" as links.
    - **Fix:** link "Kiro" to kiro.dev and add "Source on GitHub" pointing at the public repository URL in package.json or the README. Keep the GPLv3 and invented-sample text.
13. **Link colour.** Every text link and button (Change, See the details, Back to findings, the disclosures) is `#1a5fc4`; the mock uses `--cold` `#1d6fe0`. `#1d6fe0` on white measures about 4.8:1 (computed, not measured in a browser), which passes AA, so the mock colour can be used. Low priority.
14. **"See the details" is always underlined.** The mock's "See why" is a `.btn.text` in the card's header row, with no underline. Low priority.
15. **Step tracker type.** The step labels are 600 weight; the mock's are 700. The Landing's current tile is 64px tall with no second line; the mock's is 52px without a sub line. Low priority.
16. **Preview grid clips the ghost value at phone width.** At 390px the ghost cell shows "$10,0" and the grid does not scroll. The mock clips too.
    - **Fix:** `overflow-x: auto` on the frame, so the value can be read. Low priority.

## Not covered

- The workbook map and the Checking meter: group 18.
- The mock's marketing copy and Step 2 template tiles: owner decision.
- Hover on touch devices, and other browsers: only Chromium was used.
