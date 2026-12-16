use std::collections::HashMap;

use cpal::traits::{DeviceTrait, HostTrait};

use super::types::{DeviceInfo, DeviceKind};

/// Guess the transport from the CoreAudio device name. cpal does not expose
/// kAudioDevicePropertyTransportType; names are reliable enough for the UI hint.
pub fn classify(name: &str) -> DeviceKind {
    let n = name.to_lowercase();
    let has = |s: &str| n.contains(s);
    if has("airpods") || has("bluetooth") || has("hands-free") || has("beats") || has("buds") {
        DeviceKind::Bluetooth
    } else if has("macbook") || has("built-in") || has("dahili") || has("imac") || has("studio display") {
        DeviceKind::Builtin
    } else if has("blackhole") || has("loopback") || has("teams") || has("zoomaudio") || has("aggregate")
        || has("soundflower") || has("virtual") || has("obs")
    {
        DeviceKind::Virtual
    } else if has("iphone") || has("continuity") {
        DeviceKind::Other
    } else {
        DeviceKind::Usb
    }
}

/// All input devices with their native channel count and rate.
pub fn list_devices() -> Vec<DeviceInfo> {
    let host = cpal::default_host();
    let default_name = host.default_input_device().and_then(|d| d.name().ok());
    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut out = Vec::new();
    let Ok(devices) = host.input_devices() else {
        return out;
    };
    for device in devices {
        let Ok(name) = device.name() else { continue };
        let Ok(config) = device.default_input_config() else { continue };
        if config.channels() == 0 {
            continue;
        }
        let occ = {
            let e = seen.entry(name.clone()).or_insert(0);
            *e += 1;
            *e
        };
        out.push(DeviceInfo {
            id: format!("{name}#{occ}"),
            is_default: occ == 1 && default_name.as_deref() == Some(name.as_str()),
            kind: classify(&name),
            name,
            occurrence: occ,
            channels: config.channels(),
            sample_rate: config.sample_rate().0,
        });
    }
    out
}

/// Re-find a cpal device by our id (name + occurrence).
pub fn open_device(id: &str) -> Option<cpal::Device> {
    let (name, occ) = id.rsplit_once('#')?;
    let occ: usize = occ.parse().ok()?;
    let host = cpal::default_host();
    host.input_devices()
        .ok()?
        .filter(|d| d.name().map(|n| n == name).unwrap_or(false))
        .nth(occ.saturating_sub(1))
}

#[cfg(test)]
mod tests {
    /// Prints the machine's input devices: `cargo test list -- --nocapture`.
    #[test]
    fn list() {
        for d in super::list_devices() {
            println!("{:<40} {:?} {} ch @ {} Hz", d.id, d.kind, d.channels, d.sample_rate);
        }
    }
}

#[cfg(test)]
mod probe {
    use cpal::traits::{DeviceTrait, StreamTrait};
    use std::sync::{Arc, Mutex};

    /// Captures 3 s from the first DJI receiver and compares its two channels:
    /// `cargo test --lib probe_dji -- --nocapture --ignored`.
    #[test]
    #[ignore]
    fn probe_dji() {
        let id = super::list_devices().into_iter().find(|d| d.name.contains("DJI")).expect("no DJI").id;
        let dev = super::open_device(&id).unwrap();
        let cfg: cpal::StreamConfig = dev.default_input_config().unwrap().config();
        let ch = cfg.channels as usize;
        let buf = Arc::new(Mutex::new(Vec::<f32>::new()));
        let b2 = buf.clone();
        let s = dev
            .build_input_stream(&cfg, move |d: &[f32], _| b2.lock().unwrap().extend_from_slice(d), |e| eprintln!("{e}"), None)
            .unwrap();
        s.play().unwrap();
        std::thread::sleep(std::time::Duration::from_secs(3));
        drop(s);
        let v = buf.lock().unwrap();
        let (mut l, mut r, mut lr, mut diff) = (0f64, 0f64, 0f64, 0f64);
        for f in v.chunks_exact(ch) {
            let (a, b) = (f[0] as f64, f[1] as f64);
            l += a * a; r += b * b; lr += a * b; diff += (a - b).powi(2);
        }
        let n = (v.len() / ch) as f64;
        let db = |x: f64| 10.0 * (x / n + 1e-20).log10();
        println!("frames {n}  L {:.1} dB  R {:.1} dB  L-R {:.1} dB  corr {:.3}", db(l), db(r), db(diff), lr / (l.sqrt() * r.sqrt() + 1e-20));
    }
}
