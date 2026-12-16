---
version: 1
slug: "site-index-html"
primary_target: "site/index.html"
related_targets: []
---

# Surface: Chips Sound landing page (chips.papership.digital)

- Scope: one static page in `site/` (index.html, own CSS/JS, fonts, icon, screenshots), served by GitHub Pages at chips.papership.digital. English and Turkish, switchable, default from navigator.language.
- Mode: Persuade.
- Audience/job: podcasters, video shooters, field recordists and lecture/meeting recorders on a Mac who own several mics (DJI Mic Mini receivers with two transmitters, MacBook mic, AirPods). They must understand in seconds that every channel of every mic becomes its own track, then download the app (GitHub Releases) or open the source.
- Proof: real app screenshots (demo engine, labelled), the actual output folder layout, actual feature set (drift-corrected alignment, per-channel / multichannel / mix WAV, cleanup: noise / clarity / -16 LUFS / gate, raw vs clean monitoring, multitrack playback, markers), open source Apache-2.0, translatable JSON locales.
- Constraints: no email anywhere; ad-hoc signed build → first launch right-click › Open; macOS 12+, universal (Apple Silicon + Intel); credits Osman Demirci (osmandemirci.com.tr) and PaperShip Digital (logo, papership.digital).
- Open decisions: none blocking; download size/version are not hard-coded.

## Direction contract

THESIS: The page is the signal path the app owns: microphones on the left split into one coloured lane per channel and land as separate named WAV files on the right. Refuses the category default of a centred headline over a product shot and a row of icon cards.

OWN-WORLD: The app's Klaket world at page scale: slate charcoal ground, chalk type, dust secondary, hairline rules instead of boxes, a clapstick band of diagonal SMPTE stripes across the top; channel hues appear only on channel-owned elements (lane chips, waveforms, file tags); record red only on the download action, shaped like the app's record button. Barlow Condensed uppercase for slate labels and big numerals, Barlow for prose.

STORY: The visitor sees one DJI receiver become two speakers, a laptop mic become a room track, AirPods become a backup, all landing as files; believes it because the real app screen and real file tree follow; downloads the universal macOS build or stars the repo.

FIRST VIEWPORT: Clapstick band (12px) then a thin nav (wordmark with icon, EN/TR, GitHub, Download). Left 5/12: headline "Every mic. Every channel. Its own track." in condensed 88px, two-line subcopy, red record-style Download for macOS plus requirement line. Right 7/12: the signal path at full height: three device rows branching into four animated waveform lanes ending in WAV filename tags.

FORM: Signal path (devices → channels → files), grounded candidate 4 of 7; seed:1c9fb047cb91b382. Degraded roll, unattended fork run: dealt lead taken without a decision page. Signature interaction: lanes draw live synthetic waveforms; hovering or focusing a device lights its channels and their files while others dim.

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
