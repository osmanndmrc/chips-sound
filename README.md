<p align="center">
  <img src="src-tauri/icons/source.png" width="128" height="128" alt="Chips Sound icon">
</p>

<h1 align="center">Chips Sound</h1>

<p align="center">
  <b>Every mic. Every channel. Its own track.</b><br>
  A free, open-source multitrack recorder for macOS.
</p>

<p align="center">
  <a href="https://github.com/osmanndmrc/chips-sound/releases/latest"><b>Download for macOS</b></a> ·
  <a href="https://chips.papership.digital">Website</a> ·
  <a href="README.tr.md">Türkçe</a>
</p>

<p align="center">
  <img src="docs/screenshots/record-en.png" alt="Chips Sound recording five channels from three devices" width="900">
</p>

Chips Sound records all your microphones at once and splits them by **channel**, not by device. One DJI Mic Mini receiver with two transmitters becomes two speakers, the MacBook's built-in mic becomes the room track, AirPods become a backup. Every channel is written as its own aligned WAV file, so the files drop straight into Premiere, Resolve, Final Cut, Logic or Audition.

Made for podcasts and interviews, audio for video shoots, field recording, and long meetings or lectures.

## Features

- **Every channel is a track.** Any number of input devices at once (USB, built-in and Bluetooth together) with no Aggregate Device to build in Audio MIDI Setup. Each channel can be armed, named, gain-trimmed and listened to on its own.
- **Drift-corrected alignment.** Each device runs on its own clock. After a take, Chips Sound measures every device's real sample rate, resamples to the session rate and lines all tracks up.
- **Three output formats.** One 24-bit WAV per channel, one multichannel WAV with every track, and a stereo mix with every voice centred, for listening. The multichannel file keeps each track on its own channel for editors (a player like QuickTime will put track 1 on the left and track 2 on the right; that is expected). Markers go to `markers.csv`, take details to `take.json`.
- **Cleanup, live and after the take.** Noise reduction, clarity EQ and compression, loudness levelling to -16 LUFS, and a gate for speakers who aren't talking. The raw recording is never touched.
- **Live monitoring.** Listen to any channel on headphones and flip between raw and clean with `T`.
- **Multitrack playback.** Every take opens with one lane per speaker: mute, solo, level, markers, scrubbing, raw/clean A/B from the same position.
- **Built for long sessions.** Recording and playback stream from disk; the slate shows how much recording time the disk has left.
- **Mono-receiver detection.** If a wireless receiver sends the same signal on both channels, the app tells you how to switch it to stereo.
- **Settings, themes and languages.** Dark and light themes, English and Turkish out of the box, and community translations as plain JSON files.
- **Automatic updates** from GitHub Releases.

<p align="center">
  <img src="docs/screenshots/play-en.png" alt="Multitrack playback in Chips Sound" width="900">
</p>

## Install

1. Download the latest `.dmg` from [Releases](https://github.com/osmanndmrc/chips-sound/releases/latest). It is a universal build for Apple Silicon and Intel Macs, macOS 12 or later.
2. Drag **Chips Sound** into Applications.
3. **First launch:** the app is not notarized by Apple yet, so macOS will say it can't verify the developer. Right-click Chips Sound in Applications, choose **Open**, then **Open** again. You only need to do this once.
4. Allow microphone access when macOS asks. If you denied it, go to System Settings › Privacy & Security › Microphone and turn Chips Sound on.

Chips Sound checks GitHub for new versions and offers to update itself (you can turn this off in Settings).

## Using it

| Key | Recording view | Listen view |
|---|---|---|
| `Space` | Start / stop recording | Play / pause |
| `M` | Drop a marker on every track | |
| `T` | Raw / clean while monitoring | Raw / clean version |
| `1`–`9` | Arm / disarm channel | Mute track |
| `←` `→` | | Back / forward 5 s |

- Turn a device on in the left rail, tick the channels you want to record, and click a channel name to rename it after the speaker. File names follow these names.
- Bluetooth mics (AirPods) are off by default: turning one on drops the headphones to call quality and records at 16–24 kHz. Use them as a backup track.
- Click the headphones on a lane to monitor it; use headphones, not speakers, or open mics will feed back.

### DJI Mic Mini: two transmitters, two tracks

A DJI Mic Mini receiver carries both transmitters over one USB connection. It must be in **stereo** mode; in mono (and "Ms") both voices are mixed onto both channels and can't be separated.

- **Double-press the pairing button** on the receiver. **Cyan** light = stereo, **green** = mono.
- Or in DJI Mimo set the recording mode to **S** (not "Ms").
- In stereo, TX1 arrives on the left channel and TX2 on the right. Chips Sound shows them as two separate speakers and warns you if a receiver is still in mono.

## Output

```
~/Music/Chips Sound/<Session>/S03-T07/
  S03-T07_01_Osman.wav         one file per channel, 24-bit, session rate, aligned
  S03-T07_02_Elif.wav
  S03-T07_01_Osman_clean.wav   cleaned copy (when "Clean copies" is on)
  S03-T07_multitrack.wav       every channel in one file (optional)
  S03-T07_mix.wav              stereo mix (optional)
  markers.csv                  markers
  take.json                    devices, rates, duration, cleanup settings
```

## Cleanup

Each lane has four switches, set per channel:

| Switch | What it does |
|---|---|
| Noise | RNNoise removes steady background sound: fans, air conditioning, traffic (48 kHz devices) |
| Clarity | Cuts rumble below 80 Hz, reduces mud around 280 Hz, lifts presence at 3.5 kHz, gentle compression |
| Level | After the take, brings the track to -16 LUFS (podcast standard), peaks limited to -1 dBFS |
| Gate | Lowers a speaker's track by 15 dB while they aren't talking, removing other voices bleeding into their mic |

With **Clean copies** on, each channel gets a cleaned file next to the raw one, and the multichannel file and mix are built from the cleaned versions. While monitoring, the same chain runs live (without levelling, which needs the whole take).

## Build from source

You need [Rust](https://rustup.rs) and Node.js 20+.

```sh
npm install
npm run tauri dev     # run the app in development
npm run tauri build   # build Chips Sound.app and a .dmg
```

`npm run dev` runs only the interface in a browser with a **demo engine** that plays synthetic audio, handy for UI work.

The audio engine lives in `src-tauri/src/audio/`: CoreAudio capture through `cpal` with lock-free ring buffers, per-device writer threads, drift correction with `rubato`, cleanup with `nnnoiseless` and `ebur128`, and streaming playback.

## Translate Chips Sound

Every language is one JSON file in [`src/locales/`](src/locales). Copy `en.json` to `<language-code>.json` (for example `de.json`), translate the values, keep the keys and `{placeholders}` as they are, and open a pull request. The app picks the new file up automatically and lists it in Settings › Language. See [CONTRIBUTING.md](CONTRIBUTING.md) for details.

## Known limits

- Two receivers with the same name are told apart by their order (Receiver A / B); if you swap USB ports the letters may swap.
- Gain is digital, not a preamp: it can't undo clipping. Set levels on the receiver.
- Bluetooth mics have more latency than USB; clap or press `M` at the start for exact sync in the edit.
- A device turned on during a take joins from the next take.

## License

[Apache-2.0](LICENSE)

## Credits

Made by [Osman Demirci](https://osmandemirci.com.tr) with [PaperShip Digital](https://www.papership.digital).
