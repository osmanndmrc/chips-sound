//! After a take: align every track to the session clock and write deliverables.
//!
//! Devices with independent clocks (USB receivers, the built-in mic, Bluetooth)
//! never run at exactly their nominal rate. For each device we measure the rate
//! it actually delivered (frames / wall-clock span), resample that to the
//! session rate, and pad the start by the device's start offset. Everything is
//! streamed in chunks so hour-long takes do not need hours of RAM.

use std::fs::File;
use std::io::{BufReader, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::time::Instant;

use anyhow::{Context, Result};
use hound::{SampleFormat, WavReader, WavSpec, WavWriter};
use rubato::{Resampler, SincFixedIn, SincInterpolationParameters, SincInterpolationType, WindowFunction};

use super::engine::sanitize;
use super::types::{StartArgs, TakeSaved, Warning};

const CHUNK: usize = 4096;
const I24_MAX: f32 = 8_388_607.0;

pub struct TrackSource {
    pub path: PathBuf,
    pub name: String,
    pub clean: super::dsp::CleanFlags,
    pub order: usize,
    pub device: String,
    pub nominal_rate: u32,
    pub frames: u64,
    pub first_frame: Option<Instant>,
    pub last_frame: Instant,
}

pub struct PostJob {
    pub dir: PathBuf,
    pub args: StartArgs,
    pub started: Instant,
    pub ended: Instant,
    pub markers: Vec<(f64, String)>,
    pub sources: Vec<TrackSource>,
}

fn spec24(channels: u16, rate: u32) -> WavSpec {
    WavSpec { channels, sample_rate: rate, bits_per_sample: 24, sample_format: SampleFormat::Int }
}

fn to_i24(s: f32) -> i32 {
    (s.clamp(-1.0, 1.0) * I24_MAX) as i32
}

pub fn run(job: PostJob) -> Result<TakeSaved> {
    let rate = job.args.sample_rate.max(8000);
    let prefix = format!("S{:02}-T{:02}", job.args.scene, job.args.take);
    let duration = job.ended.duration_since(job.started).as_secs_f64();
    let mut warnings = Vec::new();
    let mut aligned: Vec<(PathBuf, String)> = Vec::new();

    for src in &job.sources {
        let out = job.dir.join(format!("{prefix}_{:02}_{}.wav", src.order, sanitize(&src.name)));
        let offset_secs = src
            .first_frame
            .map(|f| f.saturating_duration_since(job.started).as_secs_f64())
            .unwrap_or(0.0);
        let span = src.first_frame.map(|f| src.last_frame.duration_since(f).as_secs_f64()).unwrap_or(0.0);

        // Measured rate; fall back to nominal for very short takes where
        // callback jitter dominates the measurement.
        let measured = if span > 5.0 { src.frames as f64 / span } else { src.nominal_rate as f64 };
        let drift_ppm = (measured / src.nominal_rate as f64 - 1.0) * 1e6;
        let source_rate = if drift_ppm.abs() < 1000.0 { measured } else {
            warnings.push(Warning::new("drift", &[("device", src.device.clone()), ("ppm", format!("{drift_ppm:.0}"))],
                format!("{}: measured rate is far from nominal ({drift_ppm:.0} ppm), nominal rate used", src.device)));
            src.nominal_rate as f64
        };
        if src.frames == 0 {
            warnings.push(Warning::new("silentTrack", &[("name", src.name.clone()), ("device", src.device.clone())],
                format!("{} ({}) gave no signal", src.name, src.device)));
        }

        align_track(&src.path, &out, source_rate, rate, offset_secs)
            .with_context(|| format!("Alignment failed: {}", src.name))?;
        aligned.push((out, src.name.clone()));
    }

    // Cleanup: `_clean.wav` next to each raw aligned track.
    let cleaned: Vec<Option<PathBuf>> = if job.args.clean {
        let paths: Vec<PathBuf> = aligned.iter().map(|(p, _)| p.clone()).collect();
        let flags: Vec<_> = job.sources.iter().map(|s| s.clean).collect();
        super::clean::clean_tracks(&paths, &flags, rate, &mut warnings).context("Cleanup failed")?
    } else {
        vec![None; aligned.len()]
    };
    // Multitrack and mix use the cleaned version of a track where there is one.
    let combined: Vec<(PathBuf, String)> = aligned
        .iter()
        .zip(&cleaned)
        .map(|((p, n), c)| (c.clone().unwrap_or_else(|| p.clone()), n.clone()))
        .collect();

    let mut files: Vec<String> = Vec::new();
    if job.args.formats.multichannel || job.args.formats.mixdown {
        let multi = job.args.formats.multichannel.then(|| job.dir.join(format!("{prefix}_multitrack.wav")));
        let mix = job.args.formats.mixdown.then(|| job.dir.join(format!("{prefix}_mix.wav")));
        combine(&combined, rate, multi.as_deref(), mix.as_deref())?;
        files.extend(multi.iter().chain(mix.iter()).map(|p| p.display().to_string()));
    }

    // Cleaned per-channel copies are always kept when made: they are the point of cleanup.
    let mut clean_files: Vec<String> = cleaned.iter().flatten().map(|p| p.display().to_string()).collect();
    clean_files.append(&mut files);
    files = clean_files;
    if job.args.formats.per_channel {
        let mut all: Vec<String> = aligned.iter().map(|(p, _)| p.display().to_string()).collect();
        all.append(&mut files);
        files = all;
    } else {
        for (p, _) in &aligned {
            let _ = std::fs::remove_file(p);
        }
    }

    // Raw device-rate captures are no longer needed.
    for src in &job.sources {
        let _ = std::fs::remove_file(&src.path);
    }
    let _ = std::fs::remove_dir(job.dir.join("tracks"));

    write_sidecars(&job, &aligned, duration)?;
    files.push(job.dir.join("take.json").display().to_string());

    Ok(TakeSaved { dir: job.dir.display().to_string(), files, duration_secs: duration, warnings })
}

/// Stream one raw float track through a resampler into a 24-bit file at `rate`.
fn align_track(raw: &Path, out: &Path, source_rate: f64, rate: u32, offset_secs: f64) -> Result<()> {
    let mut reader = WavReader::new(BufReader::new(File::open(raw)?))?;
    let total_in = reader.duration() as usize;
    let mut writer = WavWriter::create(out, spec24(1, rate))?;

    let pad = (offset_secs * rate as f64).round() as usize;
    for _ in 0..pad {
        writer.write_sample(0i32)?;
    }

    let ratio = rate as f64 / source_rate;
    let target = (total_in as f64 * ratio).round() as usize;
    let mut samples = reader.samples::<f32>().map(|s| s.unwrap_or(0.0));

    if (ratio - 1.0).abs() < 1e-7 {
        for s in samples {
            writer.write_sample(to_i24(s))?;
        }
        writer.finalize()?;
        return Ok(());
    }

    let params = SincInterpolationParameters {
        sinc_len: 256,
        f_cutoff: 0.95,
        interpolation: SincInterpolationType::Linear,
        oversampling_factor: 256,
        window: WindowFunction::BlackmanHarris2,
    };
    let mut rs = SincFixedIn::<f32>::new(ratio, 1.1, params, CHUNK, 1)?;
    let mut skip = rs.output_delay();
    let mut written = 0usize;
    let mut buf = vec![Vec::with_capacity(CHUNK)];

    let emit = |out: &[f32], skip: &mut usize, written: &mut usize, w: &mut WavWriter<BufWriter<File>>| -> Result<()> {
        for s in out {
            if *skip > 0 {
                *skip -= 1;
                continue;
            }
            if *written >= target {
                break;
            }
            w.write_sample(to_i24(*s))?;
            *written += 1;
        }
        Ok(())
    };

    loop {
        buf[0].clear();
        buf[0].extend(samples.by_ref().take(CHUNK));
        if buf[0].len() == CHUNK {
            let out = rs.process(&buf, None)?;
            emit(&out[0], &mut skip, &mut written, &mut writer)?;
        } else {
            if !buf[0].is_empty() {
                let out = rs.process_partial(Some(buf.as_slice()), None)?;
                emit(&out[0], &mut skip, &mut written, &mut writer)?;
            }
            break;
        }
    }
    // Flush the resampler's tail until the target length is reached.
    let mut guard = 0;
    while written < target && guard < 8 {
        let out = rs.process_partial::<Vec<f32>>(None, None)?;
        emit(&out[0], &mut skip, &mut written, &mut writer)?;
        guard += 1;
    }
    while written < target {
        writer.write_sample(0i32)?;
        written += 1;
    }
    writer.finalize()?;
    Ok(())
}

/// Interleave aligned tracks into one multichannel file and/or an
/// equal-power-panned stereo mix. Shorter tracks are padded with silence.
fn combine(tracks: &[(PathBuf, String)], rate: u32, multi: Option<&Path>, mix: Option<&Path>) -> Result<()> {
    let n = tracks.len();
    if n == 0 {
        return Ok(());
    }
    let mut readers = Vec::new();
    for (p, _) in tracks {
        readers.push(WavReader::new(BufReader::new(File::open(p)?))?);
    }
    let len = readers.iter().map(|r| r.duration() as usize).max().unwrap_or(0);
    let mut iters: Vec<_> = readers.iter_mut().map(|r| r.samples::<i32>()).collect();

    let mut multi_w = match multi {
        Some(p) => Some(WavWriter::create(p, spec24(n as u16, rate))?),
        None => None,
    };
    let mut mix_w = match mix {
        Some(p) => Some(WavWriter::create(p, spec24(2, rate))?),
        None => None,
    };

    // Spread speakers across the stereo field; one track sits in the centre.
    let pans: Vec<(f32, f32)> = (0..n)
        .map(|i| {
            let pos = if n == 1 { 0.5 } else { 0.2 + 0.6 * i as f32 / (n - 1) as f32 };
            let a = pos * std::f32::consts::FRAC_PI_2;
            (a.cos(), a.sin())
        })
        .collect();
    let mix_gain = 1.0 / (n as f32).sqrt();

    for _ in 0..len {
        let mut l = 0f32;
        let mut r = 0f32;
        for (i, it) in iters.iter_mut().enumerate() {
            let s = it.next().and_then(|x| x.ok()).unwrap_or(0);
            if let Some(w) = multi_w.as_mut() {
                w.write_sample(s)?;
            }
            let f = s as f32 / I24_MAX;
            l += f * pans[i].0;
            r += f * pans[i].1;
        }
        if let Some(w) = mix_w.as_mut() {
            w.write_sample(to_i24(l * mix_gain))?;
            w.write_sample(to_i24(r * mix_gain))?;
        }
    }
    if let Some(w) = multi_w {
        w.finalize()?;
    }
    if let Some(w) = mix_w {
        w.finalize()?;
    }
    Ok(())
}

fn write_sidecars(job: &PostJob, aligned: &[(PathBuf, String)], duration: f64) -> Result<()> {
    let mut csv = BufWriter::new(File::create(job.dir.join("markers.csv"))?);
    writeln!(csv, "saniye,zaman,etiket")?;
    for (t, label) in &job.markers {
        let h = (*t as u64) / 3600;
        let m = (*t as u64 % 3600) / 60;
        let s = t % 60.0;
        writeln!(csv, "{t:.3},{h:02}:{m:02}:{s:06.3},\"{}\"", label.replace('"', "'"))?;
    }
    csv.flush()?;

    let tracks: Vec<_> = job
        .sources
        .iter()
        .zip(aligned)
        .map(|(s, (p, name))| {
            serde_json::json!({
                "name": name,
                "device": s.device,
                "file": p.file_name().map(|f| f.to_string_lossy().to_string()),
                "nominalRate": s.nominal_rate,
                "framesCaptured": s.frames,
                "clean": s.clean,
            })
        })
        .collect();
    let meta = serde_json::json!({
        "session": job.args.session,
        "scene": job.args.scene,
        "take": job.args.take,
        "sampleRate": job.args.sample_rate,
        "bitDepth": 24,
        "cleanLoudnessTarget": if job.args.clean { Some(super::clean::TARGET_LUFS) } else { None },
        "durationSecs": duration,
        "recordedAt": chrono::Local::now().to_rfc3339(),
        "tracks": tracks,
        "markers": job.markers.iter().map(|(t, l)| serde_json::json!({"secs": t, "label": l})).collect::<Vec<_>>(),
    });
    std::fs::write(job.dir.join("take.json"), serde_json::to_vec_pretty(&meta)?)?;
    Ok(())
}
