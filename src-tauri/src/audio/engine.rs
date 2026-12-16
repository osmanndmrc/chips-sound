//! Capture engine.
//!
//! cpal streams are not `Send` on macOS, so one dedicated audio thread owns
//! every open stream and receives commands over a channel. The realtime
//! callbacks only touch atomics and a lock-free SPSC ring per device; disk IO
//! happens on per-device writer threads (see `writer.rs`).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{anyhow, Context, Result};
use cpal::traits::{DeviceTrait, StreamTrait};
use cpal::{SampleFormat, StreamConfig};
use parking_lot::Mutex;
use tauri::{AppHandle, Emitter};

use super::devices::{list_devices, open_device};
use super::dsp::LiveChain;
use super::post::{self, PostJob, TrackSource};
use super::types::*;
use super::writer::{self, WriterHandle};

/// Seconds of audio each device ring can hold before the writer must drain it.
const RING_SECONDS: usize = 4;
const METER_HZ: u64 = 30;

/// Per-channel meter accumulators. For non-negative f32 values the IEEE bit
/// pattern is monotonic, so `fetch_max` on the raw bits is a lock-free float max.
#[derive(Default)]
struct ChanMeter {
    peak: AtomicU32,
    ms: AtomicU32,
}

/// What the realtime callback writes into while a take is running.
pub struct RecTap {
    pub producer: rtrb::Producer<f32>,
    pub first_frame: Option<Instant>,
    pub last_frame: Instant,
    pub frames: u64,
}

/// Live headphone feed for one channel of a device.
pub struct MonitorTap {
    channel: usize,
    processed: bool,
    chain: LiveChain,
    producer: rtrb::Producer<f32>,
    scratch: Vec<f32>,
}

/// Shared, `Send + Sync` view of one open device.
pub struct DeviceRuntime {
    pub id: String,
    pub name: String,
    pub channels: usize,
    pub sample_rate: u32,
    meters: Vec<ChanMeter>,
    gains: Vec<AtomicU32>,
    pub tap: Mutex<Option<RecTap>>,
    overruns: AtomicU64,
    /// Consecutive non-silent blocks in which every channel equalled channel 0.
    mirrored_blocks: AtomicU32,
    monitor: Mutex<Option<MonitorTap>>,
}

impl DeviceRuntime {
    fn new(id: &str, name: &str, channels: usize, sample_rate: u32) -> Self {
        Self {
            id: id.to_string(),
            name: name.to_string(),
            channels,
            sample_rate,
            meters: (0..channels).map(|_| ChanMeter::default()).collect(),
            gains: (0..channels).map(|_| AtomicU32::new(1.0f32.to_bits())).collect(),
            tap: Mutex::new(None),
            overruns: AtomicU64::new(0),
            mirrored_blocks: AtomicU32::new(0),
            monitor: Mutex::new(None),
        }
    }

    fn set_gain(&self, ch: usize, db: f32) {
        if let Some(g) = self.gains.get(ch) {
            g.store(db_to_gain(db.clamp(-24.0, 24.0)).to_bits(), Ordering::Relaxed);
        }
    }

    /// Realtime path: apply gain, meter, and push into the ring when recording.
    fn process(&self, data: &mut [f32]) {
        let ch = self.channels;
        let frames = data.len() / ch;
        if frames == 0 {
            return;
        }
        let mut peaks = [0f32; 64];
        let mut sums = [0f32; 64];
        let n = ch.min(64);
        for frame in data.chunks_exact_mut(ch) {
            for (c, s) in frame.iter_mut().enumerate().take(n) {
                let g = f32::from_bits(self.gains[c].load(Ordering::Relaxed));
                *s *= g;
                let a = s.abs();
                if a > peaks[c] {
                    peaks[c] = a;
                }
                sums[c] += *s * *s;
            }
        }
        // A receiver in mono/merged mode sends the same mix on every channel.
        if ch > 1 && peaks[0] > 1e-4 {
            let same = data.chunks_exact(ch).all(|f| f[1..].iter().all(|s| *s == f[0]));
            if same {
                self.mirrored_blocks.fetch_add(1, Ordering::Relaxed);
            } else {
                self.mirrored_blocks.store(0, Ordering::Relaxed);
            }
        }
        for c in 0..n {
            self.meters[c].peak.fetch_max(peaks[c].to_bits(), Ordering::Relaxed);
            let ms = sums[c] / frames as f32;
            self.meters[c].ms.fetch_max(ms.to_bits(), Ordering::Relaxed);
        }

        // Headphone feed: one channel, optionally through the live cleanup chain.
        if let Some(mut guard) = self.monitor.try_lock() {
            if let Some(m) = guard.as_mut() {
                m.scratch.clear();
                m.scratch.extend(data.chunks_exact(ch).map(|f| f[m.channel.min(ch - 1)]));
                if m.processed {
                    m.chain.process(&mut m.scratch);
                }
                let len = m.scratch.len().min(m.producer.slots());
                if let Ok(chunk) = m.producer.write_chunk_uninit(len) {
                    chunk.fill_from_iter(m.scratch[..len].iter().copied());
                }
            }
        }

        // Contended only for an instant at take start/stop; dropping one block
        // there is better than blocking the audio thread.
        if let Some(mut guard) = self.tap.try_lock() {
            if let Some(tap) = guard.as_mut() {
                let now = Instant::now();
                if tap.first_frame.is_none() {
                    tap.first_frame = Some(now);
                }
                tap.last_frame = now;
                let room = tap.producer.slots() / ch * ch;
                let len = data.len().min(room);
                if len < data.len() {
                    self.overruns.fetch_add(1, Ordering::Relaxed);
                }
                if let Ok(chunk) = tap.producer.write_chunk_uninit(len) {
                    chunk.fill_from_iter(data[..len].iter().copied());
                }
                tap.frames += (len / ch) as u64;
            }
        }
    }

    fn drain_levels(&self, out: &mut Vec<LevelSample>) {
        for (c, m) in self.meters.iter().enumerate() {
            let peak = f32::from_bits(m.peak.swap(0, Ordering::Relaxed));
            let ms = f32::from_bits(m.ms.swap(0, Ordering::Relaxed));
            out.push(LevelSample {
                key: channel_key(&self.id, c),
                peak_db: amp_to_db(peak),
                rms_db: amp_to_db(ms.sqrt()),
            });
        }
    }
}

struct ActiveTake {
    started: Instant,
    dir: PathBuf,
    args: StartArgs,
    writers: Vec<(Arc<DeviceRuntime>, WriterHandle)>,
    markers: Vec<(f64, String)>,
}

pub struct Shared {
    runtimes: Mutex<HashMap<String, Arc<DeviceRuntime>>>,
    /// Latest config from the UI, keyed by device id.
    config: Mutex<HashMap<String, DeviceConfig>>,
    take: Mutex<Option<ActiveTake>>,
    recording: AtomicBool,
}

enum Cmd {
    Configure(Vec<DeviceConfig>, Sender<Result<Vec<EngineError>>>),
    Monitor(Option<MonitorArgs>, Sender<Result<Option<MonitorStarted>>>),
    Shutdown,
}

pub struct Engine {
    tx: Mutex<Sender<Cmd>>,
    shared: Arc<Shared>,
    app: AppHandle,
}

impl Engine {
    pub fn new(app: AppHandle) -> Self {
        let shared = Arc::new(Shared {
            runtimes: Mutex::new(HashMap::new()),
            config: Mutex::new(HashMap::new()),
            take: Mutex::new(None),
            recording: AtomicBool::new(false),
        });
        let (tx, rx) = mpsc::channel();
        {
            let shared = shared.clone();
            let app = app.clone();
            thread::Builder::new()
                .name("chips-audio".into())
                .spawn(move || audio_thread(rx, shared, app))
                .expect("spawn audio thread");
        }
        spawn_meter_thread(shared.clone(), app.clone());
        spawn_hotplug_thread(app.clone());
        Self { tx: Mutex::new(tx), shared, app }
    }

    pub fn configure(&self, devices: Vec<DeviceConfig>) -> Result<Vec<EngineError>> {
        let (rtx, rrx) = mpsc::channel();
        self.tx.lock().send(Cmd::Configure(devices, rtx)).map_err(|_| anyhow!("audio thread gone"))?;
        rrx.recv_timeout(Duration::from_secs(10)).map_err(|_| anyhow!("audio thread did not answer"))?
    }

    pub fn set_monitor(&self, args: Option<MonitorArgs>) -> Result<Option<MonitorStarted>> {
        let (rtx, rrx) = mpsc::channel();
        self.tx.lock().send(Cmd::Monitor(args, rtx)).map_err(|_| anyhow!("audio thread gone"))?;
        rrx.recv_timeout(Duration::from_secs(10)).map_err(|_| anyhow!("audio thread did not answer"))?
    }

    pub fn start_take(&self, args: StartArgs) -> Result<TakeStarted> {
        let mut take_slot = self.shared.take.lock();
        if take_slot.is_some() {
            return Err(anyhow!("Already recording"));
        }
        let config = self.shared.config.lock().clone();
        let runtimes = self.shared.runtimes.lock().clone();

        let dir = take_dir(&args);
        std::fs::create_dir_all(dir.join("tracks")).with_context(|| format!("Cannot create folder: {}", dir.display()))?;

        let mut writers = Vec::new();
        let mut track_no = 0usize;
        // Stable order: device id, then channel index.
        let mut ids: Vec<_> = runtimes.keys().cloned().collect();
        ids.sort();
        for id in ids {
            let rt = runtimes[&id].clone();
            let Some(cfg) = config.get(&id) else { continue };
            let mut tracks = Vec::new();
            for ch in cfg.channels.iter().filter(|c| c.armed && c.index < rt.channels) {
                track_no += 1;
                let file = dir.join("tracks").join(format!(
                    "S{:02}-T{:02}_{:02}_{}.raw.wav",
                    args.scene,
                    args.take,
                    track_no,
                    sanitize(&ch.name)
                ));
                tracks.push(writer::TrackSpec { channel: ch.index, name: ch.name.clone(), clean: ch.clean, path: file, order: track_no });
            }
            if tracks.is_empty() {
                continue;
            }
            let (producer, consumer) = rtrb::RingBuffer::new(rt.sample_rate as usize * rt.channels * RING_SECONDS);
            let handle = writer::spawn(rt.clone(), consumer, tracks)?;
            writers.push((rt, handle, producer));
        }
        if writers.is_empty() {
            let _ = std::fs::remove_dir_all(&dir);
            return Err(anyhow!("No channel is armed"));
        }

        let started = Instant::now();
        let mut finished = Vec::new();
        for (rt, handle, producer) in writers {
            rt.overruns.store(0, Ordering::Relaxed);
            *rt.tap.lock() = Some(RecTap { producer, first_frame: None, last_frame: started, frames: 0 });
            finished.push((rt, handle));
        }
        self.shared.recording.store(true, Ordering::SeqCst);
        *take_slot = Some(ActiveTake { started, dir: dir.clone(), args, writers: finished, markers: Vec::new() });
        Ok(TakeStarted { dir: dir.display().to_string(), tracks: track_no })
    }

    pub fn add_marker(&self, label: Option<String>) -> Result<f64> {
        let mut slot = self.shared.take.lock();
        let take = slot.as_mut().ok_or_else(|| anyhow!("Kayıt yok"))?;
        let t = take.started.elapsed().as_secs_f64();
        let n = take.markers.len() + 1;
        take.markers.push((t, label.unwrap_or_else(|| format!("Marker {n}"))));
        Ok(t)
    }

    /// Stops capture immediately; alignment and mixdown run in the background
    /// and finish with a `take-saved` or `take-failed` event.
    pub fn stop_take(&self) -> Result<()> {
        let take = self.shared.take.lock().take().ok_or_else(|| anyhow!("Kayıt yok"))?;
        self.shared.recording.store(false, Ordering::SeqCst);
        let ended = Instant::now();

        let mut sources = Vec::new();
        for (rt, handle) in take.writers {
            let tap = rt.tap.lock().take();
            let written = handle.finish();
            let Some(tap) = tap else { continue };
            for track in written {
                sources.push(TrackSource {
                    path: track.path,
                    name: track.name,
                    clean: track.clean,
                    order: track.order,
                    device: rt.name.clone(),
                    nominal_rate: rt.sample_rate,
                    frames: tap.frames,
                    first_frame: tap.first_frame,
                    last_frame: tap.last_frame,
                });
            }
        }
        sources.sort_by_key(|s| s.order);

        let job = PostJob {
            dir: take.dir,
            args: take.args,
            started: take.started,
            ended,
            markers: take.markers,
            sources,
        };
        let app = self.app.clone();
        thread::Builder::new().name("chips-post".into()).spawn(move || match post::run(job) {
            Ok(saved) => {
                let _ = app.emit("take-saved", saved);
            }
            Err(e) => {
                let _ = app.emit("take-failed", EngineError { device_id: None, code: None, message: format!("{e:#}") });
            }
        })?;
        Ok(())
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        let _ = self.tx.lock().send(Cmd::Shutdown);
    }
}

fn audio_thread(rx: Receiver<Cmd>, shared: Arc<Shared>, app: AppHandle) {
    let mut streams: HashMap<String, cpal::Stream> = HashMap::new();
    let mut monitor_out: Option<cpal::Stream> = None;
    let mut monitor_args: Option<MonitorArgs> = None;
    while let Ok(cmd) = rx.recv() {
        match cmd {
            Cmd::Shutdown => break,
            Cmd::Monitor(args, reply) => {
                monitor_args = args;
                let res = apply_monitor(&shared, &mut monitor_out, monitor_args.as_ref());
                if res.is_err() {
                    monitor_args = None;
                }
                let _ = reply.send(res);
            }
            Cmd::Configure(devices, reply) => {
                let mut errors = Vec::new();
                let present: HashMap<String, DeviceInfo> =
                    list_devices().into_iter().map(|d| (d.id.clone(), d)).collect();
                let recording = shared.recording.load(Ordering::SeqCst);

                // Close streams that were disabled or whose device vanished.
                // While recording, keep every open stream: closing one would cut a track.
                let wanted: HashMap<&str, &DeviceConfig> =
                    devices.iter().filter(|d| d.enabled).map(|d| (d.id.as_str(), d)).collect();
                if !recording {
                    let to_close: Vec<String> = streams
                        .keys()
                        .filter(|id| !wanted.contains_key(id.as_str()) || !present.contains_key(id.as_str()))
                        .cloned()
                        .collect();
                    for id in to_close {
                        streams.remove(&id);
                        shared.runtimes.lock().remove(&id);
                    }
                }

                for cfg in wanted.values() {
                    if streams.contains_key(&cfg.id) {
                        continue;
                    }
                    if recording {
                        errors.push(EngineError {
                            device_id: Some(cfg.id.clone()),
                            code: Some("joinNextTake"),
                            message: "A device enabled during a take joins from the next take".into(),
                        });
                        continue;
                    }
                    match open_stream(&cfg.id, &app) {
                        Ok((stream, rt)) => {
                            shared.runtimes.lock().insert(cfg.id.clone(), rt);
                            streams.insert(cfg.id.clone(), stream);
                        }
                        Err(e) => errors.push(EngineError { device_id: Some(cfg.id.clone()), code: None, message: format!("{e:#}") }),
                    }
                }

                // Live gains, and remember the config for the next take.
                {
                    let runtimes = shared.runtimes.lock();
                    for cfg in &devices {
                        if let Some(rt) = runtimes.get(&cfg.id) {
                            for ch in &cfg.channels {
                                rt.set_gain(ch.index, ch.gain_db);
                            }
                        }
                    }
                }
                *shared.config.lock() = devices.into_iter().map(|d| (d.id.clone(), d)).collect();
                // Cleanup flags may have changed: rebuild the live chain.
                if monitor_args.is_some() {
                    if let Err(e) = apply_monitor(&shared, &mut monitor_out, monitor_args.as_ref()) {
                        monitor_args = None;
                        errors.push(EngineError { device_id: None, code: None, message: format!("Monitoring stopped: {e:#}") });
                    }
                }
                let _ = reply.send(Ok(errors));
            }
        }
    }
}

/// (Re)build the headphone path: tap on the input device, stream on the default output.
fn apply_monitor(shared: &Shared, out: &mut Option<cpal::Stream>, args: Option<&MonitorArgs>) -> Result<Option<MonitorStarted>> {
    use cpal::traits::HostTrait;
    *out = None;
    for rt in shared.runtimes.lock().values() {
        *rt.monitor.lock() = None;
    }
    let Some(args) = args else { return Ok(None) };
    let rt = shared
        .runtimes
        .lock()
        .get(&args.device_id)
        .cloned()
        .ok_or_else(|| anyhow!("This device is not enabled"))?;
    let flags = shared
        .config
        .lock()
        .get(&args.device_id)
        .and_then(|d| d.channels.iter().find(|c| c.index == args.index).map(|c| c.clean))
        .unwrap_or_default();

    let host = cpal::default_host();
    let device = host.default_output_device().ok_or_else(|| anyhow!("No output device"))?;
    let name = device.name().unwrap_or_default();
    let supported = device.default_output_config().context("Cannot read output configuration")?;
    if supported.sample_format() != SampleFormat::F32 {
        return Err(anyhow!("Unsupported output format: {:?}", supported.sample_format()));
    }
    let config: StreamConfig = supported.config();
    let out_ch = config.channels as usize;
    let step = rt.sample_rate as f64 / config.sample_rate.0 as f64;
    let max_backlog = (rt.sample_rate as usize) / 10; // keep latency under ~100 ms

    let (producer, mut consumer) = rtrb::RingBuffer::<f32>::new(rt.sample_rate as usize);
    let (mut prev, mut cur, mut pos) = (0f32, 0f32, 1f64);
    let stream = device.build_output_stream(
        &config,
        move |data: &mut [f32], _| {
            while consumer.slots() > max_backlog {
                let _ = consumer.pop();
            }
            for frame in data.chunks_exact_mut(out_ch) {
                while pos >= 1.0 {
                    prev = cur;
                    cur = consumer.pop().unwrap_or(cur * 0.995);
                    pos -= 1.0;
                }
                let s = prev + (cur - prev) * pos as f32;
                pos += step;
                frame.fill(s);
            }
        },
        |e| eprintln!("monitor output: {e}"),
        None,
    )?;
    stream.play()?;
    *rt.monitor.lock() = Some(MonitorTap {
        channel: args.index,
        processed: args.processed,
        chain: LiveChain::new(rt.sample_rate, flags),
        producer,
        scratch: Vec::with_capacity(16384),
    });
    *out = Some(stream);
    let speakers = super::devices::classify(&name) == DeviceKind::Builtin;
    Ok(Some(MonitorStarted { output: name, speakers }))
}

fn open_stream(id: &str, app: &AppHandle) -> Result<(cpal::Stream, Arc<DeviceRuntime>)> {
    let device = open_device(id).ok_or_else(|| anyhow!("Device not found"))?;
    let name = device.name().unwrap_or_else(|_| id.to_string());
    let supported = device.default_input_config().context("Cannot read device configuration")?;
    let format = supported.sample_format();
    let config: StreamConfig = supported.config();
    let channels = config.channels as usize;
    let rt = Arc::new(DeviceRuntime::new(id, &name, channels, config.sample_rate.0));

    let err_app = app.clone();
    let err_id = id.to_string();
    let on_err = move |e: cpal::StreamError| {
        let _ = err_app.emit("engine-error", EngineError { device_id: Some(err_id.clone()), code: None, message: e.to_string() });
    };

    let stream = match format {
        SampleFormat::F32 => {
            let rt2 = rt.clone();
            let mut scratch: Vec<f32> = Vec::with_capacity(8192);
            device.build_input_stream(
                &config,
                move |data: &[f32], _| {
                    scratch.clear();
                    scratch.extend_from_slice(data);
                    rt2.process(&mut scratch);
                },
                on_err,
                None,
            )?
        }
        SampleFormat::I16 => {
            let rt2 = rt.clone();
            let mut scratch: Vec<f32> = Vec::with_capacity(8192);
            device.build_input_stream(
                &config,
                move |data: &[i16], _| {
                    scratch.clear();
                    scratch.extend(data.iter().map(|s| *s as f32 / 32768.0));
                    rt2.process(&mut scratch);
                },
                on_err,
                None,
            )?
        }
        SampleFormat::I32 => {
            let rt2 = rt.clone();
            let mut scratch: Vec<f32> = Vec::with_capacity(8192);
            device.build_input_stream(
                &config,
                move |data: &[i32], _| {
                    scratch.clear();
                    scratch.extend(data.iter().map(|s| *s as f32 / 2_147_483_648.0));
                    rt2.process(&mut scratch);
                },
                on_err,
                None,
            )?
        }
        other => return Err(anyhow!("Unsupported sample format: {other:?}")),
    };
    stream.play().context("Cannot start stream")?;
    Ok((stream, rt))
}

fn spawn_meter_thread(shared: Arc<Shared>, app: AppHandle) {
    thread::Builder::new()
        .name("chips-meters".into())
        .spawn(move || {
            let period = Duration::from_millis(1000 / METER_HZ);
            let mut levels = Vec::with_capacity(32);
            loop {
                thread::sleep(period);
                levels.clear();
                let mut overruns = 0;
                let mut mirrored = Vec::new();
                for rt in shared.runtimes.lock().values() {
                    rt.drain_levels(&mut levels);
                    overruns += rt.overruns.load(Ordering::Relaxed);
                    // ~50 identical sounding blocks (about half a second) in a row.
                    if rt.mirrored_blocks.load(Ordering::Relaxed) > 50 {
                        mirrored.push(rt.id.clone());
                    }
                }
                let (recording, elapsed_ms) = match shared.take.lock().as_ref() {
                    Some(t) => (true, t.started.elapsed().as_millis() as u64),
                    None => (false, 0),
                };
                let _ = app.emit("levels", LevelsEvent { levels: levels.clone(), recording, elapsed_ms, overruns, mirrored });
            }
        })
        .expect("spawn meter thread");
}

fn spawn_hotplug_thread(app: AppHandle) {
    thread::Builder::new()
        .name("chips-hotplug".into())
        .spawn(move || {
            let mut last = list_devices();
            loop {
                thread::sleep(Duration::from_secs(2));
                let now = list_devices();
                if now != last {
                    let _ = app.emit("devices", now.clone());
                    last = now;
                }
            }
        })
        .expect("spawn hotplug thread");
}

fn take_dir(args: &StartArgs) -> PathBuf {
    Path::new(&args.output_dir)
        .join(sanitize(&args.session))
        .join(format!("S{:02}-T{:02}", args.scene, args.take))
}

pub fn sanitize(s: &str) -> String {
    let cleaned: String = s
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' || c == ' ' { c } else { '_' })
        .collect();
    let t = cleaned.trim();
    if t.is_empty() { "kanal".into() } else { t.to_string() }
}

/// Free bytes on the volume holding `path` (or its nearest existing ancestor).
pub fn disk_free(path: &str) -> u64 {
    let mut p = PathBuf::from(path);
    while !p.exists() {
        if !p.pop() {
            return 0;
        }
    }
    let Ok(c) = std::ffi::CString::new(p.as_os_str().to_string_lossy().as_bytes()) else { return 0 };
    let mut st: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(c.as_ptr(), &mut st) } != 0 {
        return 0;
    }
    st.f_bavail as u64 * st.f_frsize as u64
}
