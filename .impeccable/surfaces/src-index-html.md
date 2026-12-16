---
version: 1
slug: "src-index-html"
primary_target: "src/index.html"
related_targets: []
---

# Surface: Recording session (main window)

- Scope: the single main window of the macOS app: device/channel rail, channel lanes, slate header with transport, status footer. Settings (output formats, folder) open inline in a drawer.
- Mode: Operate.
- Audience/job: solo creator recording 2–6 speakers across DJI Mic Mini receivers, MacBook mic, AirPods; arm, name, check levels, record, mark.
- Constraints: Tauri webview, Rust audio engine; real device enumeration; record state and clip never color-only; keyboard: Space record, M marker, 1–9 arm.
- Open decisions: timecode, auto-split, file naming scheme beyond Scene/Take.

## Direction contract

THESIS: The session is a film slate: every take is announced (Scene, Take, duration) on a chalk-on-slate header and every microphone owns one colour bar of the clapstick. Refuses the category default of black DAW panels with green-yellow-red LED meters.

OWN-WORLD: Slate charcoal ground (#24272b, deeper #1c1e21 rail/header), chalk white type, dusty grey secondary; channel identities from SMPTE colour bars (yellow, cyan, green, magenta, blue); red only for record and clip. Barlow Condensed uppercase for slate fields and labels, Barlow for UI text, tabular numerals. Hairline rules, no cards, no shadows.

STORY: The user sees every device split into its channels, arms the ones they want with a filled mark, renames them to speakers, watches the segmented meters, presses record; the clapstick snaps and the take counter advances; on stop the files land as per-channel WAV + multichannel + mix.

FIRST VIEWPORT: 132px slate header across the full width: a 28px clapstick band of diagonal stripes in each armed channel's colour, then Session / Scene / Take / Duration fields in 40–48px condensed numerals, disk budget right-aligned, 76px record button far right. 272px left rail lists devices and their channels. Main area: one lane per armed channel (name, gain slider, scrolling waveform, 24-cell segmented meter on a shared dB grid); disconnected channels collapse to one line.

FORM: Klaket (film slate), grounded candidate 4 of 7; seed:7d068ee079f9cf08. Raises: disk budget as remaining time (J-card); arm as filled/hollow/struck mark in a fixed cell (timetable); meters on visible grid cells aligned across lanes (Crouwel); clip/drift also hatched (exposure record); rank by apparatus, disarmed collapse (lexicon); density 8+ channels without scroll (Japanese web). Signature move: on record start and on marker the clapstick band snaps shut (rotate down and back) and a marker line drops through all lanes.

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
