---
name: Chips Sound
description: A multichannel field recorder whose main window is a film slate, chalk on charcoal, one colour bar per microphone.
colors:
  slate: "#24272b"
  slate-deep: "#1c1e21"
  slate-raise: "#2d3136"
  slate-hover: "#33373d"
  line: "#3a3e44"
  line-strong: "#4a4f56"
  hatch: "#2a2d31"
  chalk: "#ecebe6"
  chalk-soft: "#c9c8c2"
  dust: "#9a9da3"
  rec: "#e0483c"
  rec-deep: "#5a1f1a"
  rec-line: "#6b2e28"
  rec-text: "#f3c2bc"
  amber: "#f0a43a"
  amber-ground: "#2e2a22"
  amber-line: "#5a4a2c"
  amber-text: "#f3d9a8"
  bar-yellow: "#e3cf4f"
  bar-cyan: "#3fb6c9"
  bar-green: "#5fb35a"
  bar-magenta: "#c4569f"
  bar-blue: "#5b7fe0"
  bar-violet: "#9a7fe0"
  bar-mint: "#7fc9a8"
typography:
  display-time:
    fontFamily: "Barlow Condensed, Barlow, system-ui, sans-serif"
    fontSize: "48px"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0.01em"
    fontFeature: "tnum"
  display:
    fontFamily: "Barlow Condensed, Barlow, system-ui, sans-serif"
    fontSize: "40px"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0.01em"
    fontFeature: "tnum"
  headline:
    fontFamily: "Barlow Condensed, Barlow, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "0.04em"
  title-readout:
    fontFamily: "Barlow Condensed, Barlow, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "0.03em"
  title:
    fontFamily: "Barlow, system-ui, -apple-system, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: "Barlow, system-ui, -apple-system, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.4
    fontFeature: "tnum"
  body-small:
    fontFamily: "Barlow, system-ui, -apple-system, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.4
  caption:
    fontFamily: "Barlow, system-ui, -apple-system, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.4
  label:
    fontFamily: "Barlow Condensed, Barlow, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0.12em"
  key:
    fontFamily: "Barlow Condensed, Barlow, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0.08em"
rounded:
  cell: "1px"
  chip: "2px"
  mark: "3px"
  sm: "4px"
  row: "5px"
  md: "6px"
  pill: "10px"
  round: "50%"
spacing:
  hair: "2px"
  tight: "6px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  rail-inset: "20px"
  xl: "24px"
  gutter: "28px"
components:
  record-button:
    backgroundColor: "transparent"
    textColor: "{colors.rec}"
    rounded: "{rounded.round}"
    size: "76px"
  record-button-armed-core:
    backgroundColor: "{colors.rec}"
    rounded: "{rounded.round}"
    size: "52px"
  record-button-recording-core:
    backgroundColor: "{colors.rec}"
    rounded: "{rounded.sm}"
    size: "28px"
  button:
    backgroundColor: "{colors.slate-raise}"
    textColor: "{colors.chalk}"
    rounded: "{rounded.md}"
    padding: "0 14px"
    height: "36px"
  button-hover:
    backgroundColor: "{colors.slate-hover}"
  icon-button:
    backgroundColor: "transparent"
    textColor: "{colors.dust}"
    rounded: "{rounded.md}"
    size: "28px"
  icon-button-hover:
    backgroundColor: "{colors.slate-hover}"
    textColor: "{colors.chalk}"
  key-cap:
    backgroundColor: "transparent"
    textColor: "{colors.dust}"
    typography: "{typography.key}"
    rounded: "{rounded.mark}"
    padding: "3px 5px"
  slate-field-value:
    backgroundColor: "transparent"
    textColor: "{colors.chalk}"
    typography: "{typography.display}"
  stepper:
    textColor: "{colors.dust}"
    rounded: "{rounded.sm}"
    size: "22px"
  switch-off:
    backgroundColor: "{colors.line}"
    rounded: "{rounded.pill}"
    width: "34px"
    height: "20px"
  switch-on:
    backgroundColor: "{colors.chalk-soft}"
    rounded: "{rounded.pill}"
  arm-mark:
    backgroundColor: "transparent"
    textColor: "{colors.chalk}"
    rounded: "{rounded.mark}"
    size: "16px"
  arm-mark-armed:
    backgroundColor: "{colors.chalk}"
  channel-row:
    rounded: "{rounded.row}"
    padding: "5px 6px"
    typography: "{typography.body-small}"
  channel-row-hover:
    backgroundColor: "{colors.slate-raise}"
  lane:
    height: "76px"
    typography: "{typography.title}"
  lane-compact:
    height: "44px"
  meter-cell:
    backgroundColor: "{colors.slate-raise}"
    rounded: "{rounded.cell}"
  meter-cell-on:
    backgroundColor: "{colors.chalk-soft}"
  meter-cell-hot:
    backgroundColor: "{colors.amber}"
  hint:
    backgroundColor: "{colors.amber-ground}"
    textColor: "{colors.amber-text}"
    rounded: "{rounded.row}"
    padding: "8px 10px"
    typography: "{typography.caption}"
  hint-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.dust}"
  notice:
    backgroundColor: "{colors.slate-deep}"
    textColor: "{colors.chalk}"
    rounded: "{rounded.md}"
    padding: "12px 12px 12px 16px"
    typography: "{typography.body-small}"
  badge:
    backgroundColor: "transparent"
    textColor: "{colors.amber}"
    rounded: "{rounded.mark}"
    padding: "2px 8px"
  ghost-add:
    backgroundColor: "transparent"
    textColor: "{colors.dust}"
    rounded: "{rounded.sm}"
    padding: "3px 8px"
    typography: "{typography.caption}"
---

# Design System: Chips Sound

## Overview

**Creative North Star: "The Clapperboard"**

The recording window is a film slate. The header is the board itself: a clapstick band of diagonal stripes on top, then the take announced in chalk (Oturum, Scene, Take, duration) in big condensed numerals across charcoal. Every armed microphone owns one stripe colour of that clapstick, and the same colour follows it as the bar in the rail, the chip at the head of its lane, and its waveform. When a take starts or a marker drops, the clapstick snaps shut and a chalk line falls through every lane. The window is something you read across a table, not a panel you study.

The world is built from three materials only: charcoal slate in four close values, chalk in three strengths (chalk, chalk-soft, dust), and colour bars that belong to channels. Structure comes from hairline rules, not boxes; lanes, devices and slate fields are separated by 1px lines on the same ground. Red is reserved for the act of recording and for loss (clip, struck channel, error); amber means "watch this" (hot level, low disk, Bluetooth degradation). The category default, a black DAW with green-yellow-red LED ladders, is explicitly refused: levels climb in chalk, turn amber when hot, and the top cell is hatched red.

**Key Characteristics:**
- Chalk on slate: charcoal grounds, warm off-white type, no pure black or white.
- One colour per channel, carried everywhere that channel appears.
- Condensed uppercase slate labels over large condensed numerals; tabular figures throughout.
- Hairline rules instead of cards; flat at rest.
- Diagonal hatching as the world's warning texture (clapstick, clip cell, silent lane).
- State is never colour-only: shape changes (circle to square, filled to hollow to struck, hatch) carry it too.

## Colors

A near-monochrome charcoal-and-chalk board where colour is owned by channels, plus two signal hues that mean something.

### Primary
- **Record Red** (#e0483c): the record button core, the live "Kayıtta" label and its blinking dot, the clip cell, the strike through a lost channel's arm mark, the error notice disc. Its deep companion **Clip Shadow** (#5a1f1a) only hatches against it and backs the clip-reset hover; **Error Line** (#6b2e28) and **Error Chalk** (#f3c2bc) are the error notice's border and text.

### Secondary
- **Signal Amber** (#f0a43a): hot meter cells and hot peak dots, low disk budget, the demo badge, the warning notice disc. **Amber Ground** (#2e2a22), **Amber Line** (#5a4a2c) and **Amber Chalk** (#f3d9a8) form the warning hint and notice surface.

### Tertiary: Channel Bars
SMPTE-derived identity colours assigned in order to channels: **Bar Yellow** (#e3cf4f), **Bar Cyan** (#3fb6c9), **Bar Green** (#5fb35a), **Bar Magenta** (#c4569f), **Bar Blue** (#5b7fe0), then Chalk (#ecebe6), **Bar Violet** (#9a7fe0), **Bar Mint** (#7fc9a8). They live in the code as the channel palette and reach CSS through the per-element `--k` property, never as named classes.

### Neutral
- **Slate** (#24272b): the main lane area and the sticky scale row.
- **Slate Deep** (#1c1e21): header, rail, footer, floating notice; the board's frame.
- **Slate Raise** (#2d3136): buttons, selects, unlit meter cells, the clapstick hinge, channel-row hover.
- **Slate Hover** (#33373d): hover fill for buttons, icon buttons, steppers, arm buttons.
- **Line** (#3a3e44): every hairline rule and resting border; the off-state switch track. **Line Strong** (#4a4f56) is the button hover border only.
- **Hatch** (#2a2d31): the second stripe of the silent-lane hatch.
- **Chalk** (#ecebe6): primary text, focus rings, the record ring, peak-hold cells, marker lines.
- **Chalk Soft** (#c9c8c2): lit meter cells, slider fill, on-switch track, secondary names.
- **Dust** (#9a9da3): labels, metadata, units, disabled-looking idle text.

### Named Rules
**The Owned Colour Rule.** A hue other than red or amber appears only because a channel owns it; a channel's colour appears in its rail bar, its lane chip, its waveform and its clapstick stripe, and nowhere else.

**The Two Signals Rule.** Red means recording or loss; amber means attention. Neither is used for decoration, branding or emphasis.

## Typography

**Slate Font:** Barlow Condensed (500, 600; self-hosted) with Barlow fallback. The slate's voice: field labels, numerals, readouts, key caps.
**UI Font:** Barlow (400, 500, 600; self-hosted) with system-ui fallback. Everything that is read as language: names, metadata, notices.

Tabular numerals are set on the body, so every time, dB and count lines up.

### Hierarchy
- **Display Time** (600, 48px, line-height 1, 0.01em): the duration/timecode field only.
- **Display** (600, 40px, line-height 1, 0.01em): slate field values (session, scene, take).
- **Headline** (600, 28px, 1.1, 0.04em, uppercase): empty-state headings.
- **Title Readout** (600, 22px, 1.1, 0.03em): the disk budget figure.
- **Title** (Barlow 600, 17px): lane channel names (editable in place).
- **Body** (Barlow 400, 14px, 1.4): default text, device names at 600.
- **Body Small** (13px): channel rows, notices, gain values, budget meta.
- **Caption** (12px): device meta, readouts, hints, footer.
- **Label** (Condensed 600, 12px, 0.12em, uppercase, Dust): slate field labels, column headers, rail head.
- **Key** (Condensed 600, 11px, 0.08em): keyboard caps.

At window widths under 1180px Display steps to 34px and Display Time to 40px.

**The Slate Label Rule.** Uppercase condensed tracked labels name a field or a column that sits directly with its value (Scene over 01, KANAL over the lane names). They are never used as an eyebrow above a heading or as a decorative section tag.

## Layout

A fixed app grid fills the window: full-width slate header (30px clapstick band plus a ~100px field row), a 288px rail on the left (248px under 1180px), the lane area, and a 40px footer. The lane area has a 28px gutter; the rail uses a 20px inset.

Lanes share one column template with the sticky scale row so the meters line up into one grid across channels: a 14px colour chip, then name (176 to 220px), gain (120 to 150px), waveform (fills), meter (200 to 280px), with a 16px column gap. The template narrows at 1180px and 1040px (where the gain value hides). Lanes are 76px tall; a lane whose channel has no signal while idle collapses to 44px, and during a take lanes never move.

Spacing rhythm is small and dense: 2px inside cell groups, 6 to 8px inside controls, 12 to 16px between control groups, 28px between slate fields (each closed by a hairline rule) and at the page gutter.

**The Fixed Lane Rule.** Nothing pushes lanes during a take: warnings float over the bottom of the lane area, and collapse happens only when idle.

## Elevation & Depth

Flat by default, with depth from tonal layering: the Slate Deep frame (header, rail, footer) sits darker than the Slate working area, and raised controls step lighter to Slate Raise. Hairline rules do the separating.

**Shadow Vocabulary**
- `0 8px 24px rgba(0, 0, 0, 0.35)`: the floating notice only, because it overlays live lanes.
- `0 1px 3px rgba(0, 0, 0, 0.4)`: the range slider thumb.

**The Resting Flat Rule.** Nothing that sits in the layout casts a shadow; only an element floating over the lanes may.

## Shapes

Small, tight radii that grow with the size of the control: 1px meter cells and channel swatches, 2px lane chips and focus rings, 3px arm marks, key caps and badges, 4px steppers, selects and ghost buttons, 5px channel rows and hints, 6px buttons, icon buttons and the notice. Only three things are round: the record button, the switch (10px pill) and status dots.

Diagonal hatching is the world's recurring texture: the clapstick band at -55deg in channel colours, the clip cell at 45deg in red over Clip Shadow, the silent waveform at -45deg in Slate and Hatch. Dashed outlines mean "absent": a dashed underline on editable text at hover, a dashed chip for a collapsed silent lane.

## Components

### Record Button (signature)
The one round, loud object. A 76px chalk ring (3px) holding a 52px red disc; when recording the disc morphs to a 28px red square with 4px corners (220ms), so state reads by shape as well as by colour. Hover scales to 1.04, press to 0.97, disabled at 35% opacity.

### Clapstick Band
A 30px strip across the header: an 84px Slate Raise hinge, then one striped cell per armed channel in its colour, at 28% opacity when idle and full when recording. On record start and on marker it snaps (rotate -5deg and back over 340ms around the hinge). With nothing armed it shows a single idle chalk stripe.

### Slate Fields
Label over value, separated by hairline rules. Values are Display numerals; session name is an inline input with a dashed underline on hover and a chalk underline on focus. Scene and Take carry 22px dust steppers (hover Slate Hover fill, disabled 30%). While recording the duration label turns red with a blinking 8px dot.

### Buttons
Transport buttons: 36px tall, Slate Raise fill, 1px Line border, 6px radius, weight 500, 16px stroked icon, optional key cap. Hover goes to Slate Hover with Line Strong border; disabled 40%. Icon buttons are 28px, dust, filled Slate Hover on hover. The ghost "add" button is caption-sized with a Line border that lifts to Dust on hover.

### Key Cap
Condensed 11px in a 1px Line border, 3px radius, dust text; used inline in buttons and in the footer shortcut legend.

### Device Switch
34 by 20px pill; off is a Line track with a Dust knob, on is a Chalk Soft track with a Slate Deep knob slid 14px.

### Arm Mark
A 16px square, 2px chalk border, in a fixed 22px hit cell: filled chalk when armed, hollow when off, struck through with a red diagonal when the channel has lost signal. This is the arm state everywhere; colour is never the only cue.

### Channel Row (rail)
Grid of arm mark, 4px channel swatch, name, activity dot; 13px text, 5px radius, Slate Raise on hover. Dots go Line (idle), Chalk Soft (signal), Amber (hot), Red (clip).

### Lane
Chip, editable name with source line, gain slider (4px track filled Chalk Soft to the value, 14px chalk thumb), 30-second bar waveform in the channel colour (50% opacity idle, 90% recording), segmented meter with rms and peak readout. A silent lane shows a hatched "Sinyal yok" state; idle silent lanes collapse to one line.

### Segmented Meter
24 cells on a shared dB grid (-48 to 0 dB, 2 dB per cell), 2px gaps, 1px radius. Unlit Slate Raise, lit Chalk Soft, hot (above -9 dB) Amber, the top cell hatched red, peak hold Chalk. The clip count is a red text button that resets on click.

### Hint and Notice
The hint is an inline amber-grounded note under a device (8px 10px, 5px radius); its quiet variant drops to a Line border and Dust text. The notice floats bottom-centre over the lanes (max 760px, Slate Deep, 6px radius, rises in over 220ms) with an Amber Line border for warnings and an Error Line border for errors, plus an underlined text action and a dismiss button.

### Footer
Slate Deep status bar: output path (truncates, underlines on hover), output-format checkboxes with Chalk Soft accent, sample-rate select (Slate Raise, 4px radius), shortcut legend (hidden under 1180px), amber outlined demo badge.

### Focus
Every focusable element gets a 2px chalk outline at 2px offset; editable text instead shows a chalk underline.

## Do's and Don'ts

### Do:
- **Do** give every new channel-scoped element the channel's own colour through `--k`, and nothing else a hue.
- **Do** keep red (#e0483c) for recording, clip, lost signal and errors, and amber (#f0a43a) for hot, low and degraded states.
- **Do** pair every state colour with a shape or texture change: square record core, filled/hollow/struck mark, hatched clip cell.
- **Do** separate regions with 1px Line (#3a3e44) rules on the shared ground rather than boxed panels.
- **Do** set numerals in Barlow Condensed with tabular figures and keep them on the shared dB and column grid.
- **Do** float transient warnings over the lanes so lane positions never change during a take.
- **Do** honour reduced motion: no clap, no blink, zero transitions.

### Don't:
- **Don't** build green-yellow-red LED meters or a black DAW panel; levels are chalk, amber, hatched red.
- **Don't** wrap lanes, devices or slate fields in cards or give resting elements a shadow.
- **Don't** use uppercase tracked condensed labels as eyebrows above headings; they label a field or column.
- **Don't** introduce pure black or pure white; the ground is Slate (#24272b) and type is Chalk (#ecebe6).
- **Don't** use a channel colour for UI chrome, emphasis or status.

## Daylight theme

`:root[data-theme="light"]` re-maps the same token names (slate, slate-deep, slate-raise, line, chalk, dust, rec, amber and the derived warn/err/hatch/wash/shadow tokens) to a paper palette: ground #f3f2ee, header #e6e5df, ink #1d2024, rule #cfcec6. Layout, type and components do not change. Channel colours stay the stored slate palette and are deepened at render time (`ink()` in main.ts, ×0.72 per channel) so thin waveform bars keep contrast on paper. Canvas drawing reads `--chalk` and `--dust` from CSS, never literals. Settings › Appearance offers Slate, Daylight and Match macOS (follows `prefers-color-scheme`).
