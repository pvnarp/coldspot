# Requirements Document

## Introduction

Coldspot tests a spreadsheet's real formulas against plain-English rules. Spec 1 (`.kiro/specs/workbook-import-formula-runner/`) opens and evaluates a workbook. Spec 2 (`.kiro/specs/rules-check/`) checks rules. Spec 3 (`.kiro/specs/guided-check-ui/`) is the guided flow: the three Steps, their Screens and their behaviour. All three are built and none of them changes in this spec. Spec 3's files are not edited.

This spec is the visual design only. It restyles the existing Screens to the owner's locked round 9 mock, "Coldspot UI Directions", in the Cold Read design language. The mock is kept in the repository as `docs/design/cold-read-mock.html` (the Mock). The Mock is a transcription of the owner's artifact: its CSS holds the locked tokens and every component, and its script builds seven screens with the ids `scr-start`, `scr-rule`, `scr-checking`, `scr-overview`, `scr-results`, `scr-detail` and `scr-all-clear`.

What changes: colours, type, space, radii, shadows, gradients, the shape of the page (a thermal band with white cards that overlap it), and the markup wrappers and classes the styles need. What does not change: the app's text, the behaviour of every control, the roles, `aria-*` attributes, test ids and class names that existing tests use, the Screen a given state shows, and the engine, workers and rules code.

The Mock marks some of its content as mock data or review notes, not app copy. The app keeps its own real text for all of it (design.md, "Out of scope"). Where the Mock and the app differ in words, the app's words stay and the Mock supplies the look only.

The production Content Security Policy (`src/security/csp.ts`) does not change. No dependency is added. The design is light only.

Nothing in this document records a run, a test result or a verification. Contrast ratios quoted in design.md were computed with a short script on 2026-12-04 from the token values and are not a browser measurement.

Out of scope for this feature:

- Any change to spec 1, spec 2 or spec 3 behaviour, text or data, and any edit to a spec 3 file under `.kiro/specs/guided-check-ui/`.
- A dark theme.
- A new dependency, a remote font, a remote image, a CSS framework or a CSS-in-JS package.
- Changing a text input to a select box, or any other behaviour change that the Mock's markup suggests (design.md, "Out of scope").
- Editing or deleting an existing test. If an existing test pins something this spec needs to change, the task stops and says why (design.md, "Conflicts with existing tests").

## Glossary

Terms of spec 1, spec 2 and spec 3 are used with the meaning given in their glossaries. The ones this spec relies on are listed first: Coldspot_App, Screen, Step, Step_Track, Top_Band, Heat_Button, Run_Sample_Button, Landing, Say_Screen, Fix_Screen, Checking_Screen, Overview, Results_View, Finding_Detail, All_Clear_State, Drop_Zone, Workbook_Map, Ghost_Marker, Recheck_Row, Footer_Credit, Breaking_Input, Rule_Template, Cell_Slot, Design_Tokens, Gate, Browser_Guided_Test.

- **Mock**: The file `docs/design/cold-read-mock.html`. A design reference, not part of the app build.
- **Mock_Screen**: One of the seven `.frame` elements of the Mock, named by its id.
- **Cold_Read**: The design language of the Mock.
- **Locked_Token**: A custom property that the Mock declares on `.cr`, in its sections Color, Type, Space, radius, depth and Motion. The list is in design.md, "Locked tokens". Names and values are exact.
- **Derived_Token**: A custom property that this spec adds to `tokens.css` for a raw colour, gradient or shadow value that the Mock writes inline in a component rule. Its value is copied from the Mock. The list is in design.md, "Derived tokens".
- **Companion_Token**: A Derived_Token whose value is not copied from the Mock. It exists because a Locked_Token pair fails WCAG AA for text, and it is used for text or for the fill behind text in place of the failing token. The list is in design.md, "Companion tokens". Each use is recorded in `docs/design/README.md`.
- **Alias_Token**: One of the old token names of `src/app/styles/tokens.css` (`--color-text`, `--tint-broken` and the rest), kept as `var(--new-name)` so that existing tests and stylesheets still resolve.
- **Thermal_Band**: The full-width strip at the top of a Screen, painted with `--thermal`, holding the brand mark, the hero where the Screen has one, the Step_Track and its track.
- **Step_Track_Line**: The thin track under the step tracker inside the Thermal_Band, filled to one third, two thirds or all of its width for Step 1, 2 or 3.
- **Reading_Column**: The single column under the Thermal_Band, at most 760px wide, that holds the cards of a Screen.
- **Card**: A white block with `--r-card` corners and `--sh-2`, that overlaps the Thermal_Band by a negative top margin.
- **Heat_Gradient_Button**: A pill button filled with `--heat` (or its Companion_Token where the label is white text), the single Heat_Button of a Screen.
- **Side_By_Side_Check**: The screenshot comparison of design.md, "Verification": the production build next to the Mock, one Mock_Screen at a time.
- **Style_Attribute**: A `style="..."` attribute on a rendered element.

## Requirements

### Requirement 1: Locked colour tokens

**User Story:** As the owner, I want the colours of the locked mock in one place in the app, so that the app looks like the mock and no colour is chosen twice.

#### Acceptance Criteria

1. THE file `src/app/styles/tokens.css` SHALL declare each of these colour custom properties with exactly the value the Mock declares: `--ink`, `--ink-2`, `--ink-3`, `--bg`, `--surface`, `--surface-2`, `--line`, `--frost`, `--cold`, `--raspberry`, `--tangerine`, `--deep`, `--broken`, `--broken-bg`, `--holds`, `--holds-bg`, `--cant`, `--cant-bg`, `--ref-bg` and `--ref-ink`.
2. THE colour values SHALL be those of design.md, "Locked tokens", compared as lower-case text after removing white space.
3. WHEN the page is rendered, THE page background SHALL be `--bg` and the default text colour SHALL be `--ink`.
4. THE Design_Tokens SHALL be declared on `:root`, because the Coldspot_App has no `.cr` wrapper, and the existing declaration `color-scheme: light` SHALL stay.
5. THE word "ref" in the Mock, the pill for a cell reference, SHALL be a class of the app with the colours `--ref-bg` and `--ref-ink` wherever the app shows a Cell_Label inside a sentence.

### Requirement 2: Gradient tokens

**User Story:** As the owner, I want the three gradients of the mock, so that the band, the heat buttons and the broken ring look the same.

#### Acceptance Criteria

1. THE file `src/app/styles/tokens.css` SHALL declare `--thermal`, `--heat` and `--ring` with exactly the values the Mock declares.
2. THE Thermal_Band SHALL use `--thermal` as its background.
3. THE gradient `--ring` SHALL be used for the border of a broken finding and for no other element.
4. THE gradient `--heat` SHALL be used for the heat pill buttons, the number circle of the current step and nowhere else, except where Requirement 24 requires the Companion_Token for white text.
5. No stylesheet other than `tokens.css` SHALL contain a gradient with a literal colour. Other stylesheets SHALL name a gradient token.

### Requirement 3: Type tokens

**User Story:** As the owner, I want the two typefaces and the size scale of the mock.

#### Acceptance Criteria

1. THE file `tokens.css` SHALL declare `--f-sans`, `--f-mono`, `--fs-12`, `--fs-13`, `--fs-15`, `--fs-18`, `--fs-24` and `--fs-34` with exactly the values of the Mock.
2. THE Coldspot_App SHALL set body text in `--f-sans` (Plus Jakarta Sans) at `--fs-15`, with line height 1.6, and with tabular figures (`font-variant-numeric: tabular-nums`).
3. THE Coldspot_App SHALL set every number, cell reference, money figure, sheet grid, key label and code-like text in `--f-mono` (IBM Plex Mono) where the Mock does.
4. THE fonts SHALL stay self-hosted woff2 files under `public/fonts/` loaded by `src/app/styles/fonts.css`. No stylesheet SHALL load a font from another origin.
5. THE old font tokens `--font-body` and `--font-mono` SHALL stay as Alias_Tokens of `--f-sans` and `--f-mono`.

### Requirement 4: Space, radius and depth tokens

**User Story:** As the owner, I want the spacing, corners and shadows of the mock.

#### Acceptance Criteria

1. THE file `tokens.css` SHALL declare `--s1`, `--s2`, `--s3`, `--s4`, `--s5`, `--s6` and `--s8` with exactly the values of the Mock (4, 8, 12, 16, 20, 24 and 32 pixels).
2. THE file `tokens.css` SHALL declare `--r-card`, `--r-inner`, `--r-field` and `--r-pill` with exactly the values of the Mock (18px, 12px, 10px and 999px).
3. THE file `tokens.css` SHALL declare `--sh-1`, `--sh-2`, `--sh-heat` and `--glow-cold` with exactly the values of the Mock.
4. A Card SHALL use `--r-card` and `--sh-2`. A Heat_Gradient_Button SHALL use `--r-pill` and `--sh-heat`. An input, select or text field SHALL use `--r-field`. An inner tile, such as a comparison cell or a template tile, SHALL use `--r-inner`.
5. THE glow `--glow-cold` SHALL be used on the ghost tile of the Workbook_Map and on no other element.

### Requirement 5: Motion tokens and reduced motion

**User Story:** As a visitor who asks for less motion, I want no movement, and as the owner I want the mock's timing where motion is allowed.

#### Acceptance Criteria

1. THE file `tokens.css` SHALL declare `--t-fast`, `--t-base`, `--t-enter`, `--stagger` and `--ease` with exactly the values of the Mock (150ms, 300ms, 450ms, 120ms and `cubic-bezier(.2,.7,.2,1)`).
2. THE stylesheets SHALL use a `transition` or `animation` only inside `@media (prefers-reduced-motion: no-preference)`, and WHEN the visitor asks for reduced motion, THE page SHALL show no movement and no animated spinner element, as spec 3 Requirement 16 states.
3. THE stylesheets SHALL use no duration above 200ms in a `transition` or `animation`, because `src/app/styles/styles.test.ts` fails on any such duration. Therefore only `--t-fast` is used for a transition. The tokens `--t-base`, `--t-enter` and `--stagger` are declared and not used until the owner allows a change to that test (design.md, "Conflicts with existing tests").
4. THE shine animation of the big meter (1.4 seconds) SHALL NOT be built, for the reason of criterion 3.

### Requirement 6: Token architecture

**User Story:** As a maintainer, I want one definition of each value, so that a change to the design is a change to one file.

#### Acceptance Criteria

1. THE file `tokens.css` SHALL hold every colour, gradient, shadow, size, space, radius and duration of the app as a custom property, and each value SHALL be written once. A Derived_Token or Alias_Token that has the same value as another token SHALL be written as `var(--other)`.
2. THE old palette (`--color-page`, `--color-surface`, `--color-text`, `--color-text-muted`, `--color-border`, `--color-link`, `--color-focus`, `--color-heat`, `--color-on-heat`, the `--tint-*` tokens and the `--tile-*` tokens) SHALL be replaced: each old name SHALL stay only as an Alias_Token of a Locked_Token, Derived_Token or Companion_Token, and no old hex value SHALL remain.
3. EVERY existing test that reads `tokens.css` (design.md, "Existing tests that read the stylesheets") SHALL still pass without a change to the test.
4. EVERY stylesheet under `src/app/styles/` other than `tokens.css` SHALL contain no hex colour, no `rgb`, `rgba`, `hsl` or other colour function, and no colour name. A colour SHALL be written as `var(--name)`.
5. THE file `tokens.css` SHALL declare each Derived_Token with the value that the Mock writes for it, and SHALL name each Companion_Token in a comment that says which Locked_Token it replaces and why.

### Requirement 7: Thermal band, brand mark and hero

**User Story:** As a visitor, I want a strong, recognisable top of the page, as in the mock.

#### Acceptance Criteria

1. THE Top_Band of every Screen SHALL be the Thermal_Band: background `--thermal`, white text, padding 28px 32px 104px, and a vertical gap of 20px, as the Mock's `.band` after round 4.
2. THE Thermal_Band SHALL hold, in order, the brand row (the mark in a rounded 30px tile with a translucent white fill, and the name "Coldspot" at weight 800), the hero where the Screen has one, the Step_Track and the Step_Track_Line.
3. WHERE the Landing shows its headline, THE headline SHALL be the hero inside the Thermal_Band: weight 800, tight letter spacing, a maximum width of 20 characters, balanced wrapping, and a size that grows with the viewport between 1.5rem and 2.6rem.
4. THE Landing's audience sentence SHALL sit under the hero inside the Thermal_Band in white text at `--fs-15`, with a maximum width of 64 characters.
5. THE Thermal_Band of the Mock's badge "Runs in your browser", tagline and "For judges" links SHALL be built only where the app already has that text. The app SHALL add no new copy for them.
6. THE hero SHALL stay an `h1` and SHALL stay inside the document's focus handling, so that spec 3 Requirement 16, criterion 13 (focus moves to the Screen heading) still holds.

### Requirement 8: Step tracker inside the band

**User Story:** As a visitor, I want to see the three steps as in the mock, with each step's number shown once.

#### Acceptance Criteria

1. THE Step_Track SHALL be drawn inside the Thermal_Band as three tiles in a row with a gap of 10px. The current step SHALL be a white tile with dark text and a shadow, a done step SHALL be a tile with a translucent white fill (alpha 0.08) and white text, and a step not yet reached SHALL look like a done step without its mark.
2. THE number circle of a step SHALL be 28px wide with a 2px translucent white ring. For the current step it SHALL be filled with the heat gradient and carry a white number. For a done step it SHALL be filled with translucent white and carry a check mark in `--cold`. For a step not yet reached it SHALL carry its number.
3. EACH step's number SHALL appear once in the visible text of the page. WHILE the page is rendered, a visitor SHALL see "1", "2" and "3" once each in the Step_Track, and SHALL NOT see "1 1 Open a sheet".
4. THE accessible name of each step SHALL still say the step, its number and its state, for example "1 Open a sheet, done", and `aria-current="step"` SHALL stay on the current step.
5. THE step label text in the DOM, and the data of `stepsFor` (`src/app/guided/stepTrack.ts`), SHALL stay "1 Open a sheet", "2 Say what should hold" and "3 See what breaks".
6. THE small line under each step name SHALL show the file name for the first step and the rule count for the second step (for example "2 rules") where the app has that text, and SHALL be empty and hidden otherwise.
7. THE Step_Track_Line under the tiles SHALL be 4px high, translucent white, with a white fill of one third, two thirds or the whole width for Step 1, 2 or 3.
8. AT phone width, THE Step_Track SHALL show the number circles of all steps and the name of the current step only, as the Mock's narrow rules.

### Requirement 9: Reading column and cards

**User Story:** As a visitor, I want one calm column of white cards, as in the mock.

#### Acceptance Criteria

1. THE page body under the Thermal_Band SHALL be one column at most 760px wide, centred, with 24px side padding, 24px between cards and 56px at the bottom.
2. THE first Card SHALL overlap the Thermal_Band: the column SHALL have a top margin of -72px (-64px at phone width), so the card sits on the band.
3. A Card SHALL be white (`--surface`), with `--r-card` corners (20px for the cards of the column, as the Mock's `.flow .card`), `--sh-2`, 32px padding and 24px between its children (22px by 20px and 20px at phone width).
4. A Card heading (`h2`) SHALL be `--fs-24`, weight 800, with letter spacing -0.02em (`--fs-18` at phone width).
5. THE small capital headings (`h3` and the caption class) SHALL be `--fs-12`, weight 700, upper case, letter spacing 0.08em, in `--ink-2`.
6. THE page SHALL hold no horizontal scroll at any width from 320px up, except inside a sheet preview or a map that the Mock scrolls on purpose.

### Requirement 10: Buttons

**User Story:** As a visitor, I want one clear main action on each screen.

#### Acceptance Criteria

1. A Heat_Gradient_Button SHALL be a pill with `--heat` (or its Companion_Token), white text, weight 700, `--fs-13`, padding 9px 16px, and `--sh-heat`. WHEN the pointer is over it and motion is allowed, it SHALL rise by one pixel using `--t-fast`.
2. A disabled Heat_Gradient_Button SHALL have a flat grey fill (the Mock's `#c9d6e0` as a Derived_Token), no shadow and the not-allowed cursor. Disabled controls are exempt from the contrast requirement.
3. A quiet button SHALL be white with a 1px `--line` border and `--ink` text, with a `--cold` border on hover. A text button SHALL have no fill and `--cold` text.
4. A button on the band that is not the main action SHALL be transparent with a white 0.55 border and white text.
5. A Screen SHALL show at most one Heat_Gradient_Button. Where the Landing's Run_Sample_Button sits in the band, it is that Screen's one heat button, and the "Use my own workbook" button SHALL be the on-band outline button.
6. EVERY button SHALL keep the focus ring of the app (`--focus-ring`) visible on keyboard focus, and the ring SHALL meet 3:1 against its surroundings.
7. THE Run_Sample_Button SHALL be 15px text with padding 12px 22px, as the Mock's `.band .cta .btn.heat`, with the play icon where the app draws one.

### Requirement 11: Drop zone and sample disclosure

**User Story:** As a visitor, I want the drop area and the sample list to look as in the mock.

#### Acceptance Criteria

1. THE Drop_Zone SHALL have a dashed 1.5px border, `--r-inner` corners, a transparent fill, 28px by 24px padding, centred content, and a 40px icon tile (`--ref-bg` fill, `--cold` icon) with the upload icon.
2. THE Drop_Zone border SHALL turn `--cold` on hover and while a file is dragged over it, using `--t-fast` only where motion is allowed.
3. THE sample list SHALL sit inside a disclosure whose summary is a `--cold` text with a 18px rounded square showing "+" when closed and a minus sign when open. THE disclosure's marker SHALL be drawn by CSS and SHALL NOT change the summary's accessible name.
4. EACH sample SHALL be a white tile with a 1px `--line` border, `--r-inner` corners, the name in bold `--fs-13`, the description in `--ink-2`, and, for a sample that has a source note, a small pill with `--surface-2` fill. THE list SHALL be one column at phone width and two columns at 561px and wider.
5. THE Hero_Sample and the sample treatment of Requirement 16, criterion 3, SHALL stay as spec 3 places them.

### Requirement 12: View switch and verdict card

**User Story:** As a visitor, I want to see the verdict first and switch between overview and findings.

#### Acceptance Criteria

1. THE view switch (spec 3's ViewSwitch) SHALL be a pill with a white fill, `--sh-2`, 4px padding, and two buttons. The pressed button SHALL be `--ink` with white text. The Findings button SHALL show the finding count in the monospace face at 0.75 opacity.
2. THE verdict card (spec 3's verdict chip block of the Results_View and Overview) SHALL be a Card holding a tinted verdict block: a gradient from `#fff1f5` through `#fde6ef` to `#eef6ff` (as Derived_Tokens) with a 1px `#f5c9d8` border for a break, 28px padding and a 48px ghost tile at the left.
3. THE ghost tile SHALL be a 48px rounded square with a frost radial fill, a 2px inset `--frost` ring and the ghost icon in the ghost ink colour.
4. THE verdict sentence SHALL be 1.25rem, weight 700, with line height 1.45. THE small line under it SHALL be `--fs-13` in `--ink-2`.
5. THE loaded workbook line under the verdict SHALL show an ok dot (8px, `--holds`, with a 3px `--holds-bg` ring), the file name in the monospace face, the sheet and formula count, and a text button "Change" where the app has that control.
6. AT phone width, THE verdict block SHALL be one column.

### Requirement 13: Findings list, pills and compare row

**User Story:** As a visitor, I want a broken finding to stand out and a held one to stay quiet.

#### Acceptance Criteria

1. A finding that is Broken SHALL have a 2px gradient ring made from `--ring` on a white padding box, a shadow in raspberry at low alpha, 24px padding and 20px gap.
2. A finding that Holds or Cannot be tested SHALL be a slim tile: no border, a `--surface-2` fill, 16px by 20px padding and a 6px gap, with a smaller sentence (`--fs-13`) and summary (`--fs-12`).
3. THE status pills SHALL be 0.7rem, weight 800, upper case, letter spacing 0.07em, fully rounded. A Broken pill SHALL be white text on the heat fill (the Companion_Token, Requirement 24). A Holds pill SHALL use the holds text and `--holds-bg`. A Can't test pill SHALL use the cant text and `--cant-bg`. EACH pill SHALL carry its words, so that status is never colour alone.
4. THE count chips of the findings header SHALL be `--fs-12`, weight 700, pill-shaped, in the matching text colour on `--broken-bg`, `--holds-bg` and `--cant-bg`.
5. THE compare row SHALL be three equal tiles with a 10px gap: Expected (`--surface-2`), Actual (`--broken-bg` fill, `--broken` text colour of the Companion_Token) and Off by (`--surface-2`). Each tile SHALL show an upper-case 0.7rem key and a 1.15rem monospace value that wraps anywhere.
6. AT phone width, THE compare row SHALL be two columns.
7. THE rule sentence SHALL be `--fs-15` at line height 1.55, and each Cell_Label inside it SHALL be the ref pill of Requirement 1, criterion 5.

### Requirement 14: Sheet preview and ghost cell

**User Story:** As a visitor, I want to see the broken cell glow on a small sheet, as in the mock.

#### Acceptance Criteria

1. WHERE the app shows a sheet preview of the broken cell, THE preview SHALL be a bordered, horizontally scrollable table in the monospace face at `--fs-12`, with `--line` borders, a header row in the grid head colour and right-aligned cells.
2. THE broken cell SHALL have a frost radial fill (alpha 0.38 to 0.08), a 2px inset `--frost` ring, weight 600, and the ghost icon at the left of its number.
3. AN input cell SHALL have the input tint (`#fff6ef`) and the input ink (`#8a3b12`), as Derived_Tokens.
4. THE legend under the preview SHALL name each colour in words.
5. IF the app has no sheet preview, THEN THIS requirement SHALL NOT add one (design.md, "Out of scope").

### Requirement 15: Workbook map

**User Story:** As a visitor, I want the map of the sheet to match the mock, with the broken cell glowing.

#### Acceptance Criteria

1. THE Workbook_Map tiles SHALL use these fills as Derived_Tokens: empty `#e2eaf0`, formula `#cde2f4`, typed input `#ffd8c0`, held `#bfe9d4`, can't test `#ffe3b0`.
2. A tile that a rule watches SHALL have a 2px inset `--cold` ring. A tile that a rule moves SHALL have a 2px inset `--tangerine` ring. A tile that cannot be tested SHALL have its fill and a 2px inset `--cant` ring.
3. THE ghost tile SHALL have the frost radial fill, a 2px inset `--frost` ring, `--glow-cold`, and the ghost icon in white. It SHALL stay a pointer target as spec 3 builds it.
4. THE key under the map SHALL use swatches of the same fills and rings, with each label in words, and SHALL show "Broke a rule" for the ghost swatch, or "Held" instead where the Screen is All_Clear_State.
5. THE map SHALL sit in a `--surface-2` box with 14px padding and `--r-inner` corners, and SHALL scroll sideways when it is wider than the column.
6. THE existing tile shapes and hit sizes of `src/app/parts/tileShapes.ts` SHALL not change, and the map SHALL keep drawing tiles as SVG attributes with no Style_Attribute.
7. THE sheet chips above the map SHALL be small pills with a status dot (broken, cant, holds or neutral), with the pressed chip in a `#e3effc` fill and a 1.5px inset `--cold` ring.

### Requirement 16: Landing

**User Story:** As a first-time visitor, I want the front page to say what Coldspot is and let me run the sample at once, as the first mock screen does.

Traces to Mock_Screen `scr-start`.

#### Acceptance Criteria

1. THE Landing SHALL show, inside the Thermal_Band, the app's headline as the hero, the audience sentence, and the Run_Sample_Button as the Heat_Gradient_Button next to the outline button "Use my own workbook" and the privacy note in white text, in this order.
2. THE Landing SHALL show the Step_Track at Step 1 in the band, with the Step_Track_Line at one third.
3. THE Landing's card "What a check finds" SHALL be styled as the Mock's why card and case card: the list of finds as numbered points (`.points`: a 32px rounded number tile in broken, cold or holds colours) where the app has a list, and the app's own sentences "shows" and "not a proof" as the fine print. THE app SHALL NOT add the Mock's three "why it exists" paragraphs, its case story, its judges links or its "Real result" panel, because the app has no such copy.
4. WHERE a sample is offered, THE sample card (the Hero_Sample, if the Landing shows it as a card) SHALL use the demo card treatment: a gradient from `#fff2ec` through `#fde6f0` to `#eaf2ff`, a `#f3cddb` border, `--r-inner` corners and a small upper-case tag pill in `#a0124d`. THE other samples SHALL be in the disclosure of Requirement 11.
5. THE File_Problem, the Drop_Zone and the disclosure SHALL sit in the second card, headed as the app headings are, in the Reading_Column.
6. THE Landing SHALL keep its text, its roles, its test ids and its behaviour, and spec 3 Requirement 2 and Requirement 3 SHALL hold unchanged.

### Requirement 17: Step 2, say what should hold

**User Story:** As a visitor, I want the rule builder to look like a sentence with slots, as in the mock.

Traces to Mock_Screen `scr-rule`.

#### Acceptance Criteria

1. THE Say_Screen SHALL be one Card headed with the Screen's `h2`, followed by the loaded workbook line of Requirement 12, criterion 5.
2. THE template picker SHALL show Rule_Templates as tiles: a 28px icon tile with a monospace glyph, the name in bold `--fs-13`, and the kind in small text, on a `--surface-2` fill with no border. THE pressed tile SHALL have a `#eaf3ff` fill and a 2px inset `--cold` ring, and its icon tile SHALL be `--cold` with white text. THE tiles SHALL fill the row with a minimum width of 200px.
3. THE extra templates SHALL stay behind the app's own "more" control, which SHALL be styled as the Mock's dashed "N more kinds" tile where the app has it.
4. THE sentence SHALL be `--fs-18`, weight 600, with line height 2.45, in a `--surface-2` block with 22px by 24px padding and `--r-inner` corners.
5. EACH Cell_Slot SHALL look like the Mock's slot: monospace 0.9rem at weight 600, `--ref-ink` text, a white fill, a 1.5px border in `--control-line` (the Mock's `#9cc7e4` measures below 3:1 and is not used for a field), 9px corners, and the same look on an `input` as the Mock gives a `select`. A slot with `aria-invalid="true"` SHALL show a `--broken` border, the bad fill `#fff7fa` (`--bad-bg`) and the `--broken-ink` text colour.
6. A hint SHALL be a line with an 8px `--frost` dot at the left, in `--ink-2` at `--fs-13`. A warning hint SHALL be in the Companion_Token for broken text, with a broken dot. A fix suggestion SHALL be a pill button with a `--chip-line` border (`#9cc7e4`, a Derived_Token) and `--cold-ink` text.
7. THE "how far to test" control SHALL be the disclosure of Requirement 11, criterion 3, with `--ink-2` summary text.
8. THE foot of the card SHALL hold the text button "Add another rule" at the left and the Heat_Gradient_Button at the right, above a 1px `--line` rule, wrapping at phone width.
9. THE Fix_Screen SHALL use the same classes for its slots and hints, so that a slot at fault reads as in criterion 5.
10. THE Say_Screen SHALL keep its text, its roles, its aria names and its behaviour. THE Cell_Slot SHALL stay a text input, and the Mock's select box SHALL NOT be built (design.md, "Out of scope").

### Requirement 18: Checking

**User Story:** As a visitor, I want to see progress as a big count and a bar.

Traces to Mock_Screen `scr-checking`.

#### Acceptance Criteria

1. THE Checking_Screen SHALL be one Card with the Screen's `h2` and the loaded workbook line with a spinner in place of the ok dot (a 14px ring with a `--cold` top). WHERE the visitor asks for reduced motion, THE spinner element SHALL NOT be rendered, as spec 3 states.
2. THE progress count SHALL be a large number in the monospace face at `--fs-24` and weight 600, with the "of" text beside it in `--ink-2` at `--fs-13`, on one wrapping line.
3. THE progress bar SHALL be 12px high, fully rounded, on a `--surface-2` track, with a fill that runs from `--frost` through `--cold` at 60% to `#f0287a` (as Derived_Tokens of the Mock's gradient, no shine animation, Requirement 5, criterion 4). THE bar SHALL stay the element the app uses for progress, with its value and maximum, so that its accessible role is unchanged.
4. THE text that says which rule is being checked SHALL be a hint line as in Requirement 17, criterion 6.

### Requirement 19: Overview

**User Story:** As a visitor, I want the overview to show the verdict, the map and the rules that cover it.

Traces to Mock_Screen `scr-overview`.

#### Acceptance Criteria

1. THE Overview SHALL show, in order: the verdict card (Requirement 12), the view switch with Overview pressed, the overview Card with the sheet chips, the map and its key and the covering rules, and the Recheck_Row (Requirement 22).
2. THE covering rules list SHALL be a list of full-width tiles, each a button with a `--surface-2` fill, a 10px status dot with a 3px ring in the matching background colour, a bold `--fs-13` title and a `--fs-12` line in `--ink-2`.
3. THE coverage statement SHALL be `--fs-13` in `--ink-2`, with the counts in the monospace face in `--ink`.
4. AT 701px and wider, THE map and the rules list SHALL sit side by side, the map first. Below that they SHALL stack.
5. THE Overview SHALL keep its text, roles and behaviour, and spec 3 Requirements for the Overview SHALL hold unchanged.

### Requirement 20: Findings

**User Story:** As a visitor, I want the findings list to put the broken rule first and keep the held ones quiet.

Traces to Mock_Screen `scr-results`.

#### Acceptance Criteria

1. THE Results_View SHALL show, in order: the verdict card, the view switch with Findings pressed (and the count), the findings Card with its header and chips, the list of findings, a foot with the app's own add-a-rule control, and the Recheck_Row.
2. THE list SHALL show each Broken finding as the ringed card of Requirement 13, with the pill, the cell reference, a text button for the detail link, the rule sentence, the compare row and, where the app has a sheet preview, the preview of Requirement 14.
3. THE list SHALL show each Holds and Can't test finding as a slim tile of Requirement 13, criterion 2.
4. THE foot SHALL carry the question text the app already has, at left, and the Heat_Gradient_Button at right, and the Heat_Gradient_Button here SHALL be the only one of the Screen.
5. THE Results_View SHALL keep its grouping, order, text, roles and behaviour from spec 3.

### Requirement 21: Finding detail

**User Story:** As a visitor, I want the detail of a broken rule to read as a story: what it means, what was expected, what happened, and the input that breaks it.

Traces to Mock_Screen `scr-detail`.

#### Acceptance Criteria

1. THE Finding_Detail SHALL show two Cards. The first SHALL hold the back text button, the status pill and the cell reference, the "means" line, the rule sentence in a quiet style, the compare row and, where the app has before and after values, the before and after tiles. The second SHALL hold the breaking input.
2. THE means line SHALL be 1.25rem, weight 700, with line height 1.45, letter spacing -0.01em, and no box. THE quiet rule sentence SHALL be `--fs-13` in `--ink-2`.
3. THE before and after tiles SHALL be two columns (one at phone width), each a `--surface-2` tile with a caption, one line of text and a monospace result at 1.05rem. THE after tile SHALL use the broken background and the Companion_Token for broken text.
4. THE breaking input SHALL be a table with the caption "Smallest breaking input" in the small capital style, each row a Cell_Label with its role in small text and the value right-aligned in the monospace face at weight 600, with a 1px `--line` rule between rows and 10px vertical padding. THE value SHALL keep its spaces, through a class and not a Style_Attribute.
5. THE copy control SHALL be the Heat_Gradient_Button of the Screen, with the copy icon, at the right of a foot line that says what to do with the text, and the Copy_Text of spec 3 SHALL not change.
6. THE caveat SHALL be `--fs-12` in `--ink-2` with a 2px `--line` rule at the left and 10px padding, and SHALL keep the app's not-a-proof text.
7. WHERE the app has a strip of the inputs tried, THE strip SHALL sit in a disclosure as Requirement 11, criterion 3, with 40 bars of 26px height, 2px gaps, the held tint `#ffb98f`, the broke tints `#8fd8f2` and `--cold`, and the smallest break marked with a 2px white and `--cold` ring, plus an axis in monospace small text and a legend in words.
8. THE Finding_Detail SHALL keep its text, roles and behaviour, and spec 3 Requirements for the Finding_Detail SHALL hold unchanged.

### Requirement 22: Recheck row and credit footer

**User Story:** As a visitor, I want to drop a fixed file at once, and see who built the app.

#### Acceptance Criteria

1. THE Recheck_Row SHALL be a wrapping row with a 1.5px dashed `#bfd3e1` border, 16px corners, 16px by 20px padding, a 32px icon tile with the upload icon, the app's text with its first words in bold `--ink`, and the choose-file button at the right (at the left on a new line at phone width).
2. THE Footer_Credit SHALL be a wrapping row in the Reading_Column width, with `--fs-12` text in `--ink-2`. A link in it SHALL be `--cold` and bold with no underline, and SHALL keep a visible focus ring. THE Footer_Credit SHALL keep its text from spec 3, and SHALL add the Mock's logo slot, the dashed square, only if the owner supplies a logo.

### Requirement 23: All clear

**User Story:** As a visitor whose rules all held, I want a calm green result that does not claim proof.

Traces to Mock_Screen `scr-all-clear`.

#### Acceptance Criteria

1. THE All_Clear_State SHALL show the verdict card in its green form: a gradient from `#e6f7ef` through `#eef8f3` to `#eef6ff`, no border, a 48px tile in `--holds-bg` with a 2px inset `#7fd1ac` ring and a check mark in the Companion_Token for holds text, and the app's own lead and summary sentences.
2. THE view switch, the overview Card (with the held tiles drawn green and the key reading "Held") and the next-step Card SHALL follow, with the Heat_Gradient_Button in the next-step Card as the Screen's one.
3. THE All_Clear_State SHALL keep its text, including its statement that the result is a test and not a proof, and spec 3's allClear properties SHALL hold unchanged.

### Requirement 24: Accessibility and contrast

**User Story:** As a visitor with low vision, I want every text to be readable.

#### Acceptance Criteria

1. EVERY text and its background SHALL meet WCAG 2 AA: a contrast ratio of at least 4.5 for text below 18.66px at weight 700 (or 24px at weight 400), and at least 3 for large text, the focus ring, shapes that carry meaning, and the boundary of a field whose boundary is its only sign (an input or a slot). The border of a card or of a tile that has a text label is decoration and is not held to 3.
2. WHERE a Locked_Token pair fails criterion 1, THE app SHALL NOT use that pair for text. It SHALL use a Companion_Token instead. The pairs known to fail, from design.md, "Companion tokens", are: white text on `--heat` and on the Mock's broken pill gradient; `--broken` on `--broken-bg`; `--holds` on `--holds-bg`; `--cant` on `--cant-bg`; and `--ink-3` as text on `--surface`, `--surface-2` and `--bg`.
3. THE token `--ink-3` SHALL be used for non-text parts only (dots, rings, borders of non-interactive shapes), and SHALL NOT colour any text.
4. EVERY use of a Companion_Token SHALL be listed in `docs/design/README.md` with the contrast ratio it reaches and the Mock value it replaces.
5. THE existing contrast test `src/app/styles/tokens.contrast.property.test.ts` SHALL pass without a change. WHERE it reads an Alias_Token, THE Alias_Token SHALL resolve to a value that meets the minimum the test sets for that pair.
6. NO state SHALL depend on colour alone. Broken, Holds and Can't test keep their words, and the ghost keeps its text label.
7. THE focus ring of `:focus-visible` SHALL stay on every control that the keyboard can reach, including the view switch, the template tiles, the sample tiles, the covering rules, the map ghost tile and the footer links.

### Requirement 25: Phone width

**User Story:** As a visitor on a phone, I want the same screens in one narrow column.

#### Acceptance Criteria

1. AT 640px and narrower, THE page SHALL apply the Mock's narrow rules: the band padding 20px 16px 88px with a gap of 14px; the column padding 0 12px 28px with a gap of 16px and a top margin of -64px; cards padded 22px by 20px with a gap of 20px; card headings at `--fs-18`; the Step_Track showing circles and the current name only; the compare row in two columns; field rows, the before and after tiles and the verdict block in one column; the view switch at full width; and the recheck button without an auto left margin.
2. THE breakpoint SHALL be the one the app already uses (`max-width: 640px`) and not the Mock's container width of 560px, because the app has no container to query and `src/app/styles/styles.test.ts` fails on `@container`. THE difference of 80px SHALL be recorded in `docs/design/README.md`.
3. THE existing phone tests (`src/app/styles/phoneLayout.test.ts`) SHALL pass without a change.
4. THE Landing SHALL stay usable at 320px wide, with no text cut off and no horizontal scroll outside a map or sheet preview.

### Requirement 26: Constraints

**User Story:** As the owner, I want the restyle to cost nothing in safety or scope.

#### Acceptance Criteria

1. THE production Content Security Policy SHALL not change. THE restyle SHALL use stylesheet files only, SHALL render no Style_Attribute on any Screen, and SHALL load no remote font, image or style.
2. THE restyle SHALL add no entry to `dependencies` or `devDependencies` in `package.json`, and SHALL change no version in `package-lock.json`.
3. THE design SHALL be light only. `tokens.css` SHALL keep `color-scheme: light`, and no stylesheet SHALL contain `prefers-color-scheme`.
4. EVERY existing test SHALL pass without an edit: `npm test`, `npm run test:e2e` and `npm run test:e2e-guided`. A test that pins something this spec changes SHALL be reported to the owner and not edited.
5. THE class-coverage test `src/app/styles/classCoverage.test.ts` SHALL stay green: every class that a component renders SHALL appear in a selector of a stylesheet under `src/app/styles/`.
6. THE restyle SHALL change no text the app shows, no role, no `aria-*` attribute and no test id. It MAY add wrapper elements, classes and `aria-hidden` decoration.
7. THE restyle SHALL leave `.kiro/specs/guided-check-ui/`, `.kiro/specs/rules-check/` and `.kiro/specs/workbook-import-formula-runner/` unchanged.
8. THE Mock SHALL stay out of the app build: no import of `docs/design/cold-read-mock.html` by code, and no copy of its markup builders.

### Requirement 27: Style attributes

**User Story:** As the owner, I want no inline styles, because the production policy blocks them.

#### Acceptance Criteria

1. THE rendered DOM of each of the ten Screens (Landing, Loading, File_Problem, Say_Screen, Fix_Screen, Checking_Screen, Overview, Results_View, Finding_Detail, All_Clear_State) SHALL contain no Style_Attribute.
2. THE Say_Screen, which renders 33 Style_Attributes at the time of writing (an owner observation that this spec has not reproduced), SHALL be traced to its source, and each source SHALL be replaced by a class and a rule in a stylesheet. The finding, with the element and the file, SHALL be recorded in design.md, "Style attributes found".
3. THE component `src/app/RuleResultView.tsx` writes `white-space: pre-wrap` as a Style_Attribute on three elements, and `src/app/rules.pr53.test.tsx` asserts `element.style.whiteSpace`. Because no Screen of `App` mounts that component, it SHALL stay unchanged and the test SHALL stay. WHERE a Screen of this spec needs the same effect (the breaking input lines of the Finding_Detail), it SHALL use a class with `white-space: pre-wrap`, and no Style_Attribute.
4. A test SHALL fail when a Screen renders a Style_Attribute (Requirement 28, criterion 3).

### Requirement 28: Tests and verification

**User Story:** As the owner, I want the design to be checked by tests and by eye, and I want the result written down honestly.

#### Acceptance Criteria

1. A test file `src/app/styles/coldReadTokens.test.ts` SHALL check that `tokens.css` declares every Locked_Token with the Mock's exact value, read from the Mock file itself, and SHALL fail when a Locked_Token is missing or differs.
2. THE same test file SHALL check that no stylesheet under `src/app/styles/` other than `tokens.css` contains a raw colour, as Requirement 6, criterion 4 defines it.
3. THE same test file, or a test file beside it, SHALL render each of the ten Screens and check that no element has a Style_Attribute.
4. A test SHALL check that each step's number appears once in the visible text of the Step_Track (Requirement 8, criterion 3), and that the accessible name of each step still carries its number and its state.
5. A Side_By_Side_Check SHALL compare the production build of each of the seven Mock_Screens with the Mock, as design.md, "Verification" describes, and the result, with what matched and what did not, SHALL be recorded in `docs/design/README.md`.
6. NO document SHALL say that a test passed, a screen matched or a check ran, unless it ran. EVERY result SHALL name its limits (the browser, the width, the sample, the build).
7. THE full suite (`npm test`), `npm run test:e2e-guided`, `npm run test:e2e` and `npm run build` SHALL pass in the container before the work lands, and the Gate (`bash local-ci/gate.sh quick`) SHALL be run by the shipper on the clean committed head.

### Requirement 29: Match the mock at 1440px

**User Story:** As the owner, I want the live site at 1440px to look like the round 9 mock, so that a judge who sees both sees one design.

Source: `docs/design/review-r1/deltas.md` (Claude Code, 2026-12-04), with `live-<screen>.png` and `mock-<screen>.png` beside it. Each criterion names the delta it traces to as "delta {section}.{item}". The app keeps its own copy: the mock-only marketing copy and Step 2's template tiles stay out of scope. Where a criterion would change behaviour or an existing test, its task is skipped and the reason is recorded in tasks.md, group 17.

#### Acceptance Criteria

1. (delta 1.1) THE band content SHALL run the width of the page with 32px side padding, not a 1120px box, and the Step_Track tiles SHALL widen with it.
2. (delta 1.2) A Step_Track tile SHALL be 64px tall, and the current tile's circle SHALL be 28px with the heat gradient.
3. (delta 1.3) THE reading column SHALL hold cards 712px wide, centred.
4. (delta 1.4) THE h2 headings and card titles SHALL be 24px on a 38.4px line.
5. (delta 1.5) THE Footer_Credit SHALL be a row the width of the column, with the credit text at the left and the existing links at the right, and its text and links SHALL stay the app's own.
6. (delta 2.1) THE current Step SHALL show its number, also when it is done. ONLY a done Step that is not current SHALL show the check mark.
7. (delta 2.2) THE Say_Screen card SHALL end with a row over a top divider: a text button at the left and the Heat_Button "Check rules" at the right, using the app's own buttons and text.
8. (delta 2.3) WHERE the range rows can move under a disclosure without a test or behaviour change, they SHALL sit under one. OTHERWISE the reason SHALL be recorded.
9. (delta 2.4) A Cell_Slot SHALL be a ref chip: `--ref-bg` fill, `--ref-ink` text, a 1px border, and text as dark as the sentence, also for its placeholder.
10. (delta 2.5) THE existing rule row (Change and Remove) SHALL have the radius 12 and the `--surface-2` fill of the Mock's `.sentence` panel.
11. (delta 3.1) ON the Landing at 900px and wider, the band SHALL be a two-column hero grid (1.25fr and 1fr, 40px gap): the headline, intro and buttons at the left, and the app's "What a check finds" content as a white loop card at the right (radius 18, a shadow). Below 900px it SHALL stay one column.
12. (delta 3.2) THE band SHALL carry a second button, "Use my own workbook", a pill with a white outline. It SHALL be a `label` tied to the existing file input, and SHALL add no wiring.
13. (delta 3.3) THE Run the sample button SHALL be 181px by 50px at 1440px, with a play icon before the text.
14. (delta 3.4) THE drop zone and "Other sample sheets" SHALL sit in one white card with an h2. THE samples SHALL be a two-column grid of white tiles (radius 12, 1px line border).
15. (delta 3.5) THE privacy line SHALL sit inside the drop area, under its title.
16. (delta 4.1) THE Workbook_Map SHALL be compact: tiles of about 18px, a frame of limited height, no large empty panel, and the rules beside the map at 700px and wider. Its data and behaviour SHALL not change.
17. (delta 4.2) THE Overview verdict SHALL use the Mock's type sizes (about 20px, weight 800), the ghost tile and an inner panel with `--sh-1`. The counts sentence SHALL stay.
18. (delta 4.3) THE file line SHALL sit under the verdict: a status dot, the file name in its own element with its exact text, a muted detail and a "Change" link to Step 1.
19. (delta 4.4) THE View_Switch SHALL be 202px by 46px, show the Findings count in a lighter weight, and keep "(current)" as visually hidden text.
20. (delta 4.5) THE Overview rules SHALL show as small cards beside the map, without the full ring card.
21. (delta 4.6) THE Recheck_Row SHALL show on the Overview, as its own dashed card under the map card.
22. (delta 5.1) A finding card SHALL have: a header row (solid heat "BROKEN" pill, the cell ref chip, a right-aligned "See why" link); the compare row (Expected, Actual tinted raspberry, Off by); and "Where it breaks", a sheet preview grid built from the Breaking_Input cells and the broken cell, with exactly one `td.ghost` at the broken cell.
23. (delta 5.2) THE Results_View lead card SHALL carry the same verdict card as the Overview.
24. (delta 5.3) THE second card of the Results_View SHALL start with an h2 "Findings" and count pills at the right.
25. (delta 5.4) THE Results_View card SHALL end with a row: muted text at the left, the heat button at the right.
26. (delta 5.5) THE Recheck_Row SHALL be its own dashed card under the findings card, in one row: icon, text, and the quiet button.
27. (delta 6.1) THE Finding_Detail SHALL be two cards: a summary card, and a card with "Where it breaks" and the Breaking_Input.
28. (delta 6.2) THE Finding_Detail SHALL open with a "Back to findings" text link, then the heat pill and ref chip, and a lead sentence of about 17px.
29. (delta 6.3) THE compare figures SHALL be one row of three, with Actual tinted raspberry and its value in `--broken`, and small-caps labels.
30. (delta 6.4) THE before and after panels SHALL keep the app's content.
31. (delta 6.5) THE Finding_Detail SHALL show the sheet preview grid of criterion 22.
32. (delta 6.6) THE Breaking_Input rows SHALL show a ref chip with a role label under it at the left and the value at the right.
33. (delta 6.7) THE copy row SHALL sit under the input list: a sentence at the left, the heat copy button at the right.
34. (delta 7.1) THE Checking_Screen SHALL show the spinner inline with the file line, and the count at the left with the scenario text at the right on one line.
35. (delta 7.2) THE meter SHALL be 12px tall with the gradient fill. WHERE the engine reports no progress inside a rule, the meter SHALL stay empty and the reason SHALL be recorded.
36. (delta 7.3) THE last hint line SHALL use the Mock's hint style with a frost dot.
37. (delta 7.4) THE Checking card SHALL be closer to the Mock's height.
38. (delta 8.1) EACH sheet's map SHALL be compact, as criterion 16.
39. (delta 8.2) THE All_Clear verdict SHALL hold the sentence and its explanation only. THE heat button SHALL sit in a separate "What next" card, WHERE no test pins its order.
40. (delta 8.3) THE file line SHALL be as criterion 18.
41. (delta 8.4) THE held rules SHALL show as the small cards beside the map, as criterion 20.
42. EVERY text, role, aria name and test id that a test uses SHALL be kept. NO new dependency, no `style` attribute, no raw colour outside `tokens.css`, no remote load, and no change to the production policy SHALL be made.
43. A test SHALL check each of: the step state of criterion 6, the "Use my own workbook" label opening the file picker, the finding card of criterion 22, the compact map tile size of criterion 16, and the footer row of criterion 5.

### Requirement 30: Map addresses and live progress

**User Story:** As the owner, I want the Workbook_Map to read like a sheet and the Checking meter to move during the sample run, so that a judge sees real cell addresses and a check that is working.

Source: `docs/design/review-r2/remaining.md` (Claude Code, 2026-12-04), Overview item 1 and Checking item 1. It adds an event to the rules check (a count of scenarios sent so far) and fields to the map model. It changes no rule result, no engine answer and no existing text.

#### Acceptance Criteria

1. EVERY Map_Tile of a sheet drawn in cells mode SHALL carry its sheet name and its real address (column letters and row number), and EVERY MapSheet SHALL carry the sheet column and row of its first drawn column and row.
2. THE Workbook_Map SHALL draw column letters across the top and row numbers down the left of each sheet drawn in cells mode, in small mono type, aligned to the 14px tile grid, so that a gap in the sheet shows as a gap and not as packed tiles.
3. THE header text SHALL be hidden from assistive technology, because the tile summary and the "Broken:" list already carry the facts as words. A sheet drawn as blocks SHALL show no column letters or row numbers, and SHALL keep its existing range note.
4. WHERE a sheet drawn in cells mode is wider than 50 columns or taller than 50 rows (only a long, thin used range of at most 2,500 cells can be, since a larger one is drawn as blocks), THE map SHALL draw a window around the cells that rules use (with 2 cells of margin, at most 50 columns by 50 rows), with headers for that window, and SHALL say in words which range is shown and which range the sheet uses.
5. THE tile, the ghost marker, the marker box (20 by 18 on the 14px tile), the legend, and every class, aria name and test id of the map SHALL stay as they are.
6. THE map panel SHALL be no wider than its grid with its headers, and SHALL scroll inside its frame, so the page has no horizontal overflow at 1440px and at 390px.
7. THE rules check SHALL report, while a rule runs, the number of scenarios sent so far and the total allowed for that rule (the Probe_Budget), at most once every 100 ms. THE report SHALL be a new event of the rules state, SHALL send no cell value, and SHALL change no result, count or order of the existing events.
8. THE Checking_Screen SHALL fill its meter from those numbers: the fill is the share of the Check done, counting the running rule by its scenarios tried. THE meter SHALL be a `role="progressbar"` with `aria-valuemin`, `aria-valuemax` and `aria-valuenow`, SHALL use the Mock gradient, and SHALL take its width from a class step scale of 5 points, not from a `style` attribute.
9. THE Checking_Screen SHALL show the count line as in the Mock: the scenarios tried in mono at the left, and "of {total} scenarios run" in muted text at the right. THE existing per-rule text, the single polite live region and the `progress` element with its values SHALL stay. The wording avoids "scenarios tried", which an existing test forbids on this screen.
10. UNDER reduced motion THE fill SHALL change width without animation. A width transition SHALL exist only inside `@media (prefers-reduced-motion: no-preference)`.
11. NO artificial delay SHALL be added. WHERE a real check of the sample ends before a partial fill can be seen, the record SHALL say so with the measured duration.
12. A test SHALL check each of: the addresses and origin in the map model, the rendered headers and the window note, the progress events and their throttle, the Checking meter following the progress, and, in the browser, a partial value of the meter during "Run the sample" if the run is long enough to observe.

### Requirement 31: Deep review round 3

**User Story:** As the owner, I want the live site to match the round 9 mock where the review measured a difference, so that a judge does not feel the screens are unfinished.

Source: `docs/design/review-r3/findings.md` (Claude Code, 2026-12-04). "Finding N" is the numbered finding of that file. It changes styles and a few markup details. It changes no rule result, no engine answer and no existing text, with one exception: the hint of an empty field.

#### Acceptance Criteria

1. (root cause) THE `e2e/band-keyboard.spec.ts` test SHALL pass in every run of `npm run test:e2e`. ITS cause SHALL be recorded in tasks.md, and a race in the test SHALL be fixed without weakening what it asserts.
2. (finding 1) A placeholder in a Step 2 field SHALL be drawn lighter than a typed value and SHALL stay AA. A field marked `aria-invalid="true"` SHALL have the `--broken` border and the `--bad-bg` fill. THE hint of an empty field SHALL say that the field is empty, in the words of its role, and SHALL NOT call the empty text an address. A hint for typed text that is not an address SHALL stay as it is.
3. (finding 2) THE Recheck_Row SHALL be one row of icon, text and the quiet button at desktop width, and a compact stack under 200px tall at 390px. THE drop behaviour, the input and the copy SHALL stay.
4. (finding 3) EVERY button, input, select and textarea SHALL inherit the page font. THE band's two buttons SHALL share a centre line.
5. (finding 4) NO text style SHALL use the old `#1f2328` colour, except the pinned `--color-text` token and the ghost tile body that a test pins. THE loop card heading SHALL be the Mock's `.cap`.
6. (finding 5) THE compare labels SHALL be 11.2px, the values 18.4px, and each box SHALL pin its value to the bottom.
7. (finding 6) THE detail header SHALL be a sans "Broken" pill and a mono ref chip, with "Broken at {cell}" kept as one accessible text. THE lead SHALL be 20px.
8. (finding 7) EACH count pill SHALL be coloured by its status, and on desktop SHALL sit on the heading row of its card.
9. (finding 8) THE prose line of a finding card SHALL follow the compare row as a small muted line.
10. (finding 9) AT phone width, Change and Remove SHALL sit side by side, and the picker SHALL use the tokens and the Mock's legend.
11. (finding 10) THE Landing SHALL use the same phone inset as the other screens: band text at 16px and cards 12px from the edge.
12. (finding 11) THE bad-file message's button SHALL be drawn quiet.
13. (finding 12) A Kiro link and a source link in the footer SHALL be added only where the footer's pinned text and no-link tests allow it, and a source link SHALL use only a repository URL already in `package.json` or the README. WHERE neither holds, the item SHALL be skipped and the reason recorded.
14. (finding 13) THE link colour SHALL change to `--cold` only where AA holds on every surface it sits on. Otherwise the item SHALL be skipped and the reason recorded.
15. (finding 14) "See the details" SHALL have no underline until hover or focus.
16. (finding 15) THE step labels SHALL be 700, and a tile with no second line SHALL be 52px.
17. (finding 16) THE preview table SHALL scroll inside its frame at phone width.
18. A test SHALL check each of the above that can be tested, and a browser test SHALL check the recheck card height at 390px.
19. NO new dependency, no `style` attribute, no raw colour outside `tokens.css`, no remote load, and no change to the production policy SHALL be made. NO existing test SHALL be edited or deleted.
