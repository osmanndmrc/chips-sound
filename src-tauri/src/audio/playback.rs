//! Take browser and multitrack player.
//!
//! Takes are found by their `take.json`. Playback streams every track from disk
//! (so hour-long takes cost no RAM), mixes them with per-track mute/solo/gain
//! and the same centred mix as the mixdown, and plays on the default output.
//! A dedicated thread owns the cpal output stream (not `Send` on macOS).

use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{anyhow, Context, Result};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use hound::{SampleFormat, WavReader};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

const PEAK_BUCKETS: usize = 1600;
const CHUNK: usize = 2048;

/* ───────── take discovery ───────── */

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Src {
    pub path: String,
    /// Channel inside the file (multitrack fallback); 0 for mono tracks.
    pub channel: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackInfo {
    pub name: String,
    pub device: String,
    pub raw: Option<Src>,
    pub clean: Option<Src>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkerInfo {
    pub secs: f64,
    pub label: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TakeInfo {
    pub dir: String,
    pub session: String,
    pub scene: u32,
    pub take: u32,
    pub recorded_at: String,
    pub duration_secs: f64,
    pub sample_rate: u32,
    pub tracks: Vec<TrackInfo>,
    pub markers: Vec<MarkerInfo>,
}

fn exists(p: &Path) -> Option<String> {
    p.is_file().then(|| p.display().to_string())
}

fn read_take(dir: &Path) -> Option<TakeInfo> {
    let meta: serde_json::Value = serde_json::from_slice(&std::fs::read(dir.join("take.json")).ok()?).ok()?;
    let scene = meta["scene"].as_u64()? as u32;
    let take = meta["take"].as_u64()? as u32;
    let prefix = format!("S{scene:02}-T{take:02}");
    let multi = dir.join(format!("{prefix}_multitrack.wav"));
    let tracks = meta["tracks"]
        .as_array()?
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let file = t["file"].as_str().unwrap_or_default();
            let raw_path = dir.join(file);
            let clean_path = super::clean::clean_path(&raw_path);
            let mut raw = exists(&raw_path).map(|path| Src { path, channel: 0 });
            // Takes from before 0.1 used the Turkish `_temiz` suffix.
            let legacy = clean_path.with_file_name(
                clean_path.file_name().unwrap_or_default().to_string_lossy().replace("_clean.wav", "_temiz.wav"),
            );
            let clean = exists(&clean_path).or_else(|| exists(&legacy)).map(|path| Src { path, channel: 0 });
            if raw.is_none() && clean.is_none() {
                raw = exists(&multi).map(|path| Src { path, channel: i });
            }
            TrackInfo {
                name: t["name"].as_str().unwrap_or("Kanal").to_string(),
                device: t["device"].as_str().unwrap_or_default().to_string(),
                raw,
                clean,
            }
        })
        .collect();
    let markers = meta["markers"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|m| MarkerInfo { secs: m["secs"].as_f64().unwrap_or(0.0), label: m["label"].as_str().unwrap_or_default().into() })
                .collect()
        })
        .unwrap_or_default();
    Some(TakeInfo {
        dir: dir.display().to_string(),
        session: meta["session"].as_str().unwrap_or_default().to_string(),
        scene,
        take,
        recorded_at: meta["recordedAt"].as_str().unwrap_or_default().to_string(),
        duration_secs: meta["durationSecs"].as_f64().unwrap_or(0.0),
        sample_rate: meta["sampleRate"].as_u64().unwrap_or(48000) as u32,
        tracks,
        markers,
    })
}

/// Every take under `<output>/<session>/<take>/take.json`, newest first.
pub fn list_takes(output_dir: &str) -> Vec<TakeInfo> {
    let mut out = Vec::new();
    let Ok(sessions) = std::fs::read_dir(output_dir) else { return out };
    for s in sessions.flatten() {
        let Ok(takes) = std::fs::read_dir(s.path()) else { continue };
        for t in takes.flatten() {
            if let Some(info) = read_take(&t.path()) {
                out.push(info);
            }
        }
    }
    out.sort_by(|a, b| b.recorded_at.cmp(&a.recorded_at));
    out
}

/* ───────── streaming track reader ───────── */

struct Reader {
    r: WavReader<BufReader<File>>,
    channels: usize,
    channel: usize,
    float: bool,
    scale: f32,
    frames: u64,
}

impl Reader {
    fn open(src: &Src) -> Result<Self> {
        let r = WavReader::open(&src.path).with_context(|| format!("Cannot open: {}", src.path))?;
        let spec = r.spec();
        Ok(Self {
            channels: spec.channels as usize,
            channel: src.channel.min(spec.channels as usize - 1),
            float: spec.sample_format == SampleFormat::Float,
            scale: 1.0 / (1u64 << (spec.bits_per_sample - 1)) as f32,
            frames: r.duration() as u64,
            r,
        })
    }

    fn rate(&self) -> u32 {
        self.r.spec().sample_rate
    }

    /// Appends up to `n` frames of the selected channel to `out` (zeros past the end).
    fn read(&mut self, n: usize, out: &mut Vec<f32>) {
        out.clear();
        let want = n * self.channels;
        let mut i = 0usize;
        if self.float {
            for s in self.r.samples::<f32>().take(want) {
                if i % self.channels == self.channel {
                    out.push(s.unwrap_or(0.0));
                }
                i += 1;
            }
        } else {
            let scale = self.scale;
            for s in self.r.samples::<i32>().take(want) {
                if i % self.channels == self.channel {
                    out.push(s.map(|v| v as f32 * scale).unwrap_or(0.0));
                }
                i += 1;
            }
        }
        out.resize(n, 0.0);
    }

    fn seek(&mut self, frame: u64) {
        let _ = self.r.seek(frame.min(self.frames) as u32);
    }
}

/// Max |sample| per bucket, 0..1, cached next to the file.
pub fn peaks(src: &Src) -> Result<Vec<f32>> {
    let cache = PathBuf::from(format!("{}.c{}.peaks", src.path, src.channel));
    if let Ok(bytes) = std::fs::read(&cache) {
        if let Ok(v) = serde_json::from_slice::<Vec<f32>>(&bytes) {
            return Ok(v);
        }
    }
    let mut r = Reader::open(src)?;
    let per = (r.frames as usize).div_ceil(PEAK_BUCKETS).max(1);
    let mut out = Vec::with_capacity(PEAK_BUCKETS);
    let mut buf = Vec::with_capacity(per);
    let mut left = r.frames as usize;
    while left > 0 {
        let n = per.min(left);
        r.read(n, &mut buf);
        out.push(buf.iter().fold(0f32, |m, s| m.max(s.abs())).min(1.0));
        left -= n;
    }
    let _ = std::fs::write(&cache, serde_json::to_vec(&out)?);
    Ok(out)
}

/* ───────── player ───────── */

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackMix {
    pub mute: bool,
    pub solo: bool,
    pub gain_db: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackEvent {
    pub pos_secs: f64,
    pub playing: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Loaded {
    pub duration_secs: f64,
    pub output: String,
}

enum PCmd {
    Load(Vec<Src>, Sender<Result<Loaded>>),
    Play(bool),
    Seek(f64),
    Mix(Vec<TrackMix>),
    Unload,
}

struct PShared {
    playing: AtomicBool,
    flush: AtomicBool,
    /// Source frames handed to the output so far (the audible position).
    played: AtomicU64,
}

pub struct Player {
    tx: Mutex<Sender<PCmd>>,
}

impl Player {
    pub fn new(app: AppHandle) -> Self {
        let (tx, rx) = mpsc::channel();
        thread::Builder::new()
            .name("chips-player".into())
            .spawn(move || player_thread(rx, app))
            .expect("spawn player thread");
        Self { tx: Mutex::new(tx) }
    }

    fn send(&self, c: PCmd) -> Result<()> {
        self.tx.lock().send(c).map_err(|_| anyhow!("player is closed"))
    }

    pub fn load(&self, sources: Vec<Src>) -> Result<Loaded> {
        let (rtx, rrx) = mpsc::channel();
        self.send(PCmd::Load(sources, rtx))?;
        rrx.recv_timeout(Duration::from_secs(10)).map_err(|_| anyhow!("player did not respond"))?
    }
    pub fn play(&self, on: bool) -> Result<()> {
        self.send(PCmd::Play(on))
    }
    pub fn seek(&self, secs: f64) -> Result<()> {
        self.send(PCmd::Seek(secs))
    }
    pub fn mix(&self, m: Vec<TrackMix>) -> Result<()> {
        self.send(PCmd::Mix(m))
    }
    pub fn unload(&self) -> Result<()> {
        self.send(PCmd::Unload)
    }
}

struct Session {
    readers: Vec<Reader>,
    gains: Vec<(f32, f32)>, // per track (left, right) after mute/solo/pan
    pans: Vec<(f32, f32)>,
    rate: u32,
    len: u64,
    decoded: u64,
    producer: rtrb::Producer<f32>,
    shared: Arc<PShared>,
    _stream: cpal::Stream,
    bufs: Vec<Vec<f32>>,
}

/// Same as the mixdown: every track centred in both ears.
fn pans(n: usize) -> Vec<(f32, f32)> {
    let c = std::f32::consts::FRAC_1_SQRT_2;
    vec![(c, c); n]
}

fn effective(mix: &[TrackMix], pans: &[(f32, f32)]) -> Vec<(f32, f32)> {
    let any_solo = mix.iter().any(|m| m.solo);
    let base = 1.0 / (mix.len().max(1) as f32).sqrt() * std::f32::consts::SQRT_2;
    mix.iter()
        .zip(pans)
        .map(|(m, p)| {
            let on = if any_solo { m.solo } else { !m.mute };
            let g = if on { 10f32.powf(m.gain_db / 20.0) * base } else { 0.0 };
            (p.0 * g, p.1 * g)
        })
        .collect()
}

fn open_session(sources: &[Src]) -> Result<(Session, Loaded)> {
    let readers: Vec<Reader> = sources.iter().map(Reader::open).collect::<Result<_>>()?;
    let rate = readers.first().map(|r| r.rate()).ok_or_else(|| anyhow!("Kanal yok"))?;
    let len = readers.iter().map(|r| r.frames).max().unwrap_or(0);

    let host = cpal::default_host();
    let device = host.default_output_device().ok_or_else(|| anyhow!("No output device"))?;
    let output = device.name().unwrap_or_default();
    let supported = device.default_output_config()?;
    if supported.sample_format() != cpal::SampleFormat::F32 {
        return Err(anyhow!("Unsupported output format"));
    }
    let config: cpal::StreamConfig = supported.config();
    let out_ch = config.channels as usize;
    let step = rate as f64 / config.sample_rate.0 as f64;

    let shared = Arc::new(PShared { playing: AtomicBool::new(false), flush: AtomicBool::new(false), played: AtomicU64::new(0) });
    let (producer, mut consumer) = rtrb::RingBuffer::<f32>::new(rate as usize / 2 * 2); // 0.5 s stereo
    let sh = shared.clone();
    let (mut prev, mut cur, mut pos) = ((0f32, 0f32), (0f32, 0f32), 1f64);
    let stream = device.build_output_stream(
        &config,
        move |data: &mut [f32], _| {
            if sh.flush.load(Ordering::Acquire) {
                while consumer.pop().is_ok() {}
                prev = (0.0, 0.0);
                cur = (0.0, 0.0);
                pos = 1.0;
                sh.flush.store(false, Ordering::Release);
            }
            let playing = sh.playing.load(Ordering::Relaxed);
            for frame in data.chunks_exact_mut(out_ch) {
                if !playing {
                    frame.fill(0.0);
                    continue;
                }
                while pos >= 1.0 {
                    prev = cur;
                    if consumer.slots() >= 2 {
                        let l = consumer.pop().unwrap_or(0.0);
                        let r = consumer.pop().unwrap_or(0.0);
                        cur = (l, r);
                        sh.played.fetch_add(1, Ordering::Relaxed);
                    } else {
                        cur = (0.0, 0.0);
                    }
                    pos -= 1.0;
                }
                let t = pos as f32;
                let l = prev.0 + (cur.0 - prev.0) * t;
                let r = prev.1 + (cur.1 - prev.1) * t;
                pos += step;
                if out_ch == 1 {
                    frame[0] = 0.5 * (l + r);
                } else {
                    frame[0] = l;
                    frame[1] = r;
                    for s in frame.iter_mut().skip(2) {
                        *s = 0.0;
                    }
                }
            }
        },
        |e| eprintln!("playback output: {e}"),
        None,
    )?;
    stream.play()?;

    let n = readers.len();
    let p = pans(n);
    let mix: Vec<TrackMix> = (0..n).map(|_| TrackMix { mute: false, solo: false, gain_db: 0.0 }).collect();
    let session = Session {
        gains: effective(&mix, &p),
        pans: p,
        readers,
        rate,
        len,
        decoded: 0,
        producer,
        shared,
        _stream: stream,
        bufs: vec![Vec::with_capacity(CHUNK); n],
    };
    Ok((session, Loaded { duration_secs: len as f64 / rate as f64, output }))
}

impl Session {
    /// Decode one chunk into the ring if there is room.
    fn pump(&mut self) {
        if self.decoded >= self.len || self.producer.slots() < CHUNK * 2 {
            return;
        }
        let n = CHUNK.min((self.len - self.decoded) as usize);
        for (r, b) in self.readers.iter_mut().zip(self.bufs.iter_mut()) {
            r.read(n, b);
        }
        let mut out = Vec::with_capacity(n * 2);
        for i in 0..n {
            let (mut l, mut rr) = (0f32, 0f32);
            for (b, g) in self.bufs.iter().zip(&self.gains) {
                l += b[i] * g.0;
                rr += b[i] * g.1;
            }
            out.push(l.clamp(-1.0, 1.0));
            out.push(rr.clamp(-1.0, 1.0));
        }
        if let Ok(chunk) = self.producer.write_chunk_uninit(out.len()) {
            chunk.fill_from_iter(out.into_iter());
        }
        self.decoded += n as u64;
    }

    fn seek(&mut self, secs: f64) {
        let frame = ((secs.max(0.0) * self.rate as f64) as u64).min(self.len);
        self.shared.flush.store(true, Ordering::Release);
        // Wait (briefly) for the output callback to drop what it had buffered.
        let t = Instant::now();
        while self.shared.flush.load(Ordering::Acquire) && t.elapsed() < Duration::from_millis(200) {
            thread::sleep(Duration::from_millis(2));
        }
        self.shared.flush.store(false, Ordering::Release);
        for r in self.readers.iter_mut() {
            r.seek(frame);
        }
        self.decoded = frame;
        self.shared.played.store(frame, Ordering::Relaxed);
    }

    fn pos_secs(&self) -> f64 {
        self.shared.played.load(Ordering::Relaxed) as f64 / self.rate as f64
    }
}

fn player_thread(rx: Receiver<PCmd>, app: AppHandle) {
    let mut session: Option<Session> = None;
    let mut last_emit = Instant::now();
    loop {
        match rx.recv_timeout(Duration::from_millis(4)) {
            Ok(PCmd::Load(sources, reply)) => {
                session = None;
                match open_session(&sources) {
                    Ok((s, loaded)) => {
                        session = Some(s);
                        let _ = reply.send(Ok(loaded));
                    }
                    Err(e) => {
                        let _ = reply.send(Err(e));
                    }
                }
            }
            Ok(PCmd::Unload) => session = None,
            Ok(PCmd::Play(on)) => {
                if let Some(s) = session.as_mut() {
                    if on && s.shared.played.load(Ordering::Relaxed) >= s.len {
                        s.seek(0.0);
                    }
                    s.shared.playing.store(on, Ordering::Relaxed);
                }
            }
            Ok(PCmd::Seek(secs)) => {
                if let Some(s) = session.as_mut() {
                    s.seek(secs);
                }
            }
            Ok(PCmd::Mix(mix)) => {
                if let Some(s) = session.as_mut() {
                    if mix.len() == s.pans.len() {
                        s.gains = effective(&mix, &s.pans);
                    }
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
        if let Some(s) = session.as_mut() {
            // Keep the ring full even while paused so play starts instantly.
            s.pump();
            s.pump();
            if s.shared.playing.load(Ordering::Relaxed) && s.shared.played.load(Ordering::Relaxed) >= s.len {
                s.shared.playing.store(false, Ordering::Relaxed);
            }
            if last_emit.elapsed() >= Duration::from_millis(40) {
                last_emit = Instant::now();
                let _ = app.emit("playback", PlaybackEvent { pos_secs: s.pos_secs(), playing: s.shared.playing.load(Ordering::Relaxed) });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_takes_and_peaks() {
        let root = std::env::temp_dir().join("chips-play-test");
        let _ = std::fs::remove_dir_all(&root);
        let dir = root.join("Bölüm 1").join("S01-T02");
        std::fs::create_dir_all(&dir).unwrap();
        let spec = hound::WavSpec { channels: 1, sample_rate: 48000, bits_per_sample: 24, sample_format: SampleFormat::Int };
        for name in ["S01-T02_01_Osman.wav", "S01-T02_01_Osman_clean.wav", "S01-T02_02_Elif.wav"] {
            let mut w = hound::WavWriter::create(dir.join(name), spec).unwrap();
            for i in 0..96000 {
                let v = if i < 48000 { 0.5 } else { 0.05 };
                w.write_sample((v * 8_388_607.0 * (i as f32 * 0.05).sin()) as i32).unwrap();
            }
            w.finalize().unwrap();
        }
        std::fs::write(dir.join("take.json"), r#"{"session":"Bölüm 1","scene":1,"take":2,"sampleRate":48000,"durationSecs":2.0,
          "recordedAt":"2026-12-17T01:00:00+03:00","tracks":[{"name":"Osman","device":"DJI","file":"S01-T02_01_Osman.wav"},
          {"name":"Elif","device":"DJI","file":"S01-T02_02_Elif.wav"}],"markers":[{"secs":1.0,"label":"İşaret 1"}]}"#).unwrap();

        let takes = list_takes(root.to_str().unwrap());
        assert_eq!(takes.len(), 1);
        let t = &takes[0];
        println!("{} S{:02}-T{:02} tracks={} markers={}", t.session, t.scene, t.take, t.tracks.len(), t.markers.len());
        assert!(t.tracks[0].clean.is_some() && t.tracks[0].raw.is_some());
        assert!(t.tracks[1].clean.is_none());
        let p = peaks(t.tracks[0].raw.as_ref().unwrap()).unwrap();
        println!("peaks {} first {:.2} last {:.2}", p.len(), p[0], p[p.len() - 1]);
        assert!(p[0] > 0.4 && p[p.len() - 1] < 0.1);
        // second call reads the cache
        assert_eq!(peaks(t.tracks[0].raw.as_ref().unwrap()).unwrap(), p);
    }
}

#[cfg(test)]
mod real {
    /// `CHIPS_DIR=~/Music/Chips\ Sound cargo test --lib real_takes -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_takes() {
        let dir = std::env::var("CHIPS_DIR").expect("CHIPS_DIR");
        for t in super::list_takes(&dir) {
            println!("{} S{:02}-T{:02} {:.1}s tracks={} markers={}", t.session, t.scene, t.take, t.duration_secs, t.tracks.len(), t.markers.len());
            for tr in &t.tracks {
                println!("  {} raw={} clean={}", tr.name, tr.raw.is_some(), tr.clean.is_some());
            }
        }
    }
}
