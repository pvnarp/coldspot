# Strict visual review, round 1: live site against the round 9 mock

Reviewer: Claude Code, 2026-12-04, at the owner's request. Kiro fixes these under
`.kiro/specs/cold-read-design`.

## How it was done

- **Live site:** coldspot-app.netlify.app, deployed from main `e80566a` (PR #110).
  - Chromium at a 1440 x 900 viewport, full-page shots.
  - Every screen was reached by clicking the real demo path: Landing, Run the sample, Checking, Overview, Findings, Finding detail and Copy, Step 2 from the tracker, then Step 1, the "Planted pair: clean copy" sample, Check rules and All clear.
  - The Checking screen was held on screen by delaying engine worker messages 4 seconds; nothing else was changed.
- **Mock:** `docs/design/cold-read-mock.html`, rendered in the same browser with each 1280px frame widened to 1440px.
- **Files:** `live-<screen>.png` and `mock-<screen>.png` sit next to this file.
- **Method:** each pair was compared by eye. Boxes, type, colours, radii and shadows were measured with `getComputedStyle` and `getBoundingClientRect` on both sides; the numbers below come from those measurements.
- **Skipped, as already decided by the owner:**
  - mock-only marketing copy: the eyebrow line, the "Runs in your browser" badge, the judges links, "Why it exists", the case story and the "Real result" panel text;
  - Step 2's template tiles.
  - Copy differences, such as "Open a sheet" against "Add a workbook", are not counted.
- **Limit:** this is a review by eye plus measurements at one width, 1440px. Phone width was not reviewed in this round.

## Clicks

Every click on the demo path did what it should and landed on the right screen.
- Copy put `Tracker!B19 = 10000000`, `Tracker!B20 = -5000000` and `Tracker!B21 = 5000000` on the clipboard.
- The status line said "Copied the breaking input".
- There were no console errors and no CSP violations.

One state is wrong; see 2.1.

## 1. Every screen (shared parts)

1. **Band content width.** The live band content sits in a 1120px box: brand, hero, tracker and track run from x 160 to 1280. The mock's band content runs the full frame with 32px side padding, from x 33 to 1407. The tracker steps are 367px wide live and 451px in the mock.
2. **Tracker step height.** Live steps are 52px tall, and the current step is a 52px white pill. Mock steps are 64px tall. The current step's circle is 28px with the heat gradient, and the label is set larger.
3. **Reading column.** Live cards are 760px wide, at x 340. The mock's cards are 712px wide, at x 364: `.body.flow` is a 760px max width with 24px padding.
4. **Card heading line height.** Live h2 headings and card titles are 24px on a 30px line. The mock's are 24px on a 38.4px line, so the mock has more air under each card title.
5. **Footer.** The live footer is one line of centred small text under the column. The mock's `.appfoot` is a row the width of the column: "Built with Kiro" on the left, links on the right. Keep the app's own credit text and links, laid out as that row.

## 2. Step 2, Say what should hold (`live-step2.png`, `mock-step2.png`)

1. **Wrong state on the tracker.** When you go back to Step 2 from a result, the current Step 2 circle shows a check mark on the heat gradient. In the mock, the current step always shows its number ("2"), and only done steps that are not current show a check. *This is the most visible error on the screen.*
2. **Action row.** Live, "Check rules" is a lone heat button at the bottom left of the card. The mock ends the card with a row over a top divider: a text button on the left ("Add another rule") and the heat button on the right ("Check this rule"). Use the app's own buttons and text in that layout.
3. **Card height.** The live card is 1708px tall against the mock's 719px. Every template is open with its range rows ("Try values for the cell from ... to ... in steps of"). The mock keeps range settings under a "How far to test" disclosure. Template tiles stay out of scope. If the range rows can move under a disclosure without a test or behaviour change, do it; otherwise record why not.
4. **Cell slots.** The live slots are pale boxes with grey placeholder text ("F2", "C2"). The mock's slots are ref chips: `--ref-bg` fill, `--ref-ink` text, 1px `#9cc7e4` border, a caret, and text as dark as the sentence. The live placeholder text is too faint next to the sentence.
5. **The rule row at the top** (the existing rule with Change and Remove) has no counterpart in the mock. Keep it, but align its padding and radius with the mock's `.sentence` panel (radius 12, `--surface-2`).

## 3. Landing (`live-landing.png`, `mock-landing.png`)

1. **Hero layout.** The mock's band is a two-column hero grid, `.herogrid` (1.25fr and 1fr, 40px gap at 900px and wider). The headline, intro and buttons sit on the left, and a white card sits on the right (`aside.loop`, 593 x 245, radius 18, shadow). The live band has one column with empty space on the right half. Fill the right column with the app's existing "What a check finds" content styled as the mock's `.loop` card, so the band reads like the mock. The marketing text of the "Real result" panel stays out of scope.
2. **Second band button missing.** The mock has "Use my own workbook" beside Run the sample: a 41px pill with a white outline, `.btn.onband`. Live has no second button. A `<label>` tied to the existing file input, styled as that pill, needs no new wiring.
3. **Run the sample size.** It is 146 x 44 live and 181 x 50 in the mock, which also has a play icon before the text. The mock's heat button is larger in padding and height.
4. **Drop zone placement.** Live, the drop zone is its own dashed white card and "Other sample sheets" is a separate pink-to-lavender gradient card. In the mock, both sit inside one white card titled with an h2: the dashed drop area first, then "Or pick a sample" as a small disclosure. Inside that disclosure the samples are a 2-column grid of white tiles (radius 12, 1px line border).
5. **Privacy line.** Live, "Your file is read in this browser..." is loose text under the cards. In the mock, the matching line sits inside the drop area, under its title.

## 4. Overview (`live-overview.png`, `mock-overview.png`)

1. **Workbook map card.** The live map is a tall panel, 696 x about 900. Its tiles are about 7px, packed in the top left, and the panel is mostly empty. The mock's map card has:
   - an h2, "Workbook overview", with sheet chips on the right;
   - a compact grid of about 18px tiles with column letters and row numbers;
   - beside the grid, a column of rule cards (dot, rule result, one line);
   - the legend under the grid.

   The live map is also preceded by a stats box ("189 of 189 formula cells can be tested" in bold mono) and a "TRACKER" label. Restyle the existing map to the mock's proportions: tile size, gaps, headers if the data has them, the rules beside it at 700px and wider, and no large empty panel. Keep the map's data and behaviour.
2. **Verdict card content.** Live, the verdict is the counts sentence "Broken: 1. Holds: 0. Can't test: 0. Needs a fix: 0." at 20px/700. The mock's verdict is a lead sentence at about 20px/800 with a smaller explanation line under it. Keep the app's own text: a test pins the counts sentence. Match the mock's type sizes, the ghost tile and the 648px inner panel with `--sh-1`.
3. **File line position and detail.** Live, the file line sits above the verdict, in sans, with only the file name. The mock's file line sits under the verdict:
   - a status dot, then the file name in mono;
   - then a muted detail (sheet and formula cell count);
   - then a "Change" text link.

   Keep the file-name element's exact text, and put the detail and the link in sibling elements if the app has that data and a Step 1 action.
4. **View switch.** It is 249 x 52 live, with buttons 44px tall, and the visible text says "Overview (current)". The mock's switch is 202 x 46, says "Overview" and "Findings 3" (the count in a lighter weight), and shows the current state only by fill. Keep "(current)" for screen readers as visually hidden text, and show the findings count if the app has it.
5. **Rules list on Overview.** Live, the Overview card ends with a "Rules" h2, the full finding card with the ring, a "Holds means..." note and a "See why it breaks" heat button. The mock's Overview has none of this: its rules show as the small cards beside the map. Keep the content, and style it to sit beside or under the map the way the mock does, without the full ring card.
6. **Recheck row.** The mock shows the dashed "Fixed it? Drop the new file here..." row on Overview, as its own dashed card under the map card. Live shows it only on Findings, inside the card.

## 5. Findings (`live-findings.png`, `mock-findings.png`)

1. **Finding card anatomy.** Live, the finding is a sentence, a small "Broken" pill with a diamond icon, a prose line ("was ... before ... and ... after"), a ghost and ref chip, and an underlined "See the details" link. The mock's finding card has:
   - a header row: the solid heat "BROKEN" pill (white text on the heat gradient), the cell ref chip, and a right-aligned "See why" link;
   - the rule sentence with each cell ref as a mono ref chip;
   - the three-box compare row: Expected, Actual tinted raspberry, Off by;
   - "Where it breaks": a small sheet preview grid with the glowing ghost cell.

   The compare numbers and the breaking input already exist on Finding detail. Show the compare row on the finding card, and build the preview grid from the breaking input cells and the broken cell (`td.ghost`: cold border, frost glow, ghost icon, mono value).
2. **Lead card.** The mock keeps the same verdict card as Overview at the top of Findings. Live, Findings' lead card holds only the "Findings" h1 and the file line, a 139px card with little in it.
3. **Findings heading.** The mock's second card starts with an h2, "Findings", and count pills on the right ("1 broken", "1 holds", "1 can't test"). Live shows a small "BROKEN (1)" label.
4. **Bottom of the card.** The mock ends the card with a row: muted text on the left and the heat button on the right ("Add a rule"). Live has a lone "See why it breaks" heat button under the finding, then the recheck drop zone inside the card.
5. **Recheck row.** Live, the drop row is inside the findings card, with a separate label line above it. The mock's is its own dashed card under the findings card, in one row: icon, "Fixed it? ..." text, then the quiet "Choose a file" button.

## 6. Finding detail (`live-detail.png`, `mock-detail.png`)

1. **Two cards, not one.** The mock splits the detail into a summary card (712 x 521) and a second card (712 x 637) with "Where it breaks" and the smallest breaking input. Live is one 1109px card.
2. **Header.** The mock opens with a "Back to findings" text link at the top, then the heat "BROKEN" pill and ref chip. The rule is a 17px/700 lead sentence, with the rule text under it as small text with ref chips. Live opens with the rule as a 24px/800 h1 over three lines, a mono "Broken at Tracker!M21" line, then a 20px/700 sentence. The live top is heavier and longer.
3. **Compare row.** Live has three boxes in a 2-column grid: "pay before the refund", "pay after...", and "Off by" alone on a second row. The mock has one row of three, with Actual tinted raspberry and its value in `--broken`. Labels in the mock are small caps (EXPECTED, ACTUAL, OFF BY); live labels are sentence case at 13px.
4. **Before and after.** Close to the mock. The mock's panels show one summary line each plus the result. Live lists every input cell. Keep the app's content.
5. **Where it breaks.** Missing live: the mock's sheet preview grid with the glowing ghost cell (`td.ghost`, 219 x 34). The same build as 5.1.
6. **Breaking input list.** Live rows are mono "Tracker!B19 set to $10,000,000.00". The mock's rows are a ref chip with a role label under it ("Base", "Refund", "Rebooking") on the left and the value on the right.
7. **Copy row.** Live, "Copy the breaking input" sits bottom left with "Back to findings" bottom right. The mock puts a row under the input list: "Paste it into the sheet to see the break yourself." on the left, the heat "Copy breaking input" with a copy icon on the right, then the caveat and the "Base amounts tried" disclosure.

## 7. Checking (`live-checking.png`, `mock-checking.png`)

1. **Count line.** Live shows a spinner on its own line, then "0 of 1 rules" in mono at a large size. The mock shows the spinner inline with the file line, then a 20px mono count on the left with "of 4,096 scenarios tried" right-aligned in small muted text, on one line.
2. **Meter.** The live meter is an empty 8px track at 0 percent. Its fill was not seen in this capture, because the shot is at 0 rules done. The mock's meter has a visible fill with the gradient and a 12px track. Show progress within a rule if the engine reports it. Otherwise the meter stays empty for the whole check of a single-rule sample, which is what a judge sees.
3. **Extra lines.** Live repeats the whole rule under "Checking:", and adds "Coldspot tries up to 2,000 scenarios for each rule." The mock has one hint line with a frost dot. Keep the app's text, but use the mock's hint style for the last line.
4. **Card height.** 390px live against 271px in the mock.

## 8. All clear (`live-all-clear.png`, `mock-all-clear.png`)

1. **Same map gap as 4.1, worse.** The planted-clean sample has three sheets, so live shows three tall map panels: Plan, Deals and Statement. They are mostly empty, with a column of tiles at the far left. The mock shows one compact map with sheet chips to switch sheets. Restyle so each sheet's map is compact. Sheet chips are optional, if the existing component allows them.
2. **Verdict card.** Close to the mock: green tint and check tile. But live puts an "All clear" h1 and a heat "Add a rule" button inside the verdict panel. The mock's verdict has only the sentence and its explanation, and the heat button sits in a separate "What next" card at the bottom, opposite a text link. Keep the app's buttons, in the mock's places, if no test pins their order.
3. **File line.** It sits under the verdict, as in the mock. It still lacks the mono name, the detail and the Change link (see 4.3).
4. **Rules list.** Live ends with a "Rules" h2, a held rule row and a note. The mock shows held rules as the small cards beside the map (see 4.5).
