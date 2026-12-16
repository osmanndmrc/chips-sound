import type {
  AudioEngine,
  DeviceConfig,
  DeviceInfo,
  EngineEvents,
  LevelSample,
  Src,
  StartArgs,
  TakeInfo,
  UpdateInfo,
} from "./types";
import { tx } from "./i18n";

type Listeners = { [K in keyof EngineEvents]: EngineEvents[K][] };

function emptyListeners(): Listeners {
  return { levels: [], devices: [], takeSaved: [], takeFailed: [], error: [], playback: [] };
}

const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** The real engine: Rust over Tauri IPC. */
async function tauriEngine(): Promise<AudioEngine> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  const dialog = await import("@tauri-apps/plugin-dialog");
  const opener = await import("@tauri-apps/plugin-opener");
  const { getVersion } = await import("@tauri-apps/api/app");
  type Update = import("@tauri-apps/plugin-updater").Update;
  let pending: Update | null = null;
  const ls = emptyListeners();

  const wire = <K extends keyof EngineEvents>(name: string, key: K) =>
    listen(name, (e) => ls[key].forEach((cb) => (cb as (p: unknown) => void)(e.payload)));
  await Promise.all([
    wire("levels", "levels"),
    wire("devices", "devices"),
    wire("take-saved", "takeSaved"),
    wire("take-failed", "takeFailed"),
    wire("engine-error", "error"),
    wire("playback", "playback"),
  ]);

  return {
    demo: false,
    listDevices: () => invoke("list_devices"),
    configure: (devices) => invoke("configure", { devices }),
    startTake: (args) => invoke("start_take", { args }),
    stopTake: () => invoke("stop_take"),
    addMarker: (label) => invoke("add_marker", { label: label ?? null }),
    setMonitor: (args) => invoke("set_monitor", { args }),
    listTakes: (outputDir) => invoke("list_takes", { outputDir }),
    trackPeaks: (src) => invoke("track_peaks", { src }),
    playerLoad: (sources) => invoke("player_load", { sources }),
    playerPlay: (on) => invoke("player_play", { on }),
    playerSeek: (secs) => invoke("player_seek", { secs }),
    playerMix: (mix) => invoke("player_mix", { mix }),
    playerUnload: () => invoke("player_unload"),
    diskFreeBytes: (path) => invoke("disk_free_bytes", { path }),
    defaultOutputDir: () => invoke("default_output_dir"),
    async chooseFolder(current) {
      const picked = await dialog.open({ directory: true, defaultPath: current, title: tx("settings.folder") });
      return typeof picked === "string" ? picked : null;
    },
    reveal: (path) => opener.revealItemInDir(path),
    openUrl: (url) => opener.openUrl(url),
    appVersion: () => getVersion(),
    async checkUpdate(): Promise<UpdateInfo | null> {
      const { check } = await import("@tauri-apps/plugin-updater");
      pending = await check();
      return pending ? { version: pending.version, notes: pending.body ?? "", date: pending.date ?? null } : null;
    },
    async installUpdate(onProgress) {
      if (!pending) throw new Error("no update");
      let total = 0, got = 0;
      await pending.downloadAndInstall((e) => {
        if (e.event === "Started") total = e.data.contentLength ?? 0;
        else if (e.event === "Progress") {
          got += e.data.chunkLength;
          onProgress(total ? got / total : null);
        } else if (e.event === "Finished") onProgress(1);
      });
    },
    async relaunch() {
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    },
    on(event, cb) {
      ls[event].push(cb);
    },
  };
}

/**
 * Browser-only stand-in so the interface can be designed and tested without the
 * Rust side. Device names mirror a typical setup and are synthetic.
 */
function demoEngine(): AudioEngine {
  const ls = emptyListeners();
  const devices: DeviceInfo[] = [
    { id: "DJI MIC MINI#1", name: "DJI MIC MINI", occurrence: 1, kind: "usb", channels: 2, sampleRate: 48000, isDefault: false },
    { id: "DJI MIC MINI#2", name: "DJI MIC MINI", occurrence: 2, kind: "usb", channels: 2, sampleRate: 48000, isDefault: false },
    { id: "MacBook Pro Microphone#1", name: "MacBook Pro Microphone", occurrence: 1, kind: "builtin", channels: 1, sampleRate: 48000, isDefault: true },
    { id: "AirPods Pro#1", name: "AirPods Pro", occurrence: 1, kind: "bluetooth", channels: 1, sampleRate: 24000, isDefault: false },
    { id: "Microsoft Teams Audio#1", name: "Microsoft Teams Audio", occurrence: 1, kind: "virtual", channels: 2, sampleRate: 48000, isDefault: false },
  ];
  let config: DeviceConfig[] = [];
  let recStart = 0;
  const t0 = performance.now();

  // Each channel talks in turns so the lanes look like a conversation.
  const voice = (key: string, t: number): number => {
    if (key === "DJI MIC MINI#2:1") return -120; // transmitter switched off
    let h = 0;
    for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const phase = (h % 1000) / 1000;
    const turn = Math.sin(t * 0.21 + phase * 6.28) > 0.15;
    const syll = Math.abs(Math.sin(t * 7.3 + phase * 40)) * Math.abs(Math.sin(t * 2.1 + phase * 9));
    const floor = key.startsWith("MacBook") ? -40 : -58;
    if (!turn) return floor + Math.random() * 4;
    const hot = key === "DJI MIC MINI#2:0" ? 8 : 0;
    return Math.min(0, -30 + syll * 24 + hot + Math.random() * 3);
  };

  setInterval(() => {
    const t = (performance.now() - t0) / 1000;
    const levels: LevelSample[] = [];
    for (const d of config) {
      if (!d.enabled) continue;
      const info = devices.find((x) => x.id === d.id);
      if (!info) continue;
      for (let i = 0; i < info.channels; i++) {
        const key = `${d.id}:${i}`;
        const gain = d.channels.find((c) => c.index === i)?.gainDb ?? 0;
        const base = voice(key, t);
        const peak = base <= -119 ? -120 : Math.min(0, base + gain);
        levels.push({ key, peakDb: peak, rmsDb: peak - 9 });
      }
    }
    const recording = recStart > 0;
    ls.levels.forEach((cb) =>
      cb({ levels, recording, elapsedMs: recording ? performance.now() - recStart : 0, overruns: 0, mirrored: [] }),
    );
  }, 33);

  return {
    demo: true,
    listDevices: async () => devices,
    configure: async (d) => {
      config = d;
      return [];
    },
    startTake: async (args: StartArgs) => {
      recStart = performance.now();
      const tracks = config.reduce((n, d) => n + (d.enabled ? d.channels.filter((c) => c.armed).length : 0), 0);
      return { dir: `${args.outputDir}/${args.session}/S${pad(args.scene)}-T${pad(args.take)}`, tracks };
    },
    stopTake: async () => {
      const secs = (performance.now() - recStart) / 1000;
      recStart = 0;
      setTimeout(
        () =>
          ls.takeSaved.forEach((cb) =>
            cb({ dir: "~/Music/Chips Sound/demo", files: ["demo.wav"], durationSecs: secs, warnings: [] }),
          ),
        700,
      );
    },
    addMarker: async () => {
      return (performance.now() - recStart) / 1000;
    },
    setMonitor: async (args) => (args ? { output: tx("demo.output"), speakers: false } : null),
    ...demoPlayer(ls),
    diskFreeBytes: async () => 212e9,
    defaultOutputDir: async () => "~/Music/Chips Sound",
    chooseFolder: async () => null,
    reveal: async () => {},
    openUrl: async (url) => { window.open(url, "_blank", "noopener"); },
    appVersion: async () => __APP_VERSION__,
    checkUpdate: async () => {
      await new Promise((r) => setTimeout(r, 900));
      return null;
    },
    installUpdate: async () => {},
    relaunch: async () => location.reload(),
    on(event, cb) {
      ls[event].push(cb);
    },
  };
}

/** Synthetic takes and a clock-driven "player" for the browser demo. */
function demoPlayer(ls: Listeners) {
  const mk = (take: number, mins: number, names: string[], clean: boolean, ago: number): TakeInfo => ({
    dir: `~/Music/Chips Sound/${tx("demo.session")}/S03-T${pad(take)}`,
    session: tx("demo.session"),
    scene: 3,
    take,
    recordedAt: new Date(Date.now() - ago * 60000).toISOString(),
    durationSecs: mins * 60 + 17,
    sampleRate: 48000,
    tracks: names.map((name, i) => ({
      name,
      device: i < 2 ? "DJI MIC MINI" : "MacBook Pro Microphone",
      raw: { path: `demo:${take}:${i}:raw`, channel: 0 },
      clean: clean ? { path: `demo:${take}:${i}:clean`, channel: 0 } : null,
    })),
    markers: [{ secs: 62, label: tx("marker.label", { n: 1 }) }, { secs: mins * 60 * 0.6, label: tx("marker.label", { n: 2 }) }],
  });
  const sp = (n: number) => tx("names.speaker", { n });
  const room = tx("names.room");
  const takes = [
    mk(7, 42, [sp(1), sp(2), room], true, 12),
    mk(6, 3, [sp(1), sp(2), room], true, 70),
    mk(5, 11, [sp(1), sp(2)], false, 95),
  ];
  let dur = 0, pos = 0, playing = false, last = 0;
  setInterval(() => {
    const now = performance.now();
    if (playing) {
      pos = Math.min(dur, pos + (now - last) / 1000);
      if (pos >= dur) playing = false;
    }
    last = now;
    if (dur) ls.playback.forEach((cb) => cb({ posSecs: pos, playing }));
  }, 40);
  return {
    listTakes: async () => takes,
    trackPeaks: async (src: Src) => {
      const [, take, track, ver] = src.path.split(":");
      const t = Number(take), k = Number(track);
      return Array.from({ length: 1600 }, (_, i) => {
        const turn = Math.sin(i / (37 + t) + k * 2.1) > 0.1 - (k === 2 ? 2 : 0);
        const v = Math.abs(Math.sin(i * 0.9 + k)) * (0.35 + 0.4 * Math.abs(Math.sin(i / 11)));
        const floor = ver === "clean" ? 0.004 : 0.03;
        return turn ? (ver === "clean" ? Math.min(0.89, v * 1.3) : v) : floor + Math.random() * floor;
      });
    },
    playerLoad: async (sources: Src[]) => {
      const t = takes.find((x) => sources[0]?.path.startsWith(`demo:${x.take}:`));
      dur = t?.durationSecs ?? 60;
      pos = 0;
      playing = false;
      return { durationSecs: dur, output: tx("demo.output") };
    },
    playerPlay: async (on: boolean) => {
      if (on && pos >= dur) pos = 0;
      playing = on;
    },
    playerSeek: async (secs: number) => {
      pos = Math.max(0, Math.min(dur, secs));
    },
    playerMix: async () => {},
    playerUnload: async () => {
      playing = false;
      dur = 0;
    },
  };
}

export function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export async function createEngine(): Promise<AudioEngine> {
  return inTauri ? tauriEngine() : demoEngine();
}
