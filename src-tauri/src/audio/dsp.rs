//! Speech cleanup DSP: noise reduction (RNNoise), clarity (EQ + compressor),
//! gates (single-channel live, cross-channel offline), loudness and limiting.
//!
//! Everything here is allocation-free after construction, so the live chain
//! can run inside the audio callback for the monitored channel.

use nnnoiseless::DenoiseState;
use serde::{Deserialize, Serialize};

pub const DENOISE_RATE: u32 = 48_000;
const FRAME: usize = DenoiseState::FRAME_SIZE; // 480 samples = 10 ms at 48 kHz
const I16: f32 = 32768.0;

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CleanFlags {
    pub denoise: bool,
    pub clarify: bool,
    pub level: bool,
    pub gate: bool,
}

impl CleanFlags {
    pub fn any(&self) -> bool {
        self.denoise || self.clarify || self.level || self.gate
    }
}

fn db_to_lin(db: f32) -> f32 {
    10f32.powf(db / 20.0)
}
fn lin_to_db(x: f32) -> f32 {
    20.0 * x.max(1e-9).log10()
}
/// One-pole smoothing coefficient for a time constant in milliseconds.
fn coef(ms: f32, rate: f32) -> f32 {
    (-1.0 / (ms * 0.001 * rate)).exp()
}

/* ───────── RNNoise with frame buffering ───────── */

/// RNNoise works on fixed 480-sample frames at 48 kHz. This wrapper accepts any
/// block size and adds exactly one frame (10 ms) of latency.
pub struct Denoiser {
    state: Box<DenoiseState<'static>>,
    inbuf: [f32; FRAME],
    outbuf: [f32; FRAME],
    frame_in: [f32; FRAME],
    pos: usize,
    first: bool,
}

impl Denoiser {
    pub fn new() -> Self {
        Self { state: DenoiseState::new(), inbuf: [0.0; FRAME], outbuf: [0.0; FRAME], frame_in: [0.0; FRAME], pos: 0, first: true }
    }

    pub fn process(&mut self, x: &mut [f32]) {
        for s in x.iter_mut() {
            self.inbuf[self.pos] = *s * I16;
            *s = self.outbuf[self.pos] / I16;
            self.pos += 1;
            if self.pos == FRAME {
                self.pos = 0;
                self.frame_in.copy_from_slice(&self.inbuf);
                self.state.process_frame(&mut self.outbuf, &self.frame_in);
                // RNNoise's first frame has a fade-in artifact; drop it.
                if self.first {
                    self.outbuf.fill(0.0);
                    self.first = false;
                }
            }
        }
    }

    pub const LATENCY: usize = FRAME;
}

/* ───────── biquad (RBJ cookbook) ───────── */

#[derive(Clone, Copy)]
pub struct Biquad {
    b0: f32, b1: f32, b2: f32, a1: f32, a2: f32,
    z1: f32, z2: f32,
}

impl Biquad {
    fn from(b0: f64, b1: f64, b2: f64, a0: f64, a1: f64, a2: f64) -> Self {
        Self {
            b0: (b0 / a0) as f32, b1: (b1 / a0) as f32, b2: (b2 / a0) as f32,
            a1: (a1 / a0) as f32, a2: (a2 / a0) as f32, z1: 0.0, z2: 0.0,
        }
    }

    pub fn highpass(rate: f32, f: f32, q: f32) -> Self {
        let w = 2.0 * std::f64::consts::PI * f as f64 / rate as f64;
        let (s, c) = w.sin_cos();
        let a = s / (2.0 * q as f64);
        Self::from((1.0 + c) / 2.0, -(1.0 + c), (1.0 + c) / 2.0, 1.0 + a, -2.0 * c, 1.0 - a)
    }

    pub fn peaking(rate: f32, f: f32, q: f32, gain_db: f32) -> Self {
        let w = 2.0 * std::f64::consts::PI * f as f64 / rate as f64;
        let (s, c) = w.sin_cos();
        let a = s / (2.0 * q as f64);
        let g = 10f64.powf(gain_db as f64 / 40.0);
        Self::from(1.0 + a * g, -2.0 * c, 1.0 - a * g, 1.0 + a / g, -2.0 * c, 1.0 - a / g)
    }

    #[inline]
    pub fn tick(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

/* ───────── clarity: rumble cut, mud cut, presence, compressor ───────── */

pub struct Clarity {
    eq: [Biquad; 4],
    env_db: f32,
    gr_db: f32,
    att: f32,
    rel: f32,
    makeup: f32,
}

impl Clarity {
    pub fn new(rate: u32) -> Self {
        let r = rate as f32;
        // Presence and air bands must stay below Nyquist (Bluetooth mics run at 16–24 kHz).
        let presence = 3500f32.min(r * 0.4);
        Self {
            eq: [
                Biquad::highpass(r, 80.0, 0.707),
                Biquad::peaking(r, 280.0, 1.0, -2.5),
                Biquad::peaking(r, presence, 0.9, 3.0),
                Biquad::highpass(r, 40.0, 0.5), // second rumble stage, gentle
            ],
            env_db: -120.0,
            gr_db: 0.0,
            att: coef(5.0, r),
            rel: coef(120.0, r),
            makeup: db_to_lin(4.0),
        }
    }

    pub fn process(&mut self, x: &mut [f32]) {
        const THRESH: f32 = -24.0;
        const RATIO: f32 = 3.0;
        for s in x.iter_mut() {
            let mut v = *s;
            for f in self.eq.iter_mut() {
                v = f.tick(v);
            }
            let lvl = lin_to_db(v.abs());
            let c = if lvl > self.env_db { self.att } else { self.rel };
            self.env_db = lvl + c * (self.env_db - lvl);
            let over = self.env_db - THRESH;
            let target = if over > 0.0 { -over * (1.0 - 1.0 / RATIO) } else { 0.0 };
            self.gr_db = target + 0.5 * (self.gr_db - target);
            *s = v * db_to_lin(self.gr_db) * self.makeup;
        }
    }
}

/* ───────── single-channel gate (live) ───────── */

/// Downward expander: below the threshold the channel drops by `range` dB.
pub struct Gate {
    env_db: f32,
    gain_db: f32,
    hold: usize,
    hold_n: usize,
    env_c: f32,
    open_c: f32,
    close_c: f32,
}

impl Gate {
    pub fn new(rate: u32) -> Self {
        let r = rate as f32;
        Self {
            env_db: -120.0,
            gain_db: 0.0,
            hold: 0,
            hold_n: (0.2 * r) as usize,
            env_c: coef(10.0, r),
            open_c: coef(3.0, r),
            close_c: coef(180.0, r),
        }
    }

    pub fn process(&mut self, x: &mut [f32]) {
        const THRESH: f32 = -48.0;
        const RANGE: f32 = -18.0;
        for s in x.iter_mut() {
            let lvl = lin_to_db(s.abs());
            let c = if lvl > self.env_db { 0.0 } else { self.env_c };
            self.env_db = lvl + c * (self.env_db - lvl);
            let target = if self.env_db > THRESH {
                self.hold = self.hold_n;
                0.0
            } else if self.hold > 0 {
                self.hold -= 1;
                0.0
            } else {
                RANGE
            };
            let c = if target > self.gain_db { self.open_c } else { self.close_c };
            self.gain_db = target + c * (self.gain_db - target);
            *s *= db_to_lin(self.gain_db);
        }
    }
}

/* ───────── cross-channel gate (offline) ───────── */

/// Ducks channels that are not the active speaker. A channel stays open while
/// it is within `margin` dB of the loudest channel; otherwise its bleed and
/// room noise are turned down by `range` dB.
pub struct CrossGate {
    env_db: Vec<f32>,
    gain_db: Vec<f32>,
    hold: Vec<usize>,
    hold_n: usize,
    env_rel: f32,
    open_c: f32,
    close_c: f32,
}

impl CrossGate {
    pub fn new(channels: usize, rate: u32) -> Self {
        let r = rate as f32;
        Self {
            env_db: vec![-120.0; channels],
            gain_db: vec![0.0; channels],
            hold: vec![0; channels],
            hold_n: (0.25 * r) as usize,
            env_rel: coef(60.0, r),
            open_c: coef(4.0, r),
            close_c: coef(250.0, r),
        }
    }

    /// `frames[c][i]`: sample `i` of channel `c`; `enabled[c]` selects gated channels.
    pub fn process(&mut self, frames: &mut [Vec<f32>], enabled: &[bool]) {
        const MARGIN: f32 = 12.0;
        const FLOOR: f32 = -50.0;
        const RANGE: f32 = -15.0;
        let n = frames.first().map(|f| f.len()).unwrap_or(0);
        let chs = frames.len();
        for i in 0..n {
            let mut loudest = -120f32;
            for c in 0..chs {
                let lvl = lin_to_db(frames[c][i].abs());
                let e = &mut self.env_db[c];
                *e = if lvl > *e { lvl } else { lvl + self.env_rel * (*e - lvl) };
                loudest = loudest.max(*e);
            }
            for c in 0..chs {
                if !enabled[c] {
                    continue;
                }
                let speaking = self.env_db[c] > FLOOR && self.env_db[c] > loudest - MARGIN;
                let target = if speaking {
                    self.hold[c] = self.hold_n;
                    0.0
                } else if self.hold[c] > 0 {
                    self.hold[c] -= 1;
                    0.0
                } else {
                    RANGE
                };
                let k = if target > self.gain_db[c] { self.open_c } else { self.close_c };
                self.gain_db[c] = target + k * (self.gain_db[c] - target);
                frames[c][i] *= db_to_lin(self.gain_db[c]);
            }
        }
    }
}

/* ───────── look-ahead peak limiter ───────── */

pub struct Limiter {
    ceiling: f32,
    delay: Vec<f32>,
    pos: usize,
    gain: f32,
    rel: f32,
}

impl Limiter {
    pub fn new(rate: u32, ceiling_db: f32) -> Self {
        let look = (rate as f32 * 0.005) as usize; // 5 ms
        Self { ceiling: db_to_lin(ceiling_db), delay: vec![0.0; look.max(1)], pos: 0, gain: 1.0, rel: coef(80.0, rate as f32) }
    }

    pub fn latency(&self) -> usize {
        self.delay.len()
    }

    /// Peak over the look-ahead window is recomputed per sample; the window is
    /// only 240 samples so this stays cheap for offline use.
    pub fn tick(&mut self, x: f32) -> f32 {
        self.delay[self.pos] = x;
        self.pos = (self.pos + 1) % self.delay.len();
        let peak = self.delay.iter().fold(0f32, |m, v| m.max(v.abs()));
        let need = if peak > self.ceiling { self.ceiling / peak } else { 1.0 };
        self.gain = if need < self.gain { need } else { need + self.rel * (self.gain - need) };
        self.delay[self.pos] * self.gain
    }
}

/* ───────── live chain for monitoring ───────── */

/// Per-channel live chain used for headphone monitoring. Loudness
/// normalization needs the whole take, so it only happens after the take.
pub struct LiveChain {
    flags: CleanFlags,
    denoise: Option<Denoiser>,
    clarity: Clarity,
    gate: Gate,
}

impl LiveChain {
    pub fn new(rate: u32, flags: CleanFlags) -> Self {
        Self {
            flags,
            denoise: (flags.denoise && rate == DENOISE_RATE).then(Denoiser::new),
            clarity: Clarity::new(rate),
            gate: Gate::new(rate),
        }
    }

    pub fn process(&mut self, x: &mut [f32]) {
        if let Some(d) = self.denoise.as_mut() {
            d.process(x);
        }
        if self.flags.clarify {
            self.clarity.process(x);
        }
        if self.flags.gate {
            self.gate.process(x);
        }
    }
}
