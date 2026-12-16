mod audio;

use audio::engine::{disk_free, Engine};
use audio::types::{DeviceConfig, DeviceInfo, EngineError, MonitorArgs, MonitorStarted, StartArgs, TakeStarted};
use audio::playback::{Loaded, Player, Src, TakeInfo, TrackMix};
use tauri::{Manager, State};

type Res<T> = Result<T, String>;

fn err(e: anyhow::Error) -> String {
    format!("{e:#}")
}

#[tauri::command]
fn list_devices() -> Vec<DeviceInfo> {
    audio::devices::list_devices()
}

#[tauri::command]
fn configure(engine: State<'_, Engine>, devices: Vec<DeviceConfig>) -> Res<Vec<EngineError>> {
    engine.configure(devices).map_err(err)
}

#[tauri::command]
fn start_take(engine: State<'_, Engine>, args: StartArgs) -> Res<TakeStarted> {
    engine.start_take(args).map_err(err)
}

#[tauri::command]
fn stop_take(engine: State<'_, Engine>) -> Res<()> {
    engine.stop_take().map_err(err)
}

#[tauri::command]
fn add_marker(engine: State<'_, Engine>, label: Option<String>) -> Res<f64> {
    engine.add_marker(label).map_err(err)
}

#[tauri::command]
fn set_monitor(engine: State<'_, Engine>, args: Option<MonitorArgs>) -> Res<Option<MonitorStarted>> {
    engine.set_monitor(args).map_err(err)
}

#[tauri::command]
async fn list_takes(output_dir: String) -> Vec<TakeInfo> {
    audio::playback::list_takes(&output_dir)
}

#[tauri::command]
async fn track_peaks(src: Src) -> Res<Vec<f32>> {
    audio::playback::peaks(&src).map_err(err)
}

#[tauri::command]
async fn player_load(player: State<'_, Player>, sources: Vec<Src>) -> Res<Loaded> {
    player.load(sources).map_err(err)
}

#[tauri::command]
fn player_play(player: State<'_, Player>, on: bool) -> Res<()> {
    player.play(on).map_err(err)
}

#[tauri::command]
fn player_seek(player: State<'_, Player>, secs: f64) -> Res<()> {
    player.seek(secs).map_err(err)
}

#[tauri::command]
fn player_mix(player: State<'_, Player>, mix: Vec<TrackMix>) -> Res<()> {
    player.mix(mix).map_err(err)
}

#[tauri::command]
fn player_unload(player: State<'_, Player>) -> Res<()> {
    player.unload().map_err(err)
}

#[tauri::command]
fn disk_free_bytes(path: String) -> u64 {
    disk_free(&path)
}

#[tauri::command]
fn default_output_dir() -> String {
    let Some(base) = dirs::audio_dir().or_else(dirs::home_dir) else {
        return "~/Music/Chips Sound".into();
    };
    let dir = base.join("Chips Sound");
    // Before the rename the app recorded into Music/chips-sound. Move it once so
    // old takes show up under Listen; leave it alone if both exist.
    let legacy = base.join("chips-sound");
    if legacy.is_dir() && !dir.exists() {
        let _ = std::fs::rename(&legacy, &dir);
    }
    dir.display().to_string()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let engine = Engine::new(app.handle().clone());
            app.manage(engine);
            app.manage(Player::new(app.handle().clone()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_devices,
            configure,
            start_take,
            stop_take,
            add_marker,
            set_monitor,
            list_takes,
            track_peaks,
            player_load,
            player_play,
            player_seek,
            player_mix,
            player_unload,
            disk_free_bytes,
            default_output_dir
        ])
        .run(tauri::generate_context!())
        .expect("error while running Chips Sound");
}
