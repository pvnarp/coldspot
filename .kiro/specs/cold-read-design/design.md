# Design Document

## Overview

This feature restyles the existing Coldspot Screens to the owner's locked round 9 mock, the Cold Read design language. The reference is `docs/design/cold-read-mock.html` (the Mock). Open it in a browser: each Mock_Screen is a `.frame` with the id `scr-start`, `scr-rule`, `scr-checking`, `scr-overview`, `scr-results`, `scr-detail` or `scr-all-clear`. Its `<style>` block holds the tokens and every component, and its script builds the markup.

The restyle is CSS and thin markup: new wrapper elements, new classes, and `aria-hidden` decoration. It does not change any text, role, `aria-*` attribute, test id or behaviour, and it does not touch spec 1, spec 2 or spec 3 spec files.

### Claim labels

- **[M]** read from the Mock.
- **[C]** read from the code or the tests on this branch (`iac-737-cold-read`).
- **[D]** a design choice of this document, not run.
- **[N]** a number computed by a short script on 2026-12-04 from token values (WCAG 2 relative luminance). Not a browser measurement.

### Verification posture

Nothing in the app was changed or run for this design. The Mock was read in full, and the files named below were read where a path is given. Files that are named but not read are marked "read first" in the tasks.

## Locked tokens

The Mock declares these on `.cr`. The app declares them on `:root` in `src/app/styles/tokens.css` [D], because the app has no `.cr` wrapper. Names and values are copied from the Mock and are exact. `coldReadTokens.test.ts` reads them from the Mock file and compares [D].

| Group | Name | Value |
| --- | --- | --- |
| Color | `--ink` | `#0c2132` |
| Color | `--ink-2` | `#4c6679` |
| Color | `--ink-3` | `#8aa1b2` |
| Color | `--bg` | `#edf2f7` |
| Color | `--surface` | `#ffffff` |
| Color | `--surface-2` | `#f3f7fb` |
| Color | `--line` | `#d7e2eb` |
| Color | `--frost` | `#47c6f0` |
| Color | `--cold` | `#1d6fe0` |
| Color | `--raspberry` | `#f0287a` |
| Color | `--tangerine` | `#ff7a3d` |
| Color | `--deep` | `#0c2a4d` |
| Color | `--broken` | `#d61f5b` |
| Color | `--broken-bg` | `#fde8ef` |
| Color | `--holds` | `#0f8a60` |
| Color | `--holds-bg` | `#def4ea` |
| Color | `--cant` | `#ad6800` |
| Color | `--cant-bg` | `#fff0d8` |
| Color | `--ref-bg` | `#e7f1f8` |
| Color | `--ref-ink` | `#0b4f6e` |
| Gradient | `--thermal` | `linear-gradient(115deg, #0c2a4d 0%, #1d6fe0 36%, #f0287a 74%, #ff7a3d 100%)` |
| Gradient | `--heat` | `linear-gradient(115deg, #ff7a3d 0%, #f0287a 100%)` |
| Gradient | `--ring` | `linear-gradient(115deg, #47c6f0, #1d6fe0 40%, #f0287a 80%, #ff7a3d)` |
| Type | `--f-sans` | `"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", sans-serif` |
| Type | `--f-mono` | `"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace` |
| Type | `--fs-12` | `.75rem` |
| Type | `--fs-13` | `.8125rem` |
| Type | `--fs-15` | `.9375rem` |
| Type | `--fs-18` | `1.125rem` |
| Type | `--fs-24` | `1.5rem` |
| Type | `--fs-34` | `2.125rem` |
| Space | `--s1` | `4px` |
| Space | `--s2` | `8px` |
| Space | `--s3` | `12px` |
| Space | `--s4` | `16px` |
| Space | `--s5` | `20px` |
| Space | `--s6` | `24px` |
| Space | `--s8` | `32px` |
| Radius | `--r-card` | `18px` |
| Radius | `--r-inner` | `12px` |
| Radius | `--r-field` | `10px` |
| Radius | `--r-pill` | `999px` |
| Depth | `--sh-1` | `0 1px 2px rgba(12,33,50,.06)` |
| Depth | `--sh-2` | `0 1px 2px rgba(12,33,50,.05), 0 16px 40px -22px rgba(12,33,50,.35)` |
| Depth | `--sh-heat` | `0 12px 26px -12px rgba(240,40,122,.6)` |
| Depth | `--glow-cold` | `0 0 18px 4px rgba(71,198,240,.55)` |
| Motion | `--t-fast` | `150ms` |
| Motion | `--t-base` | `300ms` |
| Motion | `--t-enter` | `450ms` |
| Motion | `--stagger` | `120ms` |
| Motion | `--ease` | `cubic-bezier(.2,.7,.2,1)` |

That is 20 colours, 3 gradients, 8 type tokens, 7 space tokens, 4 radii, 4 depth tokens and 5 motion tokens: 51 Locked_Tokens [M].

Notes on the Mock's own rules, so a task does not copy them blindly [M]:

- Round 4 of the Mock overrides round 1 to 3 in places (the band padding 28px 32px 104px replaces 20px 24px 76px; `.flow .card` replaces `.card`; `.band .tagline` is hidden). The final values apply. The Mock's CSS is in rounds, and the last rule that matches wins.
- The Mock uses `cqi` units and `@container` queries, because its frames are containers. The app cannot (see "Conflicts with existing tests").

## Derived tokens

The Mock writes these raw values inline in component rules. `styles.test.ts` fails on a raw colour outside `tokens.css` [C], so each one gets a name in `tokens.css`, with the Mock's value [D]. This is the minimum list. A task that meets another raw value in a rule it ports adds a Derived_Token with the Mock's value and adds a row here, and does not write the value in a component stylesheet.

| Name | Value | Mock use |
| --- | --- | --- |
| `--field-bg` | `#fbfdfe` | input fill, sheet preview fill |
| `--drop-line` | `#bfd3e1` | drop zone and recheck row dashed border |
| `--bad-bg` | `#fff7fa` | invalid field fill |
| `--grid-head` | `#eef4f8` | sheet preview header |
| `--grid-gap-bg` | `#f6f9fb` | sheet preview gap cell |
| `--grid-in-bg` | `#fff6ef` | input cell fill |
| `--grid-in-ink` | `#8a3b12` | input cell text |
| `--ghost-ink` | `#083a57` | ghost cell text |
| `--ghost-icon` | `#0b6a94` | ghost icon on light fills |
| `--chip-line` | `#9cc7e4` | fix suggestion pill border (a labelled button, so decoration) |
| `--tpl-on-bg` | `#eaf3ff` | pressed template tile |
| `--chip-on-bg` | `#e3effc` | pressed sheet chip |
| `--disabled-bg` | `#c9d6e0` | disabled heat button |
| `--map-empty` | `#e2eaf0` | map tile, empty |
| `--map-formula` | `#cde2f4` | map tile, formula |
| `--map-typed` | `#ffd8c0` | map tile, typed input |
| `--map-held` | `#bfe9d4` | map tile, held |
| `--map-cant` | `#ffe3b0` | map tile, can't test |
| `--strip-held` | `#ffb98f` | tried strip, held |
| `--strip-cold` | `#8fd8f2` | tried strip, broke |
| `--tag-ink` | `#a0124d` | demo card tag text |
| `--tag-bg` | `rgba(255,255,255,.75)` | demo card tag fill |
| `--demo-bg` | `linear-gradient(135deg, #fff2ec 0%, #fde6f0 55%, #eaf2ff 100%)` | demo card |
| `--demo-line` | `#f3cddb` | demo card border |
| `--verdict-bg` | `linear-gradient(120deg, #fff1f5, #fde6ef 60%, #eef6ff)` | verdict, broken |
| `--verdict-line` | `#f5c9d8` | verdict border |
| `--verdict-ok-bg` | `linear-gradient(120deg, #e6f7ef, #eef8f3 60%, #eef6ff)` | verdict, all clear |
| `--ok-ring` | `#7fd1ac` | all clear tile ring |
| `--ghost-fill` | `radial-gradient(circle, rgba(71,198,240,.55), rgba(71,198,240,.15) 72%)` | verdict ghost tile |
| `--ghost-cell-fill` | `radial-gradient(circle at 50% 50%, rgba(71,198,240,.38), rgba(71,198,240,.08) 72%)` | sheet preview ghost cell |
| `--ghost-map-fill` | `radial-gradient(circle, rgba(71,198,240,.7), rgba(71,198,240,.2) 75%)` | map ghost tile |
| `--meter-fill` | `linear-gradient(90deg, var(--frost), var(--cold) 60%, var(--raspberry))` | big meter (the Mock writes `#f0287a`, the same value as `--raspberry`) |
| `--broken-shadow` | `0 22px 44px -26px rgba(214,31,91,.5)` | broken finding in the column |
| `--focus-glow` | `0 0 0 3px rgba(29,111,224,.18)` | field focus |
| `--band-mark` | `rgba(255,255,255,.18)` | brand tile fill and step track |
| `--band-line` | `rgba(255,255,255,.55)` | step circle ring, on-band button border |
| `--band-done` | `rgba(255,255,255,.92)` | done step circle fill |
| `--band-text` | `rgba(255,255,255,.9)` | intro text on the band |
| `--band-scrim` | `rgba(12,33,50,.32)` | badge fill (the Mock), reused as the idle step tile fill (see "Companion tokens") |
| `--band-shadow` | `0 12px 26px -14px rgba(0,0,0,.55)` | current step tile |
| `--cta-shadow` | `0 14px 30px -14px rgba(12,33,50,.6)` | Run the sample on the band |

The raw `#fff` of the Mock is `--surface`. The Mock's `#c8d8e4` input border and `#9cc7e4` slot border are not used (they fail the 3:1 shape contrast, see below). The Mock's page-around-the-frames colour `#f2f4f7` is the Mock's own body and is not in the app.

## Companion tokens

A Companion_Token is not copied from the Mock. It exists because a Locked_Token pair fails WCAG AA for text [N]. Each is declared in `tokens.css` with a comment naming the token it stands in for.

Pairs in the Mock that fail [N]:

| Mock pair | Ratio | Needed |
| --- | --- | --- |
| white on `--tangerine` (heat start) | 2.59 | 4.5 |
| white on `--raspberry` (heat end) | 3.97 | 4.5 |
| white on the broken pill gradient start (`--tangerine`) | 2.59 | 4.5 |
| `--ink-3` on `--surface` | 2.68 | 4.5 |
| `--ink-3` on `--surface-2` | 2.49 | 4.5 |
| `--broken` on `--broken-bg` | 4.27 | 4.5 |
| `--holds` on `--holds-bg` | 3.78 | 4.5 |
| `--cant` on `--cant-bg` | 3.93 | 4.5 |
| `--cold` on `--surface-2` | 4.43 | 4.5 |
| `--cold` on `--bg` | 4.24 | 4.5 |
| `--cold` on the tints | 4.08 to 4.25 | 4.5 |
| `--line` (input border) on `--surface` | about 1.3 | 3 for a field boundary |
| white on `--tangerine`-end band, small text | 2.59 | 4.5 |

Companions [D], with the ratios they reach [N]:

| Name | Value | Replaces | Reaches |
| --- | --- | --- | --- |
| `--heat-aa-a` | `#d4380d` | `--tangerine` as the start of a fill under white text | white on it: 4.80 |
| `--heat-aa-b` | `#d6246e` | `--raspberry` as the end of a fill under white text | white on it: 4.84 |
| `--heat-aa` | `linear-gradient(115deg, var(--heat-aa-a) 0%, var(--heat-aa-b) 100%)` | `--heat` under white text | 4.80 or more along the whole fill |
| `--broken-ink` | `#b3144a` | `--broken` as text | 5.77 on `--broken-bg`, 6.74 on `--surface`, 5.41 on `--bg` and `--surface-2` at least |
| `--holds-ink` | `#0b6b4a` | `--holds` as text | 5.67 on `--holds-bg`, 6.53 on `--surface` |
| `--cant-ink` | `#8a5300` | `--cant` as text | 5.64 on `--cant-bg`, 6.33 on `--surface` |
| `--cold-ink` | `#1a5fc4` | `--cold` as small text | 5.17 or more on `--surface`, `--bg`, `--surface-2`, `--broken-bg`, `--holds-bg`, `--cant-bg` and `--ref-bg` |
| `--control-line` | `#6b8396` | `--line` and the Mock's field borders, for the boundary of a text field | 3.38 or more on the same set |

Rules for using them [D]:

1. The Locked_Token stays the colour of every non-text shape: a dot, a ring, a ghost, a map tile, a bar, an icon, a border of a card or a tile that has a text label. A label identifies a tile, so a tile's `--line` border is decoration (WCAG 1.4.11).
2. Text that the Mock sets in `--broken`, `--holds`, `--cant` or `--cold` below 18.66px bold uses the matching `-ink` token. Large text (24px, or 18.66px at weight 700) may use the Locked_Token where the ratio is at least 3 [N].
3. The heat fill under white text is `--heat-aa`. The pure `--heat` stays declared and is used only for fills that carry no text (the check mark's ring, the Step_Track_Line's glow if any). This is the one visible difference from the Mock on every heat button, the current step circle and the Broken pill. It is the cost of AA, recorded in `docs/design/README.md`, and it is the owner's to overrule: if the owner prefers the locked heat, the AA requirement and the test of Requirement 24 must be changed first.
4. The idle step tile on the band uses `--band-scrim` (dark translucent, the Mock's badge fill) instead of the Mock's `rgba(255,255,255,.08)`, because white text on the tangerine end of the band measures 2.59 [N]. With a 32% dark scrim over the tangerine end, white text reaches about 4.9 [N, estimated by mixing the two colours by hand]. Every other small white text on the band (the privacy note, the file name, the small step line) sits on a scrim tile or on the left of the band where the gradient is `--deep` to `--cold`. A task confirms this on the screenshots and records any text that still crosses the raspberry to tangerine end.
5. The Mock's disabled heat fill `--disabled-bg` carries white text at 1.48 [N]. Disabled controls are exempt from the AA text rule.

## Old palette: aliases

`src/app/styles/tokens.css` keeps its old names, because three existing tests read them: `tokens.contrast.property.test.ts` lists every `--color-*`, `--tint-*` and `--tile-*` token in a contrast pair and fails on a missing one, `tintSelectors.test.ts` needs `--tint-cant-test` and `--tint-needs-fix`, and `classCoverage` and `styles.test` read the sheets [C]. The values change; the names stay as aliases of the new tokens, each written as `var(--new)` so that the contrast test, which resolves `var()` chains of one token [C], can read them [D].

| Old name | Becomes | Why this one |
| --- | --- | --- |
| `--color-page` | `var(--bg)` | page background |
| `--color-surface` | `var(--surface)` | |
| `--color-text` | `var(--ink)` | |
| `--color-text-muted` | `var(--ink-2)` | 5.16 or more on every page and tint [N] |
| `--color-border` | `var(--control-line)` | the test needs 3:1 on page and tints [N] |
| `--color-link` | `var(--cold-ink)` | the test needs 4.5 on page and tints [N] |
| `--color-focus` | `var(--cold)` | 3:1 on page and tints (4.08 or more) [N] |
| `--color-heat` | `var(--heat-aa-a)` | solid stand-in, 3:1 on page and surface, white on it 4.80 [N] |
| `--color-on-heat` | `var(--surface)` | |
| `--tint-neutral` | `var(--surface-2)` | |
| `--tint-broken` | `var(--broken-bg)` | |
| `--tint-holds` | `var(--holds-bg)` | |
| `--tint-cant-test` | `var(--cant-bg)` | |
| `--tint-needs-fix` | `var(--ref-bg)` | |
| `--tile-broken` | `var(--broken)` | |
| `--tile-holds` | `var(--holds)` | |
| `--tile-cant-test` | `var(--cant)` | |
| `--tile-needs-fix` | `var(--cold)` | |
| `--tile-neutral` | `var(--ink-2)` | |
| `--font-body`, `--font-mono` | `var(--f-sans)`, `var(--f-mono)` | |

The old space, size, radius and ghost-size tokens (`--space-*`, `--size-*`, `--radius-*`, `--ghost-*`, `--border-width*`, `--clip-size`, `--focus-ring`) are not colours. They stay where an existing test or rule reads them [C]. A `--space-*` value that equals an `--s*` value is written as `var(--s*)`. Requirement 6, criterion 1 (one definition of each value) is read as: no value is typed twice. A task that cannot make an old token an alias without changing a test reports it.

The existing `--ghost-*` sizes (20px by 18px tile, 12px icon) come from an earlier owner mock and stay, because `ghostTile.fix1.test.ts` and `heatGhost.test.ts` read them [C, read first].

## Existing tests that read the stylesheets

A task reads each of these before it touches the stylesheet they pin. They are not edited [C].

| Test | What it pins (from its header, to be confirmed by reading) |
| --- | --- |
| `src/app/styles/styles.test.ts` | No `prefers-color-scheme`; `color-scheme: light` on `:root`; `transition`, `animation` and `@keyframes` only inside `prefers-reduced-motion: no-preference`; no duration above 200ms (token durations resolved); `url()` only `/fonts/` or `#fragment`; no `@import` of another origin; a colour outside `tokens.css` only as `var(--name)`; any at-rule it cannot classify fails, and `@container`, `@supports` and `@layer` are unclassified |
| `src/app/styles/classCoverage.test.ts` | Every class a `.tsx` under `src/app` puts on an element appears in a selector of `src/app/styles/*.css`. Template prefixes `tint-`, `tile-`, `verdict-`, `overview-rule-`, `drop-zone-` expand from their unions |
| `src/app/styles/tokens.contrast.property.test.ts` | The pairs above, and that every `--color-`, `--tint-` and `--tile-` token is in one pair |
| `src/app/styles/phoneLayout.test.ts` | Phone rules in `layout.css`; the `.step-text` clip at phone width; the exact StepTrack markup (one `step-text` span holding `step-label`, `step-sep` and `step-mark`) |
| `src/app/styles/tintSelectors.test.ts` | `.tint-*` selectors in `screens.css`, tokens in `tokens.css`, tint list read from `.kiro/specs/guided-check-ui/design.md` |
| `src/app/styles/heatGhost.test.ts`, `ghostBacking.fix2.test.ts`, `ghostTile.fix1.test.ts` | Heat button and ghost shapes and sizes |
| `src/app/styles/fonts.test.ts` | Self-hosted font files and `fonts.css` |
| `src/app/screens/StepTrack.separator.test.tsx`, `src/app/guided/stepTrack.test.ts`, `src/app/screens/pageFrame.test.tsx`, App tests | The step label text `1 Open a sheet`, and the button name `1 Open a sheet, done` |
| `e2e/demo-path.spec.ts`, `e2e-guided/*.spec.ts` | `.step-label` text equals the three labels; buttons found by name `/^1 Open a sheet/` |
| `src/app/styles/ghostBacking.fix2.test.ts` (checked by task 1.1) | Also pins the exact ratios of `--color-text` on `--color-surface` (15.8) and `--color-surface` on `--tile-broken` (5.44), so those two aliases keep their old values |
| `src/app/styles/heatGhost.test.ts` (checked by task 1.1) | `.heat-button` in `screens.css` has `background: var(--color-heat)`; `screens.css` holds none of the literal pixel values 20, 18, 12, 14 and 6px |
| `e2e/lockdown.spec.ts` (found while building) | Waits for `#app-root main h1`, so the Landing heading stays in `<main>` |
| `e2e/sample-and-responsiveness.spec.ts` (found while building) | No request after a sample opens except the sample and the workers, which includes font files |

## Conflicts with existing tests

These are the places where the Mock and a test cannot both be followed. Each has a decision [D]. None edits a test.

| Conflict | Decision |
| --- | --- |
| `styles.test.ts` fails any duration above 200ms. The Mock has `--t-base` 300ms, `--t-enter` 450ms, a 1.4s shine on the meter and a spinner at .8s | The tokens are declared with the Mock's values. Only `--t-fast` (150ms) is used in a transition. The shine is not built. The spinner keeps the 200ms pulse that spec 3 built. Using `--t-base` or `--t-enter` needs the owner to change that test's cap, and the task stops and asks |
| `styles.test.ts` fails `@container`. The Mock's layout switches (samples in two columns at 560px, points in three at 700px, hero grid at 900px, map beside rules at 700px, narrow rules at 560px) are container queries | Use `@media (min-width: ...)` and `@media (max-width: 640px)`, which `layout.css` and `screens.css` already use [C]. The breakpoints are the Mock's numbers, applied to the viewport. At 640px and narrower the phone block applies. The Mock's 560px container is 80px narrower than the 640px viewport rule, and the difference is recorded in the README |
| The Mock's `clamp(1.5rem, 4.4cqi, 2.6rem)` | `clamp(1.5rem, 4.4vw, 2.6rem)`, capped by the 760px column on the Landing band content. Recorded as a difference |
| `styles.test.ts` fails a gradient with a literal colour outside `tokens.css` | Every gradient is a token (Derived or Companion), see above |
| `StepTrack` tests pin the label text `1 Open a sheet` as one text node, the button name, and the markup of `.step-text` | See "The step label fix". The DOM text is not changed |
| `rules.pr53.test.tsx` reads `element.style.whiteSpace` of `RuleResultView` | `RuleResultView` is mounted by no Screen of `App` (only `RulesPanel` and tests use it) [C]. It is left unchanged. The no-Style_Attribute check covers the ten Screens |
| `tokens.contrast.property.test.ts` | Aliases and Companion_Tokens, see above |

## Architecture

The restyle sits in four places.

```mermaid
flowchart LR
  M["docs/design/cold-read-mock.html (reference only)"]
  T["tokens.css: Locked, Derived, Companion, Alias"]
  B["coldBase.css: band, step tracker, column, cards, buttons, fields, pills"]
  S["coldScreens.css: Landing, Step 2, Checking, Overview, Findings, Detail, All clear"]
  C["React components: wrappers and classes only"]
  X["coldReadTokens.test.ts, step number test, side-by-side check"]
  M -. read by .-> X
  T --> B --> S
  T --> C
  B --> C
  S --> C
  C --> X
```

**Files** [D]:

- `src/app/styles/tokens.css` is rewritten: Locked, Derived and Companion tokens, then the Alias block. `:root` and `color-scheme: light` stay.
- `src/app/styles/coldBase.css` (new) holds the shared components. `src/app/styles/coldScreens.css` (new) holds the per-screen layout. Both import nothing, use only `var(--name)` for colour, and put their phone rules in `@media (max-width: 640px)` blocks.
- `src/main.tsx` imports them after `guided.css`: `fonts.css`, `tokens.css`, `layout.css`, `screens.css`, `guided.css`, `coldBase.css`, `coldScreens.css`. Later files win at equal specificity, so the new rules override the old look without editing the old rules that tests pin.
- `layout.css`, `screens.css` and `guided.css` are edited only where a rule stops the new look and no test pins it. An old rule that a test pins stays, and is overridden in the new files. Removed rules are listed in the README.
- `fonts.css` does not change.

**Why two new files and not edits in place** [D]: the three old files carry about 280 lines of rules that tests read as text. New files let each task add one screen's rules and be reverted alone. The cost is some dead old rules, which a later clean-up may remove with the tests in hand. That clean-up is not part of this spec.

## Components and Interfaces

Rule for every row: add a wrapper element, a class or an `aria-hidden` decoration. Never rename a class, text, role, aria name or test id. Every new class needs a rule in a stylesheet (the class-coverage test). Each task reads the component and its tests first [C].

### Shared pieces

| Component (file) | Mock structure | What is added |
| --- | --- | --- |
| `TopBand` (`screens/TopBand.tsx`) | `.band` with `.band-row`, `.hero`, `.intro`, `.cta`, `.stepper`, `.steptrack` | Class `cold-band` on the `<header>` (keeping `top-band`). A slot element `<div className="band-hero">` between the brand and the step tracker, for the hero (see "The hero in the band"). The run-sample button sits in a `<div className="band-cta">` with the on-band outline button and note where the Landing supplies them. The Step_Track line (`<div className="step-line" aria-hidden="true"><i className="at1"/></div>`) is added after the tracker, with `at1`, `at2` or `at3` from `current.step` |
| `StepTrack` (`screens/StepTrack.tsx`) | `.stepper li` with `.ix` and `.tx` | `data-no`, `data-name` and `data-line` attributes (see "The step label fix"), and the small line below. No text change |
| `MarkIcon` (`parts/MarkIcon.tsx`) | `.mark` tile with the ghost glyph | A wrapper class `brand-mark` around the existing svg. The mark glyph stays the app's |
| `ScreenFrame` (`parts/ScreenFrame.tsx`) | `.body.flow` column | The `main` gets class `flow` in addition to `screen-frame`. The heading lookup also finds an `h1` in the band slot (see "The hero in the band"), with a new test case |
| `TintedCard` (`parts/TintedCard.tsx`) | `.card` | Class `card` added next to the `tint-*` class. A neutral tint renders as a white Card. Other tints keep their tint rule |
| `HeatButton` (`parts/HeatButton.tsx`) | `.btn.heat` | Class `btn heat` added. The play icon is added only on the Run_Sample_Button, as an `aria-hidden` svg |
| Quiet and text buttons | `.btn.quiet`, `.btn.text` | Class `btn quiet` or `btn text` added to the app's plain buttons by the screen task that renders them (`link-button`, `detail-back`, `run-sample-plain`, `drop-zone` choose button) |
| `Disclosure` (`parts/Disclosure.tsx`) | `details.more` | Class `more` on the `details` element. The marker is a CSS `::before`, so the summary text and accessible name are unchanged |
| `DropZone` (`DropZone.tsx`) | `.drop` | Class `drop` added. An `aria-hidden` icon tile `<span className="drop-icon">` with the upload svg, as the Mock's `.ico`. Classes `drop-zone-*` stay (the coverage test expands them) |
| `SampleList` (`SampleList.tsx`) | `.samples`, `.sample` | Classes `samples`, `sample`, `sn`, `sd`, `src` added next to existing ones |
| `ViewSwitch` (`parts/ViewSwitch.tsx`) | `.vswitch` | Class `vswitch` on the group, count in a `<span className="n">` if it is not already one |
| `VerdictChip` (`parts/VerdictChip.tsx`) | `.pill`, `.chip`, `.st` dots | Classes `pill` plus the verdict class. The words stay |
| `CompareRow` (`parts/CompareRow.tsx`) | `.compare`, `.cmp`, `.k`, `.v` | Classes `compare`, `cmp`, `actual`, `diff`, `k`, `v` added |
| `GhostMarker` (`parts/GhostMarker.tsx`) | `.g` tile, `.gh` map tile, `td.ghost` | No change to the svg or the backing rect. Classes and a CSS rule that colours it with `currentColor`, via `--ghost-icon` or white. The SVG fill stays `currentColor` and `var()` colours in CSS only |
| `MapKey` (`parts/MapKey.tsx`) | `.maplegend b` swatches | Swatch classes `k-f`, `k-t`, `k-w`, `k-mv`, `k-gh`, `k-ok` |
| `RecheckRow` (`parts/RecheckRow.tsx`) | `.redrop` | Class `redrop`, an `aria-hidden` icon tile and `strong` on the first words only if the text is already split that way. No text change |
| `FooterCredit` (`screens/FooterCredit.tsx`) | `.appfoot` | Class `appfoot`, `credit` and `links` wrappers. The app's text stays one sentence in plain text, so the Mock's two links are not added (the app text has no link) |
| `WorkbookMap` (`screens/WorkbookMap.tsx`) | `.map` tiles | No structural change. Tile classes `tile-*` get the fills and rings of Requirement 15 |
| `TriedStrip` (`parts/TriedStrip.tsx`) | `.strip .bar i` | Classes for held, broke and the mark. Bars keep their SVG or DOM form as the component draws them |
| `CopyBlock`, `CellSlot`, `RangeFields`, `TemplatePicker`, `MacrosWarning` | `.fld`, `.slotw`, `.tpls`, `.err` | Classes only, by the Step 2 task |

### Screens

| Screen (file) | Mock_Screen | Anatomy |
| --- | --- | --- |
| `Landing` (`screens/Landing.tsx`) | `scr-start` | Band: brand, hero (`landing-headline`), audience (`landing-audience`), `band-cta` with the Run_Sample_Button, "Use my own workbook" (the existing file picker trigger, restyled `btn onband`) and `landing-privacy` as the note; step tracker at 1. Column: card 1 is the existing "What a check finds" card, styled as `why`, with `landing-finds` as `points` (numbered tiles added by CSS counters on the `li`, so no text is added) and the two sentences as `fine`. Card 2 is the Drop_Zone, the File_Problem above it, and the Disclosure of samples. The Mock's three why-paragraphs, case story, "Real result" loop, judges buttons and badge have no app text and are not built |
| `SayScreen` (`screens/SayScreen.tsx`) | `scr-rule` | Band at step 2 with the file name on the step line. One card: `h2`, workbook line, template tiles (`TemplatePicker`), sentence (`RuleTemplate`) with `CellSlot`s styled as slots, hints, the `Disclosure` for range fields, and a `foot` with "Add rule"-type controls: the text button at left, the heat button at right |
| `RuleTemplate` (`screens/RuleTemplate.tsx`) | `.sentence`, `.slotw` | Class `sentence` on the sentence paragraph, `slotw` on `cell-slot`. The text input stays an `input` (see "Out of scope") |
| `FixScreen` (`screens/FixScreen.tsx`) | `.hint.warn`, `.chipbtn`, `.slotw.bad` | Classes only |
| `CheckingScreen` (`screens/CheckingScreen.tsx`) | `scr-checking` | Band at step 3 with the rule count on the step line. Card: `h2`, workbook line with the spinner, `checkview` with `bignum` (the app's progress text, split by CSS only if it is already two elements, else styled as one line) and the `progress` bar restyled as `bigmeter`, the app's own hint lines |
| `Overview` (`screens/Overview.tsx`) | `scr-overview` | Verdict card, `ViewSwitch`, overview card with sheet chips, `WorkbookMap` and `MapKey`, covering rules as `cover`, coverage text as `covstat`, `RecheckRow` |
| `ResultsView` (`screens/ResultsView.tsx`) | `scr-results` | Verdict card, `ViewSwitch`, findings card with chips, `flist` of `finding` articles, a foot, `RecheckRow`. The grouping and order are the app's |
| `FindingDetail` (`screens/FindingDetail.tsx`) | `scr-detail` | Two cards. Card 1: back text button, pill and cell, `means` line (the app's why text), the sentence as `rq quiet`, `CompareRow`, before and after tiles where `detail-figures` has them. Card 2: breaking input as `inputs` table (the app's list lines as rows if the app renders a list, restyled by CSS grid so the DOM does not change), the copy `HeatButton`, `caveat`, `TriedStrip` in a `Disclosure` |
| `AllClear` (`screens/AllClear.tsx`) | `scr-all-clear` | Verdict card in the `ok` form with the check tile, `ViewSwitch`, overview card with held tiles, a next-step card |
| `FileProblem`, `Toast`, `MessageBanner`, `FindingsPanel`, `WorkbookSummary` | no Mock_Screen | Restyled to the same tokens, cards and pills so they do not look foreign. Not compared in the screenshot check |

Where the Mock puts a heat button (Landing: Run the sample; Step 2: Check; Results: Add a rule; Detail: Copy; All clear: Add a rule), the app's one Heat_Button on that Screen takes the heat fill. If the app's one Heat_Button is a different control, the app's choice wins and the Mock's differs, and the README records it.

## The step label fix

**Today** [C]: `StepTrack` renders `<span class="step-label">1 Open a sheet</span>`. The Mock draws a numbered circle beside the name. Drawing the circle next to today's label shows the number twice. Five existing tests and two e2e files pin the label as one text node and the button name as "1 Open a sheet, done" (the table above), so the label text cannot change and the component cannot split it.

**Design** [D]. The DOM text stays. The visible copy comes from CSS generated content:

1. `StepTrack` adds `data-no` ("1"), `data-name` ("Open a sheet") and, if there is a file name or rule count to show, `data-line`. The values come from `info.step` and `nameOf(info)`, which the component already has. These are attributes on the `li`, not new text nodes.
2. The existing `.step-text` (label, separator and state word) stays in the DOM and is clipped at every width: `position: absolute; width: var(--clip-size); height: var(--clip-size); overflow: hidden; clip-path: inset(50%); white-space: nowrap`. It is the accessible name, and the one DOM copy of the number. The phone rule in `layout.css` already clips it at 640px and is not edited.
3. `.step-item::before` draws the number circle with `content: attr(data-no) / ""`, and for a done step `content: "\2713" / ""` (a check mark). `.step-item::after` draws the name with `content: attr(data-name) / ""`, and the small line with a second pseudo-element on the button. The `/ ""` form gives the generated content an empty text alternative, so screen readers read the clipped label once and not the generated text twice. A browser that does not support the alternative-text syntax falls back to the declaration without it, so a rule without `/ ""` comes first, and the supporting rule second in the same block.
4. The `.step-phone` paragraph ("Step 1 of 3: Open a sheet") stays in the DOM. At phone width it duplicates the current name that the tile now shows, so it is clipped the same way as `.step-text` and not shown. The task reads `phoneLayout.test.ts` first and keeps whatever it pins. If it pins `display: block` at phone width in `layout.css`, a later, equal-specificity rule in `coldBase.css` overrides it without editing the test.
5. At phone width, the non-current tiles show the circle only: `.step-item:not(.step-current)::after { display: none }` inside the 640px block.

**Alternatives rejected** [D]:

- Change the label to "Open a sheet" and draw the number: five tests and two e2e files pin the old text. The owner's rule says never edit a test, so this would need approval first.
- A visible, aria-hidden copy of "1" and the name in the DOM: it adds text to `textContent`, and `StepTrack.separator.test.tsx` pins the exact `textContent` of the button.
- `::first-letter` on the label to draw the digit as the circle: it cannot draw the check mark of a done step and its box model is limited.

**Limit** [D]: generated content is not selectable and not found by a text search. That is accepted, because the same words are in the clipped label.

**Test** (task 3.5) [D]: the step number test has three parts. (a) A jsdom test renders `StepTrack` and checks that `data-no` and `data-name` are present, and that the clipped label text is the only element whose text holds the number. (b) A CSS text scan checks that `.step-text` is clipped at all widths and that the `::before` and `::after` rules use `attr(data-no)` and `attr(data-name)`. (c) A Browser_Guided_Test reads `getComputedStyle(li, '::before').content` and the bounding box of `.step-text`, and counts the visible occurrences of each digit as 1. Limit: jsdom applies no CSS, so only (c) shows what a browser paints.

## The hero in the band

**Today** [C]: `TopBand` is rendered by `App` outside `ScreenFrame`. The Landing's `h1` and audience paragraph are inside `<main>`, below the band. The Mock puts the hero inside the band, and the band's gradient runs behind it. `ScreenFrame` moves focus to the first `h1` inside `main` on a Screen change.

**Options** [D]:

- **A, a slot and a portal.** `TopBand` renders an empty `<div className="band-hero">` and shares its element with the Landing through a small React context. The Landing renders its headline and audience paragraph into the slot with `createPortal`, and renders them in place when there is no slot (so every test that renders `Landing` alone still finds them). `ScreenFrame` looks for the first `h1` inside `main` or inside `[data-band-hero]`.
- **B, flatten with `display: contents`.** `main` and the Landing's wrapper become `display: contents`, and one grid paints the band behind the header, the headline and the audience. No DOM change. Rejected as the default, because `display: contents` on `<main>` has had landmark bugs in some browsers.
- **C, two bands with the same gradient.** A visible seam between the header and the hero (the gradient is diagonal). Rejected.

**Default: A.** Task 4.1 starts by reading `pageFrame.test.tsx`, `Landing.test.tsx` and the App tests for any assumption that the `h1` is inside `main` or that the band holds no headline. If a test pins that, the task stops and reports it to the owner, and does not edit the test. The fallback is B.

## Style attributes found

**Requirement 27 asks for this section to be filled in by task 2.1.** What is known now [C]:

- A scan of `src/app`, `src/rules` and `src/client` for `style=`, `style:`, `.style.` and `setAttribute('style'` finds one source in a component: `src/app/RuleResultView.tsx` lines 32, 41 and 44 (`style={KEEP_SPACES}`, `white-space: pre-wrap`). That component is mounted by `RulesPanel` and tests, and by no Screen of `App.tsx`. It is not the Say_Screen's source.
- The owner observes 33 Style_Attributes on Step 2 in a browser. This design has not reproduced that and does not know the source. It may come from an element the static scan cannot see (for example a library, a generated SVG, or an element whose style is set by a ref callback) or from an extension in the owner's browser.
- The production policy is `style-src 'self'` (`src/security/csp.ts` line 20) [C]. A Style_Attribute is blocked by it, so the 33 attributes would show as console violations and not as paint. This is a reading of the policy, not a browser result.

**Method for task 2.1** [D]:

1. Write a throwaway-free test helper `src/testing/styleAttributes.ts` that renders a Screen and returns `[...container.querySelectorAll('[style]')]` as tag, class and the first 40 characters of the attribute.
2. Render the Say_Screen with a loaded sample workbook (the `src/testing/guidedFlow.ts` helper builds this flow [C]) and count.
3. In the production build served by `e2e/server.ts`, open Step 2 in Chromium with the sample loaded, and log `page.locator('[style]').count()` and the tag and class of each. A Browser_Guided_Test file may keep this check (`e2e-guided/coldread.styles.spec.ts`).
4. If the count is not 33 in either, say so in this section and in the README, and report the figure the owner saw as not reproduced.
5. For each source found, replace the attribute with a class and a rule in `coldBase.css`, and record the element, file and replacement here.

The ten Screens are Landing, Loading, File_Problem, Say_Screen, Fix_Screen, Checking_Screen, Overview, Results_View, Finding_Detail and All_Clear_State. The test renders each from the spec 3 test fixtures [C, read first].

## Phone layout

The Mock's narrow rules [M] become one `@media (max-width: 640px)` block in `coldBase.css` and one in `coldScreens.css` [D]:

- Band: `padding: 20px 16px 88px; gap: 14px`; hide the badge and tagline (the app has none to hide; the rule is kept for later).
- Column: `padding: 0 12px 28px; gap: 16px; margin-top: -64px`. Cards: `padding: 22px 20px; gap: 20px`. Card `h2`: `--fs-18`.
- Step tracker: `display: flex`; tiles `padding: 8px; flex: none`; the current tile `flex: 1 1 auto`; non-current names hidden.
- Compare row: two columns. Field rows, `ba` and the verdict: one column. View switch: `justify-self: stretch`. Recheck button: `margin-left: 0`.

The Mock's 560px container query is replaced by the 640px viewport query (Requirement 25, criterion 2). The Side_By_Side_Check at the phone width screenshots the app at 390px wide and the Mock with its frame width set to 390px by the check script (a test-tool override, not in the Mock file).

## Verification

Three layers. None is claimed to have run until it has.

### 1. Token coverage test (`src/app/styles/coldReadTokens.test.ts`) [D]

- Reads the Mock file, takes the text of the `.cr {` block, and parses every `--name: value;` declaration whose name is in the Locked_Token list of this document. Fails if the Mock no longer declares one (the list and the Mock must agree).
- Reads `tokens.css` and compares, after lower-casing and removing white space, every Locked_Token value to the Mock's. Fails on a missing or differing token.
- Checks every Derived_Token of the table has the value of the table, and that every Companion_Token is declared with a comment that names the token it replaces.
- Scans every `src/app/styles/*.css` other than `tokens.css` for a hex colour, a colour function and the colour names of `styles.test.ts`, and fails on one. This repeats a check of `styles.test.ts` on purpose: the new test names the Locked_Tokens in its failure message.
- Checks that every old alias resolves, by the same `var()` walk the contrast test uses, to a hex colour.
- Limits: a text scan, not a CSS parser. It compares declared values, not painted colour.

### 2. DOM tests [D]

- `src/app/styles/coldReadScreens.test.tsx`: renders each of the ten Screens and checks `container.querySelectorAll('[style]')` is empty. It reuses the spec 3 fixtures and helpers and adds none to production code. Limit: jsdom, not the built page.
- `src/app/screens/StepTrack.coldRead.test.tsx` (new file, no edit to the old ones): the step number test of task 3.5.

### 3. Side-by-side screenshot check [D]

Procedure, run by a Playwright script `e2e-guided/coldread.shots.spec.ts` that is not part of the Gate and not part of the pass count of the Browser_Guided_Tests (it writes files and makes no assertion about looks):

1. Build the app with `docker compose run --rm dev npm run build`. Serve `dist/` with its `_headers` through `e2e/server.ts` (`APP_PORT` 4173), which applies the built `_headers` to every response, so the page runs under the production policy [C].
2. Serve the repository's `docs/design/` and `public/fonts/` from a second static origin of the same script, or open the Mock by file URL. The Mock's font URLs are `../../public/fonts/...`, so it must be opened from its own path in the repository, not copied.
3. For each Mock_Screen, in Chromium at 1280px wide and at 390px wide: screenshot the `.frame` of the Mock with the id (at 390 the script sets the frame's width by `addStyleTag`, which is allowed in the check tool and not in the app), and screenshot the app at the same width after reaching the matching state through the helpers of `e2e-guided/helpers.ts` [C]: `scr-start` is the Landing, `scr-rule` the Say_Screen after the sample loads and Step 2 is chosen, `scr-checking` a held run (`holdRuns` helper), `scr-overview` and `scr-results` after `runTheSample` with the Findings view chosen, `scr-detail` after "See why", and `scr-all-clear` after a run of `commission-correct` [D, the exact helper calls are for task 16.2 to confirm].
4. Write the images to `local/design-shots/` (git-ignored, not committed) as `<screen>-<width>-mock.png` and `<screen>-<width>-app.png`.
5. A reviewer opens each pair and records, per screen and width, what matched and what did not, in `docs/design/README.md`. The app's text differs from the Mock's by design (the Mock's text is mock data), so the comparison is of structure, colour, type, spacing and shape.
6. The record names the browser (Chromium, the version of the dev image), the widths, the sample used for each screen, and that the check is by eye. It does not claim a pixel match.

Limits [D]: Chromium only; the app's real text and content differ from the Mock's; the sheet preview and the "Real result" panel have no app counterpart; a held state (`scr-checking`) depends on the test hooks of `e2e-guided`; no pixel diff tool is added, because that would be a new dependency.

### Done means

Requirement 28, criterion 7: `npm test`, `npm run test:e2e-guided`, `npm run test:e2e` and `npm run build` pass in the container, the Gate passes on the clean committed head, and `docs/design/README.md` holds the screenshot record. Until then the work is not described as done.

## Out of scope

Judged out of scope after reading the Mock [D]:

| Mock element | Why it is out |
| --- | --- |
| Mock data and review notes named in the Mock's header: the "Needs rules-check privacy review" flag, the judges links, the six sample names, the "Rates" and "Summary" chips, the map layout, "2,540 of 4,096", and the holds and can't-test findings | The Mock says these are not app copy. The app keeps its own |
| The hero's "For judges: Demo video, How it was built" buttons | The app builds judge links from `siteConfig` only when configured [C]. They are restyled as text links on the band if present, and none is added |
| The "What a check finds" loop panel (the "Real result" flag, Rule, Input and Pay rows) | It is mock content for the AI-built sample, and the app has no such copy. Adding it would add text and a claim of a real result |
| The three "Why it exists" points and the case story and compare row on the Landing | The app has the "What a check finds" list instead. Its list takes the points style. The Mock's paragraphs are not added |
| The badge "Runs in your browser" and the tagline | The Mock hides the tagline in round 4, and the app's privacy sentence already says it |
| The `select` element in the slots of the Step 2 sentence | The app uses text inputs with its own validation and Fix_Screen. Replacing them with selects is a behaviour change. Only the look is ported |
| The logo slot (dashed square) in the credit footer | It is a placeholder for a logo the owner has not supplied |
| The big meter's shine animation | `styles.test.ts` caps durations at 200ms, and spec 3 requires motion of 200ms or less |
| `@container` queries and `cqi` units | Not allowed by `styles.test.ts`. Replaced by media queries |
| The Mock's review shell, journey map, phone frames, style sheet page and brand pages | Removed by the transcription already (the Mock's header says so) |
| A dark theme, a CSS framework, an icon or font package | Out of scope by the introduction |
| The "2 more kinds" tile as a new control | The app has its own "more" disclosure (`SayScreen`, `moreOpen`). It is restyled, not replaced |
| The sheet preview ("Where it breaks") if `ResultsView` and `FindingDetail` have no such grid | Requirement 14, criterion 5. The restyle adds no new data view. Task 11.1 reads the components and reports which of the Mock's grids the app has |

## Open points for the owner

Decided by the owner on 2026-12-04, by the owner's rule "match the mock; core functionality over perfection":

1. **Heat colour and AA.** Decided: the heat buttons use the locked `--heat` gradient exactly as the Mock does (owner: "heat-gradient pill buttons" must match). Every existing contrast test stays green; the Companion `--heat-aa-a` is used only as the value of the old alias `--color-heat`, because `tokens.contrast.property.test.ts` needs `--color-on-heat` on `--color-heat` at 4.5. `--heat-aa` is declared and unused. Known limit [N]: white text on the heat gradient measures 2.59 at the tangerine start and 3.97 at the raspberry end, below 4.5. `coldReadContrast.test.ts` pins both figures.
2. **Motion above 200ms.** Decided: use the Mock's motion tokens wherever existing tests allow; reduced motion always turns them off. `styles.test.ts` caps every duration at 200ms, so only `--t-fast` (150ms) is used, inside `prefers-reduced-motion: no-preference`. `--t-base`, `--t-enter` and `--stagger` are declared and unused. The meter shine is not built.
3. **Hero placement.** Decided: option A (a slot in TopBand that the Landing renders into). Built, then blocked: `e2e/lockdown.spec.ts` line 291 waits for `#app-root main h1`, so the Landing heading must stay inside `<main>`. Option A was removed and option B built (see "The hero in the band", below). The test was not edited.
4. **The step label.** Decided: the visible number once from generated content, the accessible name keeps the step. Built as "The step label fix" describes.
5. **Style attributes.** Decided: run task 2.1's reproduction check; if it also finds none, tick group 2 as "not reproduced" and keep the guard test. Claude Code checked the production build on Step 2 (Correct commission sheet sample) and found 0. See "Style attributes found: result".

## Build record (2026-12-04)

### The hero in the band: option B as built

`e2e/lockdown.spec.ts` (line 291, `page.waitForSelector('#app-root main h1')`) pins the Landing `h1` inside `<main>`. With option A the heading moved into the band and the four Engine_Worker and Import_Worker lockdown cases timed out at 30s waiting for it. Option B is built in `coldBase.css`: on the Landing only (`.app-page:has(.screen-landing)`), `.app-page` is one grid of three columns, the band header, `<main>` and `.screen-landing` are `display: contents`, and their children take grid rows in the Mock's order (brand row 1, headline 2, audience 3, call to action 4, Step_Track 5, line 6). An `.app-page::before` grid item spans rows 1 to 6 and 104px below them (88px at phone width) and paints `--thermal`, so one gradient runs behind the header and the hero with no seam. The DOM is unchanged and `ScreenFrame` is unchanged. Limit: `display: contents` on `<main>` has had landmark bugs in some browsers; in Chromium the e2e suites that find `main` pass. Other browsers were not tried.

### Style attributes found: result

- jsdom (`src/app/styles/coldReadScreens.test.tsx`): 0 `[style]` elements on the Landing with its band, the File_Problem (four problems), the Checking_Screen, the All_Clear_State and the Step_Track. The Say_Screen, Fix_Screen, Overview, Results_View and Finding_Detail were not rendered in jsdom (they need a loaded workbook and rules store); the browser check covers them.
- Chromium (`e2e-guided/coldread.styles.spec.ts`, production build under the production policy): 0 `[style]` elements on each of the ten Screens that `walkScreens` reaches (landing, file problem, loading, say, fix, checking, overview, results, detail, all clear). It ran and passed on 2026-12-04.
- The owner's figure of 33 on Step 2 is **not reproduced**. No source was found, so task 2.2 changed no component. `RuleResultView` keeps its pinned inline style and is mounted by no Screen of `App`.

### Rows added to "Derived tokens"

| Name | Value | Mock use |
| --- | --- | --- |
| `--means-bg` | `#f2f8ff` | `.means` fill, pressed template tile (round 3) |
| `--means-line` | `#cfe1f7` | `.means` border |
| `--flag-bg` | `#ffe9a8` | `.flag` fill |
| `--flag-ink` | `#6b4a00` | `.flag` text |
| `--broken-glow` | `0 18px 40px -22px rgba(214,31,91,.55)` | `.finding.broken` shadow, round 1 |
| `--muted-cell` | `#a5b8c6` | `.grid td.muted` |
| `--pill-broken` | `linear-gradient(115deg, #ff7a3d, #d61f5b)` | Broken pill fill |
| `--band-done-tile` | `rgba(255,255,255,.08)` | `.stepper li` done tile fill (round 4, J7) |
| `--filled-bg` | `#e3f5fc` | `.filled` fill (round 4, J1) |
| `--filled-line` | `#bfe6f6` | `.filled .spin` ring (round 4, J1) |
| `--preview-typed` | `#fff4ec` | `.grid td.in` typed cell tint (round 4, G8) |

### Aliases that keep their old value

Two old aliases keep their old hex value instead of pointing at a new token, because `src/app/styles/ghostBacking.fix2.test.ts` pins their ratios: `--color-text` stays `#1f2328` (line 62 expects 15.8 on `--color-surface`; `--ink` gives 16.42) and `--tile-broken` stays `#c0392b` (line 68 expects 5.44 for white on it; `--broken` gives 4.99). The new rules use `--ink` and `--broken` directly.

### Other conflicts met while building

| Test | What it pins | What was done |
| --- | --- | --- |
| `e2e/sample-and-responsiveness.spec.ts` line 119 | After a sample opens, nothing is requested except the sample and the two worker scripts | The Mock's mono font on the Step 2 slot inputs and the workbook name pill fetched the two IBM Plex Mono files on first use, which the test counts. Both use the sans font. Mono stays where the old app already used it and on later Screens |
| `e2e-guided/layouts.spec.ts` (360 by 640) | Text fields at 16px or more at phone width | The Mock's 13px fields are reset to `--size-field-text` inside the phone block |
| `classCoverage.test.ts` | Every class has a selector, and a template literal class needs a prefix source | The Step_Track line class is chosen from three literal strings (`at1`, `at2`, `at3`), not `at${n}` |

### Not built

- "Use my own workbook" on the band (task 7.1): the file input lives inside `DropZone`, and a second trigger outside it would need new wiring. None added.
- The sheet preview ghost cell (Requirement 14): `ResultsView` and `FindingDetail` draw no sheet grid (task 11.1), so criterion 5 applies.
- A verdict card on the Results_View: the app's Findings Screen has no summary line to style. The Overview summary line takes the verdict card with the ghost tile.
- The Mock's `select` slots, the "Real result" loop, the case story, the badge, the judge links and the logo slot, as "Out of scope" lists.

## Strict review round 1 (Requirement 29, tasks group 17)

Source: the round 1 review (kept outside the repo). All parts below are CSS plus thin markup. No hook, state or text changes. A new class gets a rule in `coldBase.css` or `coldScreens.css` (`classCoverage.test.ts`).

### The step state fix

`coldBase.css` drew the check on `.step-done .step-button::before`, which also matched a done Step that is current (Step 2 after a visit from a result). The rule is now `.step-done:not(.step-current)`. The current rule (white tile, heat circle, `attr(data-no)`) then wins. No markup change: `StepTrack` already writes both classes.

### The hero grid with the loop card

On the Landing the page grid of option B gets named lines: `content-start`, `hero-end`, `loop-start`, `content-end`. Below 900px there is one `content` column as today. At 900px and wider the columns are `32px 1.25fr 40px 1fr 32px`; the headline, intro and call to action take the first column and the "What a check finds" card (`TintedCard` with the added class `loop`) takes the second, rows 2 to 4. The band content is full width with 32px padding on every Screen (`.cold-band` padding), and the reading column cards are 712px (`min(712px, 100%)`). The card keeps its text, list and two fine lines; only size changes.

### The onband label for the file input

`DropZone` takes an optional `inputId`. The Landing's zone sets `landing-file-input`. `TopBand` takes `ownWorkbook`, and when set renders `<label htmlFor="landing-file-input" className="btn onband">Use my own workbook</label>` after the Run the sample button. A label for a hidden file input opens the picker in the browser, so no handler and no wiring is added. It is a label, not a button, so `oneHeat` and the role queries of existing tests do not see it. While a load runs the label gets `aria-disabled`.

### The finding card anatomy

A new part `src/app/parts/FindingCard.tsx` renders for a broken rule in the Results_View: a header row (`finding-head`: the solid `BROKEN` pill with `--pill-broken`, the cell as a ref chip, a "See why" link that calls `onDetail`), the app's sentence unchanged (cell refs are not split into chips, because tests match the sentence as one string), the compare row (`finding-figures`: Expected, Actual, Off by from `detailView`), and "Where it breaks" with the `SheetPreview`. The old "Broken" `VerdictChip`, why line, cell line and "See the details" link stay in the DOM for the tests that read them, and are styled small inside the card. The data comes from `detailView(rule, result, binding, noNumberFormats)`, the same pure function the Finding_Detail uses.

### The sheet preview grid built from the breaking input

`src/app/parts/previewModel.ts` is a pure function from the `DetailView` (`compare.after.rows` for the input cells, `compare.after.watched` for the broken cell) to rows and columns: it parses each label `Sheet!B19`, keeps the cells on the broken cell's sheet, takes the sorted distinct columns and rows, and inserts a gap column "C to L" where the columns are not adjacent. `SheetPreview.tsx` renders a `table.sheet-preview`: input cells in `--typed` colours with their value, other cells as "...", and the broken cell as `td.ghost` (cold border, `--glow-cold`, a decorative ghost icon with `aria-hidden`, mono value). There is exactly one `td.ghost`. Limits: cells on another sheet than the broken cell are left out of the grid (their values stay in the Breaking_Input list), and a gap of rows shows only the rows that hold a cell.

### The compact map

`WorkbookMap` keeps `CELL = 14` and every viewBox, hit and marker figure in viewBox units, and the svg `width` and `height` stay the viewBox size. A scale to 18px tiles was built and removed: `e2e/ghost-geometry.spec.ts` and `e2e/demo-path.spec.ts` pin the ghost marker at 20 by 18 CSS px on the 14px tile, and the WorkbookMap unit tests pin the viewBox. So the tile stays 14px, `.map-frame` gets a `max-height` (360px) and keeps `overflow: auto` and its focusable frame. The Overview body becomes a grid at 700px and wider: the map, its key and the counts at the left, the rules as small cards in a 240px column at the right. Column letters and row numbers are not drawn: `MapSheet` holds tile indices relative to a drawn range, not addresses of the sheet, so a header would be invented. Sheet chips are not built either: the existing component draws every sheet one under the other.

### The recheck card

`RecheckRow` is a dashed card of its own (CSS on `.recheck-row`), in one wrapping row: the text, the icon, the quiet button. On the Results_View it sits under the findings card, above "Sheet notes" (`ResultsView.test.tsx` pins that order). It is not added to the Overview: `App.overview.test.tsx` and `App.openRace.test.tsx` expect no drop zone and no File_Problem there (task 17.21 skipped). The text and `DropZone` (variant `recheck`) are unchanged.

### The action rows

Each Screen that ends a card with actions uses one `.actions-row` rule: a top divider, muted text or a text button at the left, the heat button at the right. The Say_Screen row holds the existing "Check rules" button at the right and the existing text button at the left where the app has one. The Results_View row holds a muted line and "See why it breaks". The Finding_Detail copy row holds a sentence and "Copy the breaking input".

### The footer row

The footer is a flex row the width of the 712px column with `justify-content: space-between`, and the credit sentence stays one plain sentence (a test pins it as one text). The app has no footer links, so the right side is empty and the row is partly done: left-aligned text in the column's width, with no right-hand links. This is recorded in the task.

## Map addresses and live progress (Requirement 30, tasks group 18)

Source: the round 2 review (kept outside the repo), Overview item 1 and Checking item 1.

### Map addresses

`MapTileView` gains `sheet` and `address` (canonical A1 text; in blocks mode the first cell of the block). `MapSheet` gains `originCol` and `originRow` (1-based sheet column and row of drawn column 0 and row 0), `usedRange` and `shownRange` (A1 ranges as text) and `windowed`. `mapView` already placed tiles relative to the sheet minimum, so gaps inside the used range were kept; the origin was thrown away and is now kept.

A sheet in cells mode that is wider than 50 columns or taller than 50 rows is windowed (`MAP_WINDOW_COLS`, `MAP_WINDOW_ROWS`): the box of the cells that rules use (inputs and broken cells), plus 2 cells of margin, clamped to the used range and capped to the window size. With no rule cell the window starts at the used range origin. Tiles outside it are not drawn; the summary line still counts the whole sheet.

### Drawing the headers

The svg keeps its viewBox, `CELL = 14`, the hit layer and the marker, so the geometry tests hold. The headers are HTML around the svg, in a CSS grid inside the same `.map-frame`: a row of 14px-wide column letters (`.map-cols`) and a column of 14px-tall row numbers (`.map-rows`), mono, `aria-hidden`. A note under the map ("Showing B2:AA41 of the used range A1:AZ200.") says what a window shows. The frame shrinks to the grid (`width: fit-content; max-width: 100%`) and scrolls inside.

### Scenario progress

The page, not the Engine_Worker, sends one scenario at a time (`CheckContext.send` posts one run per request), so the count lives in `CheckContext`. After each run is answered it reports `{ type: 'ruleProgress', checkId, id, tried, total }` through `deps.report`, at most once every 100 ms by `deps.clock`. `tried` is baseline plus probe plus reference runs; `total` is the Probe_Budget. The reducer keeps `scenarios: { id, tried, total }` on `CheckProgress`, clamps `tried` to `total`, ignores a report for another Check or a rule that is not running, and clears it on `ruleChecked`. It also keeps `triedDone`, the sum of `scenariosTried` of finished rules. No message crosses the worker boundary, so the worker protocol is unchanged (spec 1: it stays as is). This differs from the owner's wording ("the engine worker posts progress"), because the worker never sees a rule, only single scenarios.

### The meter

`CheckingScreen` takes optional `triedDone` and `ruleTried`. The fill is `(finished + ruleTried / budget) / total`, and the count line reads `triedDone + ruleTried` of `total * budget`. The visible meter is a `div.bigmeter[role=progressbar]` holding `i.meter-w-N` (N from 0 to 100 in steps of 5). The native `progress` element stays with its per-rule `value` and `max` because tests pin it; it is visually hidden and `aria-hidden`, so assistive technology meets one progress bar. The width transition is inside `prefers-reduced-motion: no-preference`.

### Limits

If the sample check ends faster than the browser paints, no partial fill shows. The measured duration is recorded in tasks.md. No delay is added.

## Deep review round 3 (Requirement 31, tasks group 19)

Source: the round 3 review (kept outside the repo). Styles sit in `coldScreens.css` under "Deep review round 3". Where the build differs from the finding:

- **Placeholders** use `--ink-2`, not `--ink-3`. `--ink-3` fails AA on the chip fill, and an existing test forbids it as a text colour. The older `--ref-ink` placeholder rule stays, because another test pins it, and a later rule of the same weight wins.
- **Empty field.** `validateBinding` writes an empty address as the sheet and a bang ("Tracker!"). `hintsFor` reads a subject that ends in a bang as an empty field and writes "The {role} cell is empty." The role words come from the parameter name. No other hint changes.
- **Recheck card.** The drop zone keeps its element (it takes the drop and holds the input) and becomes `display: contents` inside the card, so its icon, button and text sit in the card's grid. Its own sentence and size limit are clipped for assistive technology. The phone height bug was `flex: 1 1 18rem` on a column.
- **Detail header.** The pill and the chip are `aria-hidden` and visual. The one accessible text is the clipped "Broken at {cell}" span.
- **Count pills.** Status classes come from a lookup, not a template string, so `classCoverage.test.ts` needs no new prefix. Desktop places the list at the top right of the card by position; markup order is unchanged.
- **Landing inset.** The page grid inherited a 24px column gap. It is 0 now, and 24px again from 900px, where the hero columns were drawn with it.
- **Ink.** `--color-text` keeps its value (a test pins its ratio). Usages moved to `--ink`.
- **Skipped:** footer links (pinned text and no-link tests, no repository URL on file) and the link colour (fails AA on `--bg`).

## Overview card to the mock (Requirement 32, tasks group 20)

The SVG map, its pattern key and its hit layer are replaced by the mock's HTML grid. `WorkbookMap` renders `.map-wrap > .map`: a grid of flex rows (a header row of column letters, then a row number and one `i` for each cell), 20px columns and 18px cells with a 3px gap, from the stylesheet. Flex rows replace a `repeat(N, 20px)` template because N changes with the sheet and a `style` attribute is not allowed. The crop (`mapCrop.ts`) keeps every drawn column and the rows within 4 of the cells the rules use, so a wide grid scrolls sideways in `.map-wrap` and a tall one grows the card with no inner scroll. `mapTiles.ts` is unchanged: it already windows to 50 by 50 and carries origins and addresses. `coverRules.ts` gives each rule its status, the cells it watches and moves (from `validateBinding`) and its notes; `mapCells.ts` turns a sheet, those rules, the pointed-at rule and the all-clear flag into cell class words (`t`, `f`, `ct`, `mv`, `w`, `ok`, `gh`, `on`). Pointing at or focusing a cover row sets the pointed-at rule in `OverviewCard` state; the map gets `focus` and that rule's cells get `on`, and the stylesheet dims the rest. The ghost is the grid cell with the ghost svg centred by the grid and its glow a plain `box-shadow` on the cell, so no offset exists. Its press target is a 44 by 44 `::after`. Its name is "Open details for Tracker!M21, which broke a rule". Sheet pills come from the model's sheets; a pill's dot is broken, then holds, then can't test, then plain, by the sheet of each rule's watched cell. Blocks mode keeps its blocks as cells with the same classes and no headers.

Kept though the mock lacks them: the "Rules" label above the cover rows, the honesty line, the Heat_Button, a rule's notes (a lookup warning on a held rule) and a "Fix this rule" button on a rule that could not run. Deviations from the mock: map header text is `--ink-2` because `coldReadContrast.test.ts` forbids `--ink-3` as text; a cannot-test cell uses the mock's `.ct` look but has no legend entry, because the mock's legend has none. The old `tileShapes.ts` geometry and the `GhostMarker` tile form stay in the code, because other tests pin them, but the map no longer uses them.

