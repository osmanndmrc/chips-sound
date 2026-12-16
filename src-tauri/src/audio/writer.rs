//! Per-device writer thread: drains the device's ring buffer and writes each
//! armed channel to its own 32-bit float WAV at the device's native rate.
//! These raw files are aligned and converted afterwards by `post.rs`.

use std::fs::File;
use std::io::BufWriter;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::Duration;

use anyhow::{Context, Result};
use hound::{SampleFormat, WavSpec, WavWriter};

use super::engine::DeviceRuntime;

pub struct TrackSpec {
    pub channel: usize,
    pub name: String,
    pub clean: super::dsp::CleanFlags,
    pub path: PathBuf,
    pub order: usize,
}

pub struct WrittenTrack {
    pub path: PathBuf,
    pub name: String,
    pub clean: super::dsp::CleanFlags,
    pub order: usize,
}

pub struct WriterHandle {
    stop: Arc<AtomicBool>,
    join: JoinHandle<Vec<WrittenTrack>>,
}

impl WriterHandle {
    /// Signal stop, wait for the ring to drain, and return the finished files.
    pub fn finish(self) -> Vec<WrittenTrack> {
        self.stop.store(true, Ordering::SeqCst);
        self.join.join().unwrap_or_default()
    }
}

pub fn spawn(rt: Arc<DeviceRuntime>, mut consumer: rtrb::Consumer<f32>, tracks: Vec<TrackSpec>) -> Result<WriterHandle> {
    let spec = WavSpec {
        channels: 1,
        sample_rate: rt.sample_rate,
        bits_per_sample: 32,
        sample_format: SampleFormat::Float,
    };
    let mut writers: Vec<(usize, WavWriter<BufWriter<File>>)> = Vec::new();
    for t in &tracks {
        let w = WavWriter::create(&t.path, spec).with_context(|| format!("Cannot create file: {}", t.path.display()))?;
        writers.push((t.channel, w));
    }
    let stop = Arc::new(AtomicBool::new(false));
    let stop2 = stop.clone();
    let ch = rt.channels;

    let join = thread::Builder::new()
        .name(format!("chips-writer-{}", rt.id))
        .spawn(move || {
            loop {
                let avail = consumer.slots() / ch * ch;
                if avail > 0 {
                    if let Ok(chunk) = consumer.read_chunk(avail) {
                        let (a, b) = chunk.as_slices();
                        // Chunks are always whole frames, so the channel index
                        // restarts at 0 at the start of each slice pair.
                        let mut i = 0usize;
                        for s in a.iter().chain(b.iter()) {
                            let c = i % ch;
                            for (wc, w) in writers.iter_mut() {
                                if *wc == c {
                                    let _ = w.write_sample(*s);
                                }
                            }
                            i += 1;
                        }
                        chunk.commit_all();
                    }
                    continue;
                }
                // The producer is dropped before stop is signalled, so an empty
                // ring after stop means everything captured is on disk.
                if stop2.load(Ordering::SeqCst) && consumer.is_empty() {
                    break;
                }
                thread::sleep(Duration::from_millis(10));
            }
            for (_, w) in writers {
                let _ = w.finalize();
            }
            tracks.into_iter().map(|t| WrittenTrack { path: t.path, name: t.name, clean: t.clean, order: t.order }).collect()
        })?;
    Ok(WriterHandle { stop, join })
}
