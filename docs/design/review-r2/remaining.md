# Strict visual review, round 2: what still differs

Reviewer: Claude Code, 2026-12-04, after PR #111 (main `029fae7`).
- **Deploy:** the same `dist` went to production with the Netlify CLI (deploy `6b128214391ab15f3d3a9668`).
- **Method:** the same as round 1 (`../review-r1/deltas.md`): live site at 1440 x 900, reached through the real demo path. The mock frames are unchanged, so compare against `../review-r1/mock-<screen>.png`. The round 2 live shots are `live-<screen>.png` here.
- **Out of scope, as before:** mock-only marketing copy and Step 2's template tiles.

## Live checks

- **This build is live.** The live `index.html` loads the same asset files as the local `dist` (`index-BwZ72Di0.js`, `index-CZV6CSZl.css`). The CSP header is intact: `style-src 'self'` and no remote sources.
- **The demo path works.** Every click landed on the right screen:
  - Landing, Run the sample, Checking, Overview, Findings, Finding detail;
  - Copy, which put the breaking input on the clipboard and said "Copied the breaking input";
  - Step 2, Step 1, the planted-clean sample, Check rules and All clear.
- **No errors:** none in the console and no CSP violations.

## Closed since round 1

Each of these was checked by eye on the live pairs:
- **Tracker:** the current step shows its number. The band and tracker run full width, the steps are 64px, and the column is 712px.
- **Landing:** the two-column hero with the loop card, "Use my own workbook", the larger Run the sample with its icon, and the drop zone and samples in one card.
- **Results:** the file line with its detail and Change link, and the view switch with its count.
- **Finding card:** the BROKEN pill, the compare row, and the "Where it breaks" preview with the glowing ghost cell.
- **Finding detail:** two cards with a compare row of three.
- **Footer:** a row.

## Still different, most visible first

### Overview
1. **The workbook map still does not read like the mock's grid.**
   - The tiles are about 7px, in irregular clusters.
   - There are no column letters, row numbers or sheet chips.
   - The panel is wider than its tiles, so it shows empty space.

   Kiro recorded why: the map data has no cell addresses, and two e2e tests pin the ghost marker to the 14px tile. *This is the largest remaining gap. It needs a data change, the addresses, not just CSS.*
2. **Stats text above the map.** The map card opens with the mono "189 of 189 formula cells can be tested", two caption lines and per-sheet captions. The mock has none of this.
3. **The rules column holds the full finding.** It shows the sentence, a prose line, a link and a heat "See why it breaks" button. The mock shows short rule cards: a dot, "Rule 1 broke", and one line.
4. **Verdict text.** The verdict is still the counts sentence, "Broken: 1. Holds: 0. Can't test: 0. Needs a fix: 0.". The mock leads with a result sentence and an explanation line. A test pins the counts text.
5. **No recheck card.** The dashed "Fixed it?" card is not on Overview. Tests pin its absence.

### Checking
1. **The meter stays empty.** The sample has one rule, and progress is reported per rule, so the bar sits at 0 for the whole check and the count reads "0 of 1 rules". The mock shows a moving gradient fill and "2,540 of 4,096 scenarios tried". A judge sees an empty bar. *Closing this needs per-scenario progress from the engine worker.*
2. **Duplicated rule text.** The full rule is repeated under "Checking:". The mock has one hint line.

### Findings
1. **Orphan count pill.** The second card opens with a lone "1 broken" pill at the top right, with no heading beside it. The mock pairs the pills with an h2, "Findings". The "BROKEN (1)" label is still under the pill.
2. **The finding repeats its numbers.** The prose line ("was $6,701.93 before ... after") still sits above the compare row, which already shows those figures.
3. **Plain rule sentence.** It has no ref chips, because tests read the sentence as one string.

### Finding detail
1. **Heavy header.** The rule is still a bold two-line h1 at the top, then the file line, then a combined pill, "BROKEN AT TRACKER!M21". The mock opens with a "Back to findings" link, a short pill and ref chip, then a 17px lead sentence.
2. **Input rows.** The breaking input rows are mono lines such as "Tracker!B19 set to $10,000,000.00". The mock shows a ref chip with a role label on the left and the value on the right.
3. **Copy row.** Copy sits bottom left, with Back to findings on the right. The mock has a row: "Paste it into the sheet..." on the left and the Copy pill with an icon on the right. `FindingDetail.test.tsx` pins the order.

### All clear
1. **Map panels.** The three per-sheet maps (Plan, Deals, Statement) are still tall, sparse panels. Deals is a single tile column in a wide box. This is the same root cause as Overview 1.
2. **Verdict panel.** It still holds an "All clear" h1 and the "Add a rule" heat button. The mock has a sentence and explanation only, with the button in a separate "What next" card. `AllClear` tests pin it.

### Step 2
1. **Card height.** The card is still about 1,660px against the mock's 719px. Every template is open with its range rows. Template tiles are out of scope, and the range rows stay visible because hiding them hides validation errors.
2. **Slot chips.** The slots are now ref-tinted chips, but they have no caret, and their placeholder text is still faint.

## Not judged here

- **Phone width:** not reviewed in either round.
- **Method limits:** this round is by eye on the pairs, with measurements only for the map panels. Exact pixel values were not re-measured for every element.
