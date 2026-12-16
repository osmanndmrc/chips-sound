use serde::{Deserialize, Serialize};

pub use super::dsp::CleanFlags;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DeviceKind {
    Usb,
    Builtin,
    Bluetooth,
    Virtual,
    Other,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    /// Name plus occurrence index, e.g. "DJI MIC MINI#1". Two identical receivers
    /// report the same name, so the index tells them apart within a session.
    pub id: String,
    pub name: String,
    pub occurrence: usize,
    pub kind: DeviceKind,
    pub channels: u16,
    pub sample_rate: u32,
    pub is_default: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelConfig {
    pub index: usize,
    pub armed: bool,
    pub gain_db: f32,
    pub name: String,
    #[serde(default)]
    pub clean: CleanFlags,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceConfig {
    pub id: String,
    pub enabled: bool,
    pub channels: Vec<ChannelConfig>,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Formats {
    pub per_channel: bool,
    pub multichannel: bool,
    pub mixdown: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartArgs {
    pub output_dir: String,
    pub session: String,
    pub scene: u32,
    pub take: u32,
    pub formats: Formats,
    pub sample_rate: u32,
    /// Write `_clean.wav` copies (and build multitrack/mix from them).
    #[serde(default)]
    pub clean: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TakeStarted {
    pub dir: String,
    pub tracks: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LevelSample {
    /// "<deviceId>:<channelIndex>"
    pub key: String,
    pub peak_db: f32,
    pub rms_db: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LevelsEvent {
    pub levels: Vec<LevelSample>,
    pub recording: bool,
    pub elapsed_ms: u64,
    /// Ring-buffer overruns since the take started (dropped audio). Must stay 0.
    pub overruns: u64,
    /// Multichannel devices whose channels carry identical audio, e.g. a
    /// wireless receiver in mono/merged mode that mixes both transmitters.
    pub mirrored: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TakeSaved {
    pub dir: String,
    pub files: Vec<String>,
    pub duration_secs: f64,
    pub warnings: Vec<Warning>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorArgs {
    pub device_id: String,
    pub index: usize,
    /// Hear the live cleanup chain instead of the raw input.
    pub processed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorStarted {
    pub output: String,
    /// True when the output is the built-in speakers: open mics will feed back.
    pub speakers: bool,
}

/// A post-take warning: the UI translates `code` with `params`; `message` is the English fallback.
#[derive(Serialize, Clone, Debug)]
pub struct Warning {
    pub code: &'static str,
    pub params: std::collections::BTreeMap<&'static str, String>,
    pub message: String,
}

impl Warning {
    pub fn new(code: &'static str, params: &[(&'static str, String)], message: String) -> Self {
        Self { code, params: params.iter().cloned().collect(), message }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineError {
    pub device_id: Option<String>,
    /// Set when the UI has its own translated text for this error.
    pub code: Option<&'static str>,
    pub message: String,
}

pub fn channel_key(device_id: &str, index: usize) -> String {
    format!("{device_id}:{index}")
}

pub fn db_to_gain(db: f32) -> f32 {
    10f32.powf(db / 20.0)
}

pub fn amp_to_db(a: f32) -> f32 {
    if a <= 1e-9 {
        -120.0
    } else {
        20.0 * a.log10()
    }
}
