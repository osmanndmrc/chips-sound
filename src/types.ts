export type DeviceKind = "usb" | "builtin" | "bluetooth" | "virtual" | "other";

export interface DeviceInfo {
  id: string;
  name: string;
  occurrence: number;
  kind: DeviceKind;
  channels: number;
  sampleRate: number;
  isDefault: boolean;
}

export interface CleanFlags {
  denoise: boolean;
  clarify: boolean;
  level: boolean;
  gate: boolean;
}

export interface ChannelConfig {
  index: number;
  armed: boolean;
  gainDb: number;
  name: string;
  clean: CleanFlags;
}

export interface DeviceConfig {
  id: string;
  enabled: boolean;
  channels: ChannelConfig[];
}

export interface Formats {
  perChannel: boolean;
  multichannel: boolean;
  mixdown: boolean;
}

export interface StartArgs {
  outputDir: string;
  session: string;
  scene: number;
  take: number;
  formats: Formats;
  sampleRate: number;
  clean: boolean;
}

export interface MonitorArgs {
  deviceId: string;
  index: number;
  processed: boolean;
}

export interface MonitorStarted {
  output: string;
  speakers: boolean;
}

export interface LevelSample {
  key: string;
  peakDb: number;
  rmsDb: number;
}

export interface LevelsEvent {
  levels: LevelSample[];
  recording: boolean;
  elapsedMs: number;
  overruns: number;
  /** Device ids whose channels all carry the same audio (receiver in mono mode). */
  mirrored: string[];
}

export interface TakeSaved {
  dir: string;
  files: string[];
  durationSecs: number;
  warnings: Warning[];
}

export interface Warning {
  code: string;
  params: Record<string, string>;
  message: string;
}

export interface UpdateInfo {
  version: string;
  notes: string;
  date: string | null;
}

export interface EngineError {
  deviceId: string | null;
  code?: string | null;
  message: string;
}

export interface Src {
  path: string;
  channel: number;
}

export interface TrackInfo {
  name: string;
  device: string;
  raw: Src | null;
  clean: Src | null;
}

export interface TakeInfo {
  dir: string;
  session: string;
  scene: number;
  take: number;
  recordedAt: string;
  durationSecs: number;
  sampleRate: number;
  tracks: TrackInfo[];
  markers: { secs: number; label: string }[];
}

export interface TrackMix {
  mute: boolean;
  solo: boolean;
  gainDb: number;
}

export interface PlaybackEvent {
  posSecs: number;
  playing: boolean;
}

export interface EngineEvents {
  playback: (e: PlaybackEvent) => void;
  levels: (e: LevelsEvent) => void;
  devices: (d: DeviceInfo[]) => void;
  takeSaved: (t: TakeSaved) => void;
  takeFailed: (e: EngineError) => void;
  error: (e: EngineError) => void;
}

export interface AudioEngine {
  readonly demo: boolean;
  listDevices(): Promise<DeviceInfo[]>;
  configure(devices: DeviceConfig[]): Promise<EngineError[]>;
  startTake(args: StartArgs): Promise<{ dir: string; tracks: number }>;
  stopTake(): Promise<void>;
  addMarker(label?: string): Promise<number>;
  setMonitor(args: MonitorArgs | null): Promise<MonitorStarted | null>;
  listTakes(outputDir: string): Promise<TakeInfo[]>;
  trackPeaks(src: Src): Promise<number[]>;
  playerLoad(sources: Src[]): Promise<{ durationSecs: number; output: string }>;
  playerPlay(on: boolean): Promise<void>;
  playerSeek(secs: number): Promise<void>;
  playerMix(mix: TrackMix[]): Promise<void>;
  playerUnload(): Promise<void>;
  diskFreeBytes(path: string): Promise<number>;
  defaultOutputDir(): Promise<string>;
  chooseFolder(current: string): Promise<string | null>;
  reveal(path: string): Promise<void>;
  openUrl(url: string): Promise<void>;
  appVersion(): Promise<string>;
  checkUpdate(): Promise<UpdateInfo | null>;
  /** Downloads and installs the update found by the last check; progress is 0..1 or null when the size is unknown. */
  installUpdate(onProgress: (p: number | null) => void): Promise<void>;
  relaunch(): Promise<void>;
  on<K extends keyof EngineEvents>(event: K, cb: EngineEvents[K]): void;
}
