# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(Tauri webview inside a native macOS app; the UI is HTML/CSS/TS, the audio engine is Rust.)

## Stack

Tauri 2 + web UI (HTML/CSS/TypeScript). Audio engine in Rust on CoreAudio (via cpal or coreaudio-rs). macOS only.

## Users

A solo creator who records people talking: podcasts and interviews, location/field audio for video shoots, and long meetings or lectures. They own several capture devices at once (for example two DJI Mic Mini receivers, each carrying two transmitters, plus the MacBook's built-in mic and AirPods) and need every microphone on its own track.

## Product Purpose

Record any number of input devices and every channel inside them simultaneously, each channel visible, armable, nameable and written as its own track. Success: nothing is missed, each speaker lands on a separate clean file, and setup takes seconds.

## Positioning

A device-agnostic multitrack recorder that treats the *channel*, not the device, as the unit: a stereo DJI receiver splits into two independent speakers, and devices with different clocks (USB, built-in, Bluetooth) are recorded together in one session without building an Aggregate Device in Audio MIDI Setup.

## Operating Context

- Podcast/interview: 2–4 speakers, seated, laptop on the table.
- Video: audio recorded alongside a camera, synced later in an NLE (needs slate/marker, timecode-friendly naming).
- Field: fast setup, glanceable levels, must not fail silently.
- Meetings/lectures: long, set-and-forget sessions (hours), disk space matters.

## Capabilities and Constraints

- Enumerate all CoreAudio input devices; show each device's channels separately (e.g. DJI Mic Mini receiver = 2 channels, TX1/TX2).
- Per channel: arm/disarm, rename (speaker name), gain trim, live level meter with peak/clip hold, mute monitoring.
- Simultaneous capture across devices with independent clocks → per-device drift compensation/resampling to a session rate.
- Outputs (all selectable): one mono WAV per channel; one multichannel file (WAV/CAF); optional stereo mixdown.
- Hot-plug: devices appearing/disappearing mid-session must be shown, never silently dropped.
- AirPods mic uses Bluetooth HFP (low sample rate, ~16–24 kHz) and degrades AirPods playback while active: the UI must say so.
- Microphone permission (TCC) is required on first run.
- Open decisions: markers/slate, timecode, file naming scheme, auto-split for long sessions.

## Brand Commitments

Name: Chips Sound (repo and package id: chips-sound). App icon: clapper band over a triangular chip with a sound-wave, red record dot. Maker: Osman Demirci · PaperShip Digital. Public, Apache-2.0, translatable via src/locales/*.json; Settings offers Slate (dark) and Daylight (light) themes.

## Evidence on Hand

None. Device names in UI demos are synthetic examples of the user's own setup.

## Product Principles

1. The channel is the unit: every mic is a first-class track.
2. Never lose a take: visible failures, clip and disconnect states are loud.
3. Glanceable at a distance: levels and record state readable from across the table.
4. Seconds to ready: arm, name, record.

## Accessibility & Inclusion

Record state and clipping must not rely on color alone. Full keyboard control (space = record, number keys = arm).
