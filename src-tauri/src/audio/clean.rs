//! Offline cleanup after a take: runs every aligned track through the speech
//! chain together (so the cross-channel gate can see who is talking), then
//! normalizes each speaker to the podcast loudness target and limits peaks.
//! The raw aligned tracks are never modified; results go to `*_clean.wav`.

use std::fs::File;

use super::types::Warning;
use std::io::BufReader;
use std::path::{Path, PathBuf};

use anyhow::Result;
use ebur128::{EbuR128, Mode};
use hound::{SampleFormat, WavReader, WavSpec, WavWriter};

use super::dsp::{CleanFlags, Clarity, CrossGate, Denoiser, Limiter, DENOISE_RATE};

pub const TARGET_LUFS: f64 = -16.0;
const CEILING_DB: f32 = -1.0;
const CHUNK: usize = 4800;
const I24: f32 = 8_388_607.0;

/// Fixed delay so channels without RNNoise stay aligned with denoised ones.
struct Delay {
    buf: Vec<f32>,
    pos: usize,
}
impl Delay {
    fn new(n: usize) -> Self {
        Self { buf: vec![0.0; n], pos: 0 }
    }
    fn process(&mut self, x: &mut [f32]) {
        for s in x.iter_mut() {
            std::mem::swap(s, &mut self.buf[self.pos]);
            self.pos = (self.pos + 1) % self.buf.len();
        }
    }
}

enum Front {
    Denoise(Denoiser),
    Delay(Delay),
}

fn tmp_path(p: &Path) -> PathBuf {
    p.with_extension("proc.tmp.wav")
}

pub fn clean_path(p: &Path) -> PathBuf {
    let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    p.with_file_name(format!("{stem}_clean.wav"))
}

/// Returns, per track, the cleaned file (None when that track had no cleanup).
pub fn clean_tracks(tracks: &[PathBuf], flags: &[CleanFlags], rate: u32, warnings: &mut Vec<Warning>) -> Result<Vec<Option<PathBuf>>> {
    let n = tracks.len();
    if n == 0 || !flags.iter().any(|f| f.any()) {
        return Ok(vec![None; n]);
    }
    let can_denoise = rate == DENOISE_RATE;
    if !can_denoise && flags.iter().any(|f| f.denoise) {
        let khz = format!("{}", rate as f32 / 1000.0);
        warnings.push(Warning::new("denoiseRate", &[("rate", khz.clone())], format!("Noise reduction needs a 48 kHz session; this take is {khz} kHz, skipped")));
    }

    let mut readers = Vec::new();
    for p in tracks {
        readers.push(WavReader::new(BufReader::new(File::open(p)?))?);
    }
    let len = readers.iter().map(|r| r.duration() as usize).max().unwrap_or(0);
    let mut iters: Vec<_> = readers.iter_mut().map(|r| r.samples::<i32>()).collect();

    let latency = Denoiser::LATENCY;
    let mut fronts: Vec<Front> = flags
        .iter()
        .map(|f| if f.denoise && can_denoise { Front::Denoise(Denoiser::new()) } else { Front::Delay(Delay::new(latency)) })
        .collect();
    let mut clarity: Vec<Clarity> = (0..n).map(|_| Clarity::new(rate)).collect();
    let mut gate = CrossGate::new(n, rate);
    let gate_on: Vec<bool> = flags.iter().map(|f| f.gate).collect();

    let float_spec = WavSpec { channels: 1, sample_rate: rate, bits_per_sample: 32, sample_format: SampleFormat::Float };
    let mut tmp: Vec<Option<WavWriter<_>>> = Vec::new();
    let mut meters: Vec<Option<EbuR128>> = Vec::new();
    for (p, f) in tracks.iter().zip(flags) {
        if f.any() {
            tmp.push(Some(WavWriter::create(tmp_path(p), float_spec)?));
            meters.push(Some(EbuR128::new(1, rate, Mode::I)?));
        } else {
            tmp.push(None);
            meters.push(None);
        }
    }

    // Pass 1: denoise → clarity → cross-channel gate, measured for loudness.
    let mut frames: Vec<Vec<f32>> = vec![Vec::with_capacity(CHUNK); n];
    let mut done = 0usize;
    let mut skip = latency;
    let total = len + latency; // run the tail through the denoiser's delay
    while done < total {
        let m = CHUNK.min(total - done);
        for (c, it) in iters.iter_mut().enumerate() {
            frames[c].clear();
            frames[c].extend((0..m).map(|_| it.next().and_then(|s| s.ok()).map(|s| s as f32 / I24).unwrap_or(0.0)));
        }
        for c in 0..n {
            match &mut fronts[c] {
                Front::Denoise(d) => d.process(&mut frames[c]),
                Front::Delay(d) => d.process(&mut frames[c]),
            }
            if flags[c].clarify {
                clarity[c].process(&mut frames[c]);
            }
        }
        gate.process(&mut frames, &gate_on);

        let start = skip.min(m);
        skip -= start;
        for c in 0..n {
            if let Some(w) = tmp[c].as_mut() {
                let out = &frames[c][start..];
                for s in out {
                    w.write_sample(*s)?;
                }
                if let Some(meter) = meters[c].as_mut() {
                    meter.add_frames_f32(out)?;
                }
            }
        }
        done += m;
    }
    for w in tmp.into_iter().flatten() {
        w.finalize()?;
    }

    // Pass 2: loudness gain + look-ahead limiter → 24-bit `_clean.wav`.
    let mut out = Vec::with_capacity(n);
    for c in 0..n {
        let Some(meter) = meters[c].as_ref() else {
            out.push(None);
            continue;
        };
        let src = tmp_path(&tracks[c]);
        let gain_db = if flags[c].level {
            match meter.loudness_global() {
                Ok(l) if l.is_finite() && l > -70.0 => ((TARGET_LUFS - l) as f32).clamp(-12.0, 20.0),
                _ => 0.0,
            }
        } else {
            0.0
        };
        let g = 10f32.powf(gain_db / 20.0);
        let dst = clean_path(&tracks[c]);
        let mut reader = WavReader::new(BufReader::new(File::open(&src)?))?;
        let mut writer = WavWriter::create(&dst, WavSpec { channels: 1, sample_rate: rate, bits_per_sample: 24, sample_format: SampleFormat::Int })?;
        let mut lim = Limiter::new(rate, CEILING_DB);
        let mut skip = lim.latency();
        let tail = lim.latency();
        let samples = reader.samples::<f32>().map(|s| s.unwrap_or(0.0)).chain(std::iter::repeat(0.0).take(tail));
        for s in samples {
            let y = lim.tick(s * g);
            if skip > 0 {
                skip -= 1;
                continue;
            }
            writer.write_sample((y.clamp(-1.0, 1.0) * I24) as i32)?;
        }
        writer.finalize()?;
        let _ = std::fs::remove_file(&src);
        out.push(Some(dst));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, x: &[f32]) {
        let mut w = WavWriter::create(path, WavSpec { channels: 1, sample_rate: 48000, bits_per_sample: 24, sample_format: SampleFormat::Int }).unwrap();
        for s in x {
            w.write_sample((s * I24) as i32).unwrap();
        }
        w.finalize().unwrap();
    }
    fn read(path: &Path) -> Vec<f32> {
        WavReader::open(path).unwrap().samples::<i32>().map(|s| s.unwrap() as f32 / I24).collect()
    }
    fn rms_db(x: &[f32]) -> f32 {
        let ms = x.iter().map(|s| s * s).sum::<f32>() / x.len().max(1) as f32;
        10.0 * ms.max(1e-12).log10()
    }
    fn lufs(x: &[f32]) -> f64 {
        let mut m = EbuR128::new(1, 48000, Mode::I).unwrap();
        m.add_frames_f32(x).unwrap();
        m.loudness_global().unwrap()
    }

    /// Speaker A talks in 0–4 s, speaker B in 4–8 s; both mics hear hiss and the
    /// other speaker's bleed at -20 dB.
    #[test]
    fn cleans_two_speakers() {
        let dir = std::env::temp_dir().join("chips-clean-test");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let rate = 48000usize;
        let n = rate * 8;
        let mut seed = 1u32;
        let mut noise = || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            (seed >> 8) as f32 / (1u32 << 24) as f32 * 2.0 - 1.0
        };
        let voice = |i: usize, f: f32| {
            let t = i as f32 / rate as f32;
            let syl = (t * 4.0 * std::f32::consts::TAU).sin().abs();
            0.25 * syl * ((t * f * std::f32::consts::TAU).sin() + 0.5 * (t * f * 2.0 * std::f32::consts::TAU).sin())
        };
        let (mut a, mut b) = (vec![0f32; n], vec![0f32; n]);
        for i in 0..n {
            let hiss = 0.01;
            let (va, vb) = if i < n / 2 { (voice(i, 180.0), 0.0) } else { (0.0, voice(i, 240.0)) };
            a[i] = va + vb * 0.1 + hiss * noise();
            b[i] = vb + va * 0.1 + hiss * noise();
        }
        let pa = dir.join("a.wav");
        let pb = dir.join("b.wav");
        write(&pa, &a);
        write(&pb, &b);
        let flags = CleanFlags { denoise: true, clarify: true, level: true, gate: true };
        let mut warn = Vec::new();
        let out = clean_tracks(&[pa.clone(), pb.clone()], &[flags, flags], 48000, &mut warn).unwrap();
        let ca = read(out[0].as_ref().unwrap());
        let cb = read(out[1].as_ref().unwrap());
        assert_eq!(ca.len(), a.len(), "length must be preserved (latency compensated)");

        let quiet = |x: &[f32]| rms_db(&x[n / 2 + rate..n - rate / 2]); // A silent, B talking
        let talk = |x: &[f32]| rms_db(&x[rate / 2..n / 2 - rate / 2]);
        println!("A talking: raw {:.1} dB → clean {:.1} dB", talk(&a), talk(&ca));
        println!("A silent (hiss + bleed): raw {:.1} dB → clean {:.1} dB", quiet(&a), quiet(&ca));
        println!("loudness A {:.1} LUFS, B {:.1} LUFS", lufs(&ca), lufs(&cb));
        let peak = ca.iter().chain(&cb).fold(0f32, |m, s| m.max(s.abs()));
        println!("peak {:.2} dBFS", 20.0 * peak.log10());

        // Quiet part must drop much more than the talking part rises/falls.
        assert!(quiet(&ca) - quiet(&a) < (talk(&ca) - talk(&a)) - 10.0);
        assert!((lufs(&ca) - TARGET_LUFS).abs() < 2.0);
        assert!(peak <= 10f32.powf(-0.9 / 20.0));
        assert!(warn.is_empty());
    }
}
