import { createEngine, pad } from "./engine";
import { detectLang, lang, locales, setLang, t, ta, tx } from "./i18n";
import papershipSvg from "../public/brand/papership-logo.svg?raw";

const REPO = "https://github.com/osmanndmrc/chips-sound";
const LINKS = {
  author: "https://osmandemirci.com.tr",
  studio: "https://www.papership.digital",
  github: "https://github.com/osmanndmrc",
  repo: REPO,
  issues: `${REPO}/issues`,
  translate: `${REPO}/blob/main/CONTRIBUTING.md#translating`,
  license: `${REPO}/blob/main/LICENSE`,
  site: "https://chips.papership.digital",
};
// The wordmark's lavender follows the theme's text colour; the pink mark stays.
const PAPERSHIP_LOGO = papershipSvg.replace(/#D5C7FF/gi, "currentColor").replace("<svg ", '<svg role="img" aria-label="PaperShip Digital" ');
import type { AudioEngine, CleanFlags, DeviceConfig, DeviceInfo, Formats, LevelsEvent, PlaybackEvent, Src, TakeInfo, TrackMix, UpdateInfo, Warning } from "./types";

/* ───────── constants ───────── */

const PALETTE = ["#e3cf4f", "#3fb6c9", "#5fb35a", "#c4569f", "#5b7fe0", "#ecebe6", "#9a7fe0", "#7fc9a8"];
const METER_CELLS = 24;
const METER_FLOOR = -48; // dB at the left edge; 2 dB per cell
const HOT_DB = -9;
const CLIP_DB = -0.5;
const HISTORY = 900; // 30 s at 30 Hz
const SILENT_DB = -90;
const SILENT_MS = 2500;
const PREFS_KEY = "chips-sound:prefs:v1";

/* ───────── persisted preferences ───────── */

interface ChannelPrefs { armed: boolean; gainDb: number; name: string; color: string; clean: CleanFlags }
interface DevicePrefs { enabled: boolean; channels: Record<number, ChannelPrefs> }
interface Prefs {
  devices: Record<string, DevicePrefs>;
  session: string;
  scene: number;
  take: number;
  outputDir: string;
  formats: Formats;
  sampleRate: number;
  colorCursor: number;
  cleanCopies: boolean;
  lang: string; // "" = follow the system
  theme: "dark" | "light" | "system";
  autoUpdate: boolean;
}

function loadPrefs(): Prefs {
  const base: Prefs = {
    devices: {},
    session: "",
    scene: 1,
    take: 1,
    outputDir: "",
    formats: { perChannel: true, multichannel: true, mixdown: true },
    sampleRate: 48000,
    colorCursor: 0,
    cleanCopies: true,
    lang: "",
    theme: "dark",
    autoUpdate: true,
  };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? { ...base, ...JSON.parse(raw) } : base;
  } catch {
    return base;
  }
}

/* ───────── runtime state ───────── */

interface Live {
  peak: number;
  rms: number;
  hold: number;
  holdAt: number;
  clips: number;
  lastSound: number;
  history: Float32Array;
}

const state = {
  engine: null as AudioEngine | null,
  devices: [] as DeviceInfo[],
  prefs: loadPrefs(),
  recording: false,
  elapsedMs: 0,
  saving: 0,
  diskFree: 0,
  live: new Map<string, Live>(),
  head: 0, // history write index
  tick: 0, // level ticks since boot (30 Hz)
  marks: [] as number[], // ticks at which a marker was placed this take
  status: null as null | { html: string; action?: { label: string; run: () => void } },
  notice: null as null | { kind: "ok" | "warn" | "err"; html: string; action?: { label: string; run: () => void } },
  overruns: 0,
  silentSince: 0,
  mirrored: new Set<string>(),
  monitor: null as null | { key: string; processed: boolean; output: string },
  view: "record" as "record" | "play" | "settings",
  version: "",
  update: { phase: "idle" } as UpdateState,
  resetArmed: false,
  takes: [] as TakeInfo[],
  takesLoading: false,
  player: null as null | {
    take: TakeInfo;
    version: "raw" | "clean";
    duration: number;
    pos: number;
    playing: boolean;
    mix: TrackMix[];
    peaks: (number[] | null)[];
    output: string;
  },
};

type UpdateState =
  | { phase: "idle" | "checking" | "current" | "ready" | "demo" }
  | { phase: "available"; info: UpdateInfo }
  | { phase: "downloading"; info: UpdateInfo; progress: number | null }
  | { phase: "error"; message: string };

const app = document.getElementById("app")!;
const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(state.prefs));

/* ───────── helpers ───────── */

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function sameNameCount(d: DeviceInfo) {
  return state.devices.filter((x) => x.name === d.name).length;
}

/** "DJI MIC MINI" twice becomes "DJI Mic Mini · Receiver A" / "· Receiver B". */
function deviceLabel(d: DeviceInfo): string {
  const pretty = d.name
    .replace(/\bMICROPHONE\b/i, tx("device.micWord"))
    .replace(/\b([A-Z]{3,})\b/g, (w) => (w === "DJI" || w === "USB" ? w : w[0] + w.slice(1).toLowerCase()));
  return sameNameCount(d) > 1 ? `${pretty} · ${tx("device.receiver", { x: String.fromCharCode(64 + d.occurrence) })}` : pretty;
}

function shortLabel(d: DeviceInfo): string {
  if (sameNameCount(d) > 1) return tx("device.receiver", { x: String.fromCharCode(64 + d.occurrence) });
  return deviceLabel(d).replace(new RegExp(` ${tx("device.micWord")}$`), "");
}

function channelSource(d: DeviceInfo, i: number): string {
  if (d.channels === 1) return deviceLabel(d);
  const src = WIRELESS.test(d.name) ? `TX${i + 1}` : tx("device.channel", { n: i + 1 });
  return `${shortLabel(d)} · ${src}`;
}

const kindText = (k: DeviceInfo["kind"]) => tx(`device.kind.${k}`);

const WIRELESS = /dji|rode|wireless|hollyland|saramonic|boya/i;

/** Speaker-oriented defaults; the source line under the name says where it comes from. */
function defaultName(d: DeviceInfo, i: number): string {
  if (WIRELESS.test(d.name)) {
    // Count named wireless channels straight from prefs (channels() would recurse here).
    let n = 1;
    for (const [id, dp] of Object.entries(state.prefs.devices)) {
      if (WIRELESS.test(id)) n += Object.keys(dp.channels).length;
    }
    return tx("names.speaker", { n });
  }
  if (d.kind === "builtin") return tx("names.room");
  if (d.kind === "bluetooth") return tx("names.backup");
  return d.channels === 1 ? shortLabel(d) : `${shortLabel(d)} ${i + 1}`;
}

/** A room mic is meant to hear everyone, so it is never gated by default. */
function defaultClean(d: DeviceInfo): CleanFlags {
  return { denoise: true, clarify: true, level: true, gate: d.kind !== "builtin" };
}

const FX: (keyof CleanFlags)[] = ["denoise", "clarify", "level", "gate"];

function ensurePrefs(d: DeviceInfo): DevicePrefs {
  let p = state.prefs.devices[d.id];
  if (!p) {
    const on = d.kind === "usb" || d.kind === "builtin";
    p = { enabled: on, channels: {} };
    state.prefs.devices[d.id] = p;
  }
  for (let i = 0; i < d.channels; i++) {
    if (!p.channels[i]) {
      const color = PALETTE[state.prefs.colorCursor++ % PALETTE.length];
      p.channels[i] = {
        armed: d.kind !== "virtual",
        gainDb: 0,
        name: defaultName(d, i),
        color,
        clean: defaultClean(d),
      };
    }
    // Prefs saved before cleanup existed.
    p.channels[i].clean ??= defaultClean(d);
  }
  return p;
}

function live(key: string): Live {
  let l = state.live.get(key);
  if (!l) {
    l = { peak: -120, rms: -120, hold: -120, holdAt: 0, clips: 0, lastSound: performance.now() - SILENT_MS, history: new Float32Array(HISTORY).fill(-120) };
    state.live.set(key, l);
  }
  return l;
}

interface ChanRow { d: DeviceInfo; i: number; key: string; p: ChannelPrefs }

function channels(filter: (r: ChanRow, dp: DevicePrefs) => boolean = () => true): ChanRow[] {
  const rows: ChanRow[] = [];
  for (const d of state.devices) {
    const dp = ensurePrefs(d);
    for (let i = 0; i < d.channels; i++) {
      const r = { d, i, key: `${d.id}:${i}`, p: dp.channels[i] };
      if (filter(r, dp)) rows.push(r);
    }
  }
  return rows;
}

const enabledRows = () => channels((_, dp) => dp.enabled);
const armedRows = () => channels((r, dp) => dp.enabled && r.p.armed);

function fmtTime(ms: number) {
  const s = Math.floor(ms / 1000);
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

function bytesPerSecond(): number {
  const rows = armedRows();
  const sr = state.prefs.sampleRate;
  const f = state.prefs.formats;
  let bps = 0;
  for (const r of rows) bps += r.d.sampleRate * 4 + sr * 3; // raw capture + aligned track
  if (f.multichannel) bps += sr * 3 * rows.length;
  if (f.mixdown) bps += sr * 6;
  return bps;
}

function fmtBudget(): { text: string; low: boolean } {
  const bps = bytesPerSecond();
  if (!bps || !state.diskFree) return { text: "—", low: false };
  const secs = state.diskFree / bps;
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return { text: h > 99 ? tx("slate.leftMax") : h ? tx("slate.leftHM", { h, m }) : tx("slate.leftM", { m }), low: secs < 1800 };
}

/* ───────── engine sync ───────── */

let configureTimer = 0;
function pushConfig() {
  clearTimeout(configureTimer);
  configureTimer = window.setTimeout(async () => {
    const cfg: DeviceConfig[] = state.devices.map((d) => {
      const dp = ensurePrefs(d);
      return {
        id: d.id,
        enabled: dp.enabled,
        channels: Array.from({ length: d.channels }, (_, i) => ({
          index: i,
          armed: dp.channels[i].armed,
          gainDb: dp.channels[i].gainDb,
          name: dp.channels[i].name,
          clean: dp.channels[i].clean,
        })),
      };
    });
    try {
      const errors = (await state.engine?.configure(cfg)) ?? [];
      if (errors.length) {
        const e = errors[0];
        const d = state.devices.find((x) => x.id === e.deviceId);
        showNotice("warn", `${d ? `<b>${esc(deviceLabel(d))}</b>: ` : ""}${backendText(e)}`);
      }
    } catch (e) {
      showNotice("err", esc(String(e)));
    }
  }, 60);
}

async function refreshDisk() {
  if (!state.engine) return;
  state.diskFree = await state.engine.diskFreeBytes(state.prefs.outputDir);
  updateBudget();
}

/* ───────── actions ───────── */

async function toggleRecord() {
  const eng = state.engine;
  if (!eng) return;
  if (state.recording) {
    try {
      await eng.stopTake();
    } catch (e) {
      showNotice("err", t("notice.stopFailed", { err: String(e) }));
    }
    state.recording = false;
    state.saving++;
    state.prefs.take++;
    savePrefs();
    showNotice("ok", t("notice.saving", { take: `S${pad(state.prefs.scene)}-T${pad(state.prefs.take - 1)}` }));
    render();
    return;
  }
  if (!armedRows().length) {
    showNotice("warn", t("notice.noArmed"));
    return;
  }
  const p = state.prefs;
  try {
    await eng.startTake({
      outputDir: p.outputDir,
      session: p.session.trim() || tx("slate.sessionFallback"),
      scene: p.scene,
      take: p.take,
      formats: p.formats,
      sampleRate: p.sampleRate,
      clean: p.cleanCopies,
    });
  } catch (e) {
    showNotice("err", t("notice.startFailed", { err: String(e) }));
    return;
  }
  state.recording = true;
  state.elapsedMs = 0;
  state.overruns = 0;
  for (const l of state.live.values()) l.clips = 0;
  state.marks = [];
  clearNotice();
  render();
  clap();
}

async function marker() {
  if (!state.recording || !state.engine) return;
  try {
    const at = await state.engine.addMarker(tx("marker.label", { n: state.marks.length + 1 }));
    state.marks.push(state.tick);
    clap();
    const label = document.getElementById("clock-label");
    if (label) label.textContent = tx("slate.liveLast", { n: state.marks.length, time: fmtTime(at * 1000) });
  } catch (e) {
    showNotice("err", esc(String(e)));
  }
}

function clap() {
  const s = app.querySelector<HTMLElement>(".sticks");
  if (!s) return;
  s.classList.remove("snap");
  void s.offsetWidth;
  s.classList.add("snap");
}

/** Confirmations go to the footer status line (no reflow mid-take); warnings and errors float over the lanes. */
function showNotice(kind: "ok" | "warn" | "err", html: string, action?: { label: string; run: () => void }) {
  if (kind === "ok") {
    state.status = { html, action };
    renderStatus();
    return;
  }
  state.notice = { kind, html, action };
  renderNotice();
}

function renderStatus() {
  const el = document.getElementById("status");
  if (!el) return;
  const st = state.status;
  el.innerHTML = st
    ? `${st.html}${st.action ? ` · <button class="link" data-act="status-action">${esc(st.action.label)}</button>` : ""}`
    : "";
}
function clearNotice() {
  state.notice = null;
  renderNotice();
}

/* ───────── icons (one stroke family, 1.6px) ───────── */

const icon = {
  refresh: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9"/><path d="M13.5 2.5v3h-3"/></svg>`,
  flag: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 14V2.5"/><path d="M3.5 3h8l-1.8 3 1.8 3h-8"/></svg>`,
  folder: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true" width="14" height="14"><path d="M2 4.5h4l1.3 1.5H14V12.5H2z"/></svg>`,
  phones: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" width="16" height="16"><path d="M2.5 11V8a5.5 5.5 0 0 1 11 0v3"/><path d="M2.5 10h2v4h-1a1 1 0 0 1-1-1zM13.5 10h-2v4h1a1 1 0 0 0 1-1z"/></svg>`,
  close: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true" width="14" height="14"><path d="M4 4l8 8M12 4l-8 8"/></svg>`,
};

/* ───────── render: structure ───────── */

function render() {
  const p = state.prefs;
  const armed = armedRows();
  const enabled = enabledRows();
  app.classList.toggle("recording", state.recording);
  app.setAttribute("aria-busy", "false");

  const stripes = (armed.length ? armed : enabled).slice(0, 12);
  const budget = fmtBudget();

  app.innerHTML = `
  <header class="slate">
    <div class="sticks" data-tauri-drag-region>
      <div class="hinge" data-tauri-drag-region></div>
      <div class="stripes" data-tauri-drag-region>
        ${stripes.map((r) => `<i class="${armed.length ? "" : "idle"}" style="--k:${ink(r.p.color)}"></i>`).join("") || `<i class="idle" style="--k:var(--chalk)"></i>`}
      </div>
    </div>
    <div class="fields" data-tauri-drag-region>
      <label class="field">
        <span class="cond">${t("slate.session")}</span>
        <input class="val" id="session" style="width:${sessionWidth(p.session)}" value="${esc(p.session)}" maxlength="40" spellcheck="false" ${state.recording ? "disabled" : ""} />
      </label>
      <div class="field">
        <span class="cond" id="scene-l">${t("slate.scene")}</span>
        <div class="val" role="group" aria-labelledby="scene-l">
          <button class="step" data-act="scene-" aria-label="${ta("slate.sceneDec")}" ${state.recording || p.scene <= 1 ? "disabled" : ""}>−</button>
          <span>${pad(p.scene)}</span>
          <button class="step" data-act="scene+" aria-label="${ta("slate.sceneInc")}" ${state.recording ? "disabled" : ""}>+</button>
        </div>
      </div>
      <div class="field">
        <span class="cond" id="take-l">${t("slate.take")}</span>
        <div class="val" role="group" aria-labelledby="take-l">
          <button class="step" data-act="take-" aria-label="${ta("slate.takeDec")}" ${state.recording || p.take <= 1 ? "disabled" : ""}>−</button>
          <span>${pad(p.take)}</span>
          <button class="step" data-act="take+" aria-label="${ta("slate.takeInc")}" ${state.recording ? "disabled" : ""}>+</button>
        </div>
      </div>
      <div class="field time ${state.recording ? "live" : ""}">
        <span class="cond" id="clock-label">${state.recording ? (state.marks.length ? t("slate.liveMarks", { n: state.marks.length }) : t("slate.live")) : t("slate.duration")}</span>
        <span class="val" id="clock" role="timer">${fmtTime(state.elapsedMs)}</span>
      </div>
      <div class="budget ${budget.low ? "low" : ""}" id="budget">
        <span class="budget-meta">${t("slate.ready", { rate: p.sampleRate / 1000, n: armed.length })}</span>
        <b>${budget.text}</b>
      </div>
      <div class="transport">
        <button class="btn" data-act="marker" ${state.recording ? "" : "disabled"} title="${ta("slate.markerTitle")}">${icon.flag}${t("slate.marker")} <kbd>M</kbd></button>
        <button class="rec" data-act="record" aria-pressed="${state.recording}" aria-label="${ta(state.recording ? "slate.recStop" : "slate.recStart")} (${ta("keys.space")})" title="${ta(state.recording ? "slate.stopTitle" : "slate.recTitle")} · ${ta("keys.space")}" ${!state.recording && !armed.length ? "disabled" : ""}><span></span></button>
      </div>
    </div>
  </header>
  <aside class="rail" aria-label="${ta(state.view === "record" ? "rail.ariaInputs" : state.view === "play" ? "rail.ariaTakes" : "rail.ariaSettings")}">
    <div class="tabs" role="tablist" aria-label="${ta("tabs.aria")}">
      ${(["record", "play", "settings"] as const).map((v) => `<button role="tab" data-act="view" data-view="${v}" aria-selected="${state.view === v}">${t(`tabs.${v}`)}</button>`).join("")}
    </div>
    ${state.view === "record" ? `
    <div class="rail-head">
      <span class="cond">${t("rail.inputs", { n: state.devices.length })}</span>
      <button class="icon-btn" data-act="rescan" aria-label="${ta("rail.rescan")}" title="${ta("rail.rescanShort")}">${icon.refresh}</button>
    </div>
    ${state.devices.map(renderDevice).join("")}` : state.view === "play" ? renderTakeList() : renderSettingsNav()}
  </aside>
  ${state.view === "record" ? `
  <main class="main" id="lanes" aria-label="${ta("lanes.colChannel")}">
    ${renderLanes(enabled)}
    <canvas class="marks" id="marks" aria-hidden="true"></canvas>
  </main>` : state.view === "play"
    ? `<main class="main player" id="player" aria-label="${ta("tabs.play")}">${renderPlayer()}</main>`
    : `<main class="main settings" id="settings" aria-label="${ta("tabs.settings")}">${renderSettings()}</main>`}
  <div class="notice" id="notice" role="alert" aria-live="assertive"></div>
  <footer class="foot">
    <button class="path" data-act="folder" title="${ta("foot.folderTitle", { path: p.outputDir })}">${icon.folder}<b>${esc(nextTakePath())}</b></button>
    <label><input type="checkbox" data-fmt="perChannel" ${p.formats.perChannel ? "checked" : ""} ${state.recording ? "disabled" : ""}/> ${t("foot.perChannel")}</label>
    <label><input type="checkbox" data-fmt="multichannel" ${p.formats.multichannel ? "checked" : ""} ${state.recording ? "disabled" : ""}/> ${t("foot.multichannel")}</label>
    <label><input type="checkbox" data-fmt="mixdown" ${p.formats.mixdown ? "checked" : ""} ${state.recording ? "disabled" : ""}/> ${t("foot.mixdown")}</label>
    <label title="${ta("foot.cleanCopiesTitle")}"><input type="checkbox" id="clean-copies" ${p.cleanCopies ? "checked" : ""} ${state.recording ? "disabled" : ""}/> ${t("foot.cleanCopies")}</label>
    ${state.monitor ? renderMonitorBar() : ""}
 <select id="rate" aria-label="${ta("foot.rateAria")}" ${state.recording ? "disabled" : ""}>
      ${[44100, 48000, 96000].map((r) => `<option value="${r}" ${r === p.sampleRate ? "selected" : ""}>${r / 1000} kHz</option>`).join("")}
    </select>
    <span class="grow status" id="status" role="status" aria-live="polite"></span>
    ${state.view === "record"
      ? keys([[tx("keys.space"), "keys.record"], ["M", "keys.marker"], ["1–9", "keys.arm"]])
      : state.view === "play"
        ? keys([[tx("keys.space"), "keys.play"], ["← →", "keys.seek"], ["T", "keys.rawClean"], ["1–9", "keys.mute"]])
        : ""}
    ${state.engine?.demo ? `<span class="badge" title="${ta("foot.demoTitle")}">${t("foot.demo")}</span>` : ""}
  </footer>`;

  renderNotice();
  renderStatus();
  bindCanvases();
  bindPlayerCanvases();
}

/** The session field grows with its name (Barlow Condensed runs narrow, so 0.9ch a glyph). */
function sessionWidth(v: string) {
  return `${Math.min(18, Math.max(7.5, v.length * 0.9 + 1))}ch`;
}

function keys(list: [string, string][]): string {
  return `<span class="keys">${list.map(([k, d]) => `<span class="kbd">${esc(k)}</span> ${t(d)}`).join(" · ")}</span>`;
}

/** Engine warnings and errors carry a code when the UI has its own wording. */
function backendText(w: Warning | { code?: string | null; message: string }): string {
  const params = "params" in w ? w.params : undefined;
  return w.code && tx(`backend.${w.code}`) !== `backend.${w.code}` ? t(`backend.${w.code}`, params) : esc(w.message);
}


/* ───────── theme ───────── */

const lightQuery = window.matchMedia("(prefers-color-scheme: light)");
let varCache: Record<string, string> = {};

function applyTheme() {
  const th = state.prefs.theme === "system" ? (lightQuery.matches ? "light" : "dark") : state.prefs.theme;
  document.documentElement.dataset.theme = th;
  varCache = {};
}
lightQuery.addEventListener("change", () => {
  if (state.prefs.theme !== "system") return;
  applyTheme();
  render();
});

function cssVar(name: string): string {
  return (varCache[name] ??= getComputedStyle(document.documentElement).getPropertyValue(name).trim());
}

/** Channel colours are picked for slate; on daylight they are deepened so thin waveforms stay readable. */
function ink(color: string): string {
  if (document.documentElement.dataset.theme !== "light") return color;
  const n = parseInt(color.slice(1), 16);
  const ch = (shift: number) => Math.round(((n >> shift) & 255) * 0.72);
  return `rgb(${ch(16)} ${ch(8)} ${ch(0)})`;
}

/* ───────── settings view ───────── */

const SECTIONS = ["general", "appearance", "language", "updates", "about"] as const;

function renderSettingsNav(): string {
  return `<nav class="set-nav">${SECTIONS.map((sec) =>
    `<button data-act="set-nav" data-sec="${sec}">${t(`settings.${sec}`)}</button>`).join("")}</nav>`;
}

function row(label: string, hint: string, control: string): string {
  return `<div class="set-row"><div class="set-label"><b>${label}</b>${hint ? `<p>${hint}</p>` : ""}</div><div class="set-ctl">${control}</div></div>`;
}

function sw(act: string, on: boolean, label: string, disabled = false): string {
  return `<button class="switch" role="switch" data-act="${act}" aria-checked="${on}" aria-label="${esc(label)}" ${disabled ? "disabled" : ""}></button>`;
}

function link(url: string, text: string): string {
  return `<button class="link ext" data-act="url" data-url="${esc(url)}">${text}</button>`;
}

function renderSettings(): string {
  const p = state.prefs;
  const rec = state.recording;
  const themes = [
    { id: "dark", name: "settings.themeDark", hint: "settings.themeDarkHint" },
    { id: "light", name: "settings.themeLight", hint: "settings.themeLightHint" },
    { id: "system", name: "settings.themeSystem", hint: "settings.themeSystemHint" },
  ] as const;
  const langs = locales();
  const current = p.lang || detectLang();
  return `
  <div class="set-page">
    <section class="set-sec" id="set-general">
      <h2>${t("settings.general")}</h2>
      ${row(t("settings.folder"), t("settings.folderHint"), `
        <code class="set-path" title="${esc(p.outputDir)}">${esc(p.outputDir)}</code>
        <span class="set-btns">
          <button class="btn" data-act="folder" ${rec ? "disabled" : ""}>${t("settings.change")}</button>
          <button class="btn" data-act="reveal-dir">${icon.folder} ${t("notice.reveal")}</button>
        </span>`)}
      ${row(t("settings.rate"), t("settings.rateHint"), `
        <span class="seg" role="radiogroup" aria-label="${ta("settings.rate")}">
          ${[44100, 48000, 96000].map((r) => `<button role="radio" data-act="set-rate" data-rate="${r}" aria-checked="${p.sampleRate === r}" aria-pressed="${p.sampleRate === r}" ${rec ? "disabled" : ""}>${r / 1000} kHz</button>`).join("")}
        </span>`)}
      ${row(t("settings.formats"), "", `
        <span class="set-checks">
          ${(["perChannel", "multichannel", "mixdown"] as const).map((f) =>
            `<label><input type="checkbox" data-fmt="${f}" ${p.formats[f] ? "checked" : ""} ${rec ? "disabled" : ""}/> ${t(`foot.${f}`)}</label>`).join("")}
        </span>`)}
      ${row(t("settings.cleanCopies"), t("settings.cleanCopiesHint"), sw("toggle-clean", p.cleanCopies, tx("settings.cleanCopies"), rec))}
      ${row(t("settings.reset"), t("settings.resetHint"), `
        <button class="btn ${state.resetArmed ? "danger" : ""}" data-act="reset" ${rec ? "disabled" : ""}>${t(state.resetArmed ? "settings.resetConfirm" : "settings.resetBtn")}</button>`)}
    </section>

    <section class="set-sec" id="set-appearance">
      <h2>${t("settings.appearance")}</h2>
      <p class="set-sub">${t("settings.theme")}</p>
      <div class="themes" role="radiogroup" aria-label="${ta("settings.theme")}">
        ${themes.map((th) => `
          <button class="theme-card" role="radio" data-act="theme" data-theme="${th.id}" aria-checked="${p.theme === th.id}">
            <span class="theme-prev ${th.id}" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
            <b>${t(th.name)}</b><small>${t(th.hint)}</small>
          </button>`).join("")}
      </div>
    </section>

    <section class="set-sec" id="set-language">
      <h2>${t("settings.language")}</h2>
      <p class="set-sub">${t("settings.langHint")}</p>
      <div class="langs" role="radiogroup" aria-label="${ta("settings.langTitle")}">
        ${langs.map((l) => `
          <button class="lang" role="radio" data-act="lang" data-code="${esc(l.code)}" aria-checked="${current === l.code}">
            <b>${esc(l.nativeName)}</b>
            <small>${[l.nativeName !== l.name ? esc(l.name) : "", l.coverage < 0.999 ? t("settings.coverage", { pct: Math.floor(l.coverage * 100) }) : "", l.authors.length ? t("settings.by", { names: l.authors.join(", ") }) : ""].filter(Boolean).join(" · ")}</small>
          </button>`).join("")}
      </div>
      <p class="set-foot">${link(LINKS.translate, t("settings.langHelp"))}</p>
    </section>

    <section class="set-sec" id="set-updates">
      <h2>${t("settings.updates")}</h2>
      ${row(t("settings.version", { v: state.version }), renderUpdateStatus(), renderUpdateAction())}
      ${row(t("settings.autoUpdate"), t("settings.autoUpdateHint"), sw("toggle-autoupdate", p.autoUpdate, tx("settings.autoUpdate")))}
    </section>

    <section class="set-sec" id="set-about">
      <h2>${t("settings.about")}</h2>
      <div class="about-head">
        <img src="/brand/app-icon.png" alt="" width="72" height="72" />
        <div><b>${t("app.name")}</b><span>${t("settings.version", { v: state.version })}</span><p>${t("app.tagline")}</p></div>
      </div>
      <dl class="about">
        <dt>${t("settings.madeBy")}</dt><dd>Osman Demirci · ${link(LINKS.author, "osmandemirci.com.tr")}</dd>
        <dt>${t("settings.studio")}</dt><dd><button class="ps-logo" data-act="url" data-url="${LINKS.studio}" title="papership.digital">${PAPERSHIP_LOGO}</button></dd>
        <dt>GitHub</dt><dd>${link(LINKS.github, "@osmanndmrc")}</dd>
        <dt>${t("settings.website")}</dt><dd>${link(LINKS.site, "chips.papership.digital")}</dd>
        <dt>${t("settings.source")}</dt><dd>${link(LINKS.repo, "github.com/osmanndmrc/chips-sound")} · ${link(LINKS.issues, t("settings.issue"))}</dd>
        <dt>${t("settings.license")}</dt><dd>${link(LINKS.license, t("settings.licenseText"))}</dd>
      </dl>
    </section>
  </div>`;
}

function renderUpdateStatus(): string {
  const u = state.update;
  switch (u.phase) {
    case "checking": return t("settings.checking");
    case "current": return t("settings.upToDate");
    case "available":
      return `<span class="upd-new">${t("settings.available", { v: u.info.version })}</span>${u.info.notes ? `<details class="notes"><summary>${t("settings.notes")}</summary><div>${esc(u.info.notes)}</div></details>` : ""}`;
    case "downloading":
      return `<span id="upd-progress">${u.progress == null ? t("settings.downloadingNoPct") : t("settings.downloading", { pct: Math.round(u.progress * 100) })}</span>`;
    case "ready": return `<span class="upd-new">${t("settings.ready")}</span>`;
    case "demo": return t("settings.demoUpdates");
    case "error": return `<span class="upd-err">${esc(u.message)}</span>`;
    default: return "";
  }
}

function renderUpdateAction(): string {
  const u = state.update;
  if (u.phase === "available") return `<button class="btn primary" data-act="update-install">${t("settings.install")}</button>`;
  if (u.phase === "ready") return `<button class="btn primary" data-act="update-restart">${t("settings.restart")}</button>`;
  return `<button class="btn" data-act="update-check" ${u.phase === "checking" || u.phase === "downloading" ? "disabled" : ""}>${t("settings.check")}</button>`;
}

function rerenderSettings() {
  if (state.view !== "settings") return;
  const main = document.getElementById("settings");
  if (!main) return render();
  const top = main.scrollTop;
  render();
  document.getElementById("settings")!.scrollTop = top;
}

async function checkUpdates(manual: boolean) {
  const eng = state.engine;
  if (!eng || state.update.phase === "checking" || state.update.phase === "downloading") return;
  if (eng.demo) {
    state.update = { phase: "demo" };
    return rerenderSettings();
  }
  state.update = { phase: "checking" };
  rerenderSettings();
  try {
    const info = await eng.checkUpdate();
    state.update = info ? { phase: "available", info } : { phase: "current" };
    if (info && !manual) {
      showNotice("ok", t("settings.updateNotice", { v: info.version }), {
        label: tx("settings.updateNoticeAction"),
        run: () => openSettings("updates"),
      });
    }
  } catch (e) {
    state.update = manual ? { phase: "error", message: tx("settings.checkFailed", { err: String(e) }) } : { phase: "idle" };
  }
  rerenderSettings();
}

async function installUpdate() {
  const eng = state.engine;
  const u = state.update;
  if (!eng || u.phase !== "available") return;
  state.update = { phase: "downloading", info: u.info, progress: null };
  rerenderSettings();
  try {
    await eng.installUpdate((progress) => {
      if (state.update.phase !== "downloading") return;
      state.update.progress = progress;
      const el = document.getElementById("upd-progress");
      if (el) el.textContent = progress == null ? tx("settings.downloadingNoPct") : tx("settings.downloading", { pct: Math.round(progress * 100) });
    });
    state.update = { phase: "ready" };
  } catch (e) {
    state.update = { phase: "error", message: tx("settings.installFailed", { err: String(e) }) };
  }
  rerenderSettings();
}

async function openSettings(sec: (typeof SECTIONS)[number]) {
  await setView("settings");
  document.getElementById(`set-${sec}`)?.scrollIntoView({ block: "start" });
}

function resetPrefs() {
  const p = state.prefs;
  const keep = { outputDir: p.outputDir, lang: p.lang, theme: p.theme, autoUpdate: p.autoUpdate };
  localStorage.removeItem(PREFS_KEY);
  state.prefs = { ...loadPrefs(), ...keep, session: tx("slate.defaultSession") };
  state.resetArmed = false;
  savePrefs();
  pushConfig();
}

/* ───────── playback view ───────── */

const dateFmt = () => new Intl.DateTimeFormat(lang(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function takeId(tk: TakeInfo) {
  return `S${pad(tk.scene)}-T${pad(tk.take)}`;
}

function renderTakeList(): string {
  const dir = state.prefs.outputDir;
  const head = `
    <div class="rail-head">
      <span class="cond" title="${esc(dir)}">${t("player.folder", { name: dir.split("/").filter(Boolean).pop() ?? dir })}</span>
      <button class="icon-btn" data-act="folder" aria-label="${ta("player.pickFolder")}" title="${ta("player.pickFolder")}" ${state.recording ? "disabled" : ""}>${icon.folder}</button>
    </div>`;
  if (state.takesLoading && !state.takes.length) return `${head}<p class="rail-empty">${t("player.loading")}</p>`;
  if (!state.takes.length) {
    return `${head}<p class="rail-empty">${t("player.none", { dir })}</p>`;
  }
  const groups = new Map<string, TakeInfo[]>();
  for (const tk of state.takes) {
    if (!groups.has(tk.session)) groups.set(tk.session, []);
    groups.get(tk.session)!.push(tk);
  }
  const sel = state.player?.take.dir;
  return head + [...groups].map(([session, takes]) => `
    <section class="tk-group">
      <div class="rail-head"><span class="cond">${t("player.group", { session, n: takes.length })}</span></div>
      ${takes.map((tk) => `
        <button class="tk" data-act="open-take" data-dir="${esc(tk.dir)}" aria-current="${tk.dir === sel}">
          <span class="tk-id">${takeId(tk)}</span>
          <span class="tk-dur">${fmtTime(tk.durationSecs * 1000)}</span>
          <span class="tk-meta">${[
            tk.recordedAt ? dateFmt().format(new Date(tk.recordedAt)) : "",
            tx("player.channels", { n: tk.tracks.length }),
            tk.tracks.some((x) => x.clean) ? tx("player.cleanBadge") : "",
            tk.markers.length ? tx("player.markers", { n: tk.markers.length }) : "",
          ].filter(Boolean).map(esc).join(" · ")}</span>
        </button>`).join("")}
    </section>`).join("");
}

function renderPlayer(): string {
  const pl = state.player;
  if (!pl) {
    return `<div class="empty"><h2>${t("player.pickTitle")}</h2><p>${t("player.pickBody")}</p></div>`;
  }
  const tk = pl.take;
  const hasClean = tk.tracks.some((x) => x.clean);
  const hasRaw = tk.tracks.some((x) => x.raw);
  const ticks = timeTicks(pl.duration);
  return `
  <div class="pl-head">
    <button class="play" data-act="play" aria-pressed="${pl.playing}" aria-label="${ta(pl.playing ? "player.pause" : "player.play")} (${ta("keys.space")})">
      ${pl.playing
        ? `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>`
        : `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>`}
    </button>
    <div class="pl-time"><b id="pl-pos">${fmtTime(pl.pos * 1000)}</b><span>/ ${fmtTime(pl.duration * 1000)}</span></div>
    <div class="pl-title"><b>${esc(tk.session)} · ${takeId(tk)}</b><span>${tk.recordedAt ? dateFmt().format(new Date(tk.recordedAt)) : ""} · ${tk.sampleRate / 1000} kHz · ${t("player.channels", { n: tk.tracks.length })}</span></div>
    <span class="seg" role="group" aria-label="${ta("player.version")}">
      <button data-act="version" data-v="raw" aria-pressed="${pl.version === "raw"}" ${hasRaw ? "" : `disabled title="${ta("player.noRaw")}"`}>${t("monitor.raw")}</button>
      <button data-act="version" data-v="clean" aria-pressed="${pl.version === "clean"}" ${hasClean ? "" : `disabled title="${ta("player.noClean")}"`}>${t("monitor.clean")}</button>
    </span>
    <button class="btn" data-act="reveal-take">${icon.folder} ${t("notice.reveal")}</button>
  </div>
  <div class="pl-grid pl-ruler" aria-hidden="true">
    <span></span><span class="cond">${t("player.colChannel")}</span><span class="cond">${t("player.colListen")}</span>
    <div class="ruler">
      ${ticks.map((s) => `<span style="left:${(s / pl.duration) * 100}%">${fmtShort(s)}</span>`).join("")}
      ${tk.markers.map((m) => `<button class="flag" data-act="seek" data-secs="${m.secs}" style="left:${(m.secs / pl.duration) * 100}%" title="${esc(m.label)} · ${fmtTime(m.secs * 1000)}">${esc(m.label)}</button>`).join("")}
    </div>
  </div>
  ${tk.tracks.map((tr, i) => {
    const m = pl.mix[i];
    const color = ink(trackColor(tr.name, i));
    const anySolo = pl.mix.some((x) => x.solo);
    const audible = anySolo ? m.solo : !m.mute;
    return `
    <div class="pl-grid pl-lane ${audible ? "" : "muted"}" style="--k:${color}">
      <span class="chip"></span>
      <div class="nm"><b>${esc(tr.name)}</b><small>${esc(tr.device)}${pl.version === "clean" && !tr.clean ? t("player.rawFallback") : ""}</small></div>
      <div class="pl-ctl">
        <button class="ms" data-act="mute" data-i="${i}" aria-pressed="${m.mute}" title="${ta("player.mute", { n: i + 1 })}" aria-label="${ta("player.muteAria", { name: tr.name })}">M</button>
        <button class="ms solo" data-act="solo" data-i="${i}" aria-pressed="${m.solo}" title="Solo" aria-label="${ta("player.soloAria", { name: tr.name })}">S</button>
        <input type="range" min="-24" max="12" step="1" value="${m.gainDb}" data-pgain="${i}" style="--p:${((m.gainDb + 24) / 36) * 100}%" aria-label="${ta("player.volAria", { name: tr.name })}" />
      </div>
      <div class="pwave"><canvas data-pwave="${i}"></canvas></div>
    </div>`;
  }).join("")}`;
}

/** Colour of the channel this track was recorded from, when it still exists. */
function trackColor(name: string, i: number): string {
  for (const dp of Object.values(state.prefs.devices)) {
    for (const c of Object.values(dp.channels)) if (c.name === name) return c.color;
  }
  return PALETTE[i % PALETTE.length];
}

function timeTicks(d: number): number[] {
  const steps = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  const step = steps.find((s) => d / s <= 10) ?? 3600;
  const out: number[] = [];
  for (let s = step; s < d - step * 0.4; s += step) out.push(s);
  return out;
}

function fmtShort(s: number) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = Math.floor(s % 60);
  return h ? `${h}:${pad(m)}:${pad(x)}` : `${m}:${pad(x)}`;
}

let pcanvases: { i: number; el: HTMLCanvasElement; ctx: CanvasRenderingContext2D }[] = [];
function bindPlayerCanvases() {
  pcanvases = [];
  app.querySelectorAll<HTMLCanvasElement>("canvas[data-pwave]").forEach((el) => {
    const ctx = el.getContext("2d");
    if (!ctx) return;
    pcanvases.push({ i: Number(el.dataset.pwave), el, ctx });
    const r = el.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.max(1, Math.round(r.width * dpr));
    el.height = Math.max(1, Math.round(r.height * dpr));
  });
}

function drawPlayer() {
  const pl = state.player;
  if (!pl || state.view !== "play") return;
  const dpr = window.devicePixelRatio || 1;
  const frac = pl.duration ? pl.pos / pl.duration : 0;
  const anySolo = pl.mix.some((x) => x.solo);
  for (const c of pcanvases) {
    const { ctx, el, i } = c;
    const w = el.width, h = el.height;
    ctx.clearRect(0, 0, w, h);
    const peaks = pl.peaks[i];
    const color = ink(trackColor(pl.take.tracks[i]?.name ?? "", i));
    const audible = anySolo ? pl.mix[i]?.solo : !pl.mix[i]?.mute;
    const step = 2 * dpr;
    const bars = Math.floor(w / step);
    const head = frac * w;
    if (peaks) {
      for (let b = 0; b < bars; b++) {
        const from = Math.floor((b / bars) * peaks.length);
        const to = Math.max(from + 1, Math.floor(((b + 1) / bars) * peaks.length));
        let v = 0;
        for (let k = from; k < to; k++) v = Math.max(v, peaks[k]);
        const db = 20 * Math.log10(Math.max(v, 1e-6));
        const amp = Math.max(0, (db + 54) / 54);
        const bh = Math.max(dpr, amp * h * 0.94);
        const x = b * step;
        ctx.fillStyle = color;
        ctx.globalAlpha = (audible ? 1 : 0.35) * (x < head ? 0.95 : 0.45);
        ctx.fillRect(x, (h - bh) / 2, Math.max(1, step - dpr * 0.5), bh);
      }
    } else {
      ctx.globalAlpha = 0.3;
      ctx.fillStyle = color;
      ctx.fillRect(0, h / 2 - dpr / 2, w, dpr);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = cssVar("--dust");
    for (const m of pl.take.markers) {
      ctx.fillRect(Math.round((m.secs / pl.duration) * w), 0, dpr, h);
    }
    ctx.fillStyle = cssVar("--chalk");
    ctx.fillRect(Math.round(head) - dpr, 0, 2 * dpr, h);
  }
  const pos = document.getElementById("pl-pos");
  if (pos) pos.textContent = fmtTime(pl.pos * 1000);
}

function sourcesFor(tk: TakeInfo, v: "raw" | "clean"): Src[] {
  return tk.tracks.map((x) => (v === "clean" ? x.clean ?? x.raw : x.raw ?? x.clean)!).filter(Boolean);
}

async function refreshTakes() {
  const eng = state.engine;
  if (!eng) return;
  state.takesLoading = true;
  try {
    state.takes = await eng.listTakes(state.prefs.outputDir);
  } finally {
    state.takesLoading = false;
  }
  if (state.view === "play") render();
}

async function openTake(tk: TakeInfo, version?: "raw" | "clean", keepPos = false) {
  const eng = state.engine;
  if (!eng) return;
  const v = version ?? (tk.tracks.some((x) => x.clean) ? "clean" : "raw");
  const srcs = sourcesFor(tk, v);
  if (srcs.length !== tk.tracks.length) {
    showNotice("err", t("player.missing", { take: takeId(tk) }));
    return;
  }
  const prev = state.player;
  const wasPlaying = keepPos && prev?.playing;
  const pos = keepPos && prev ? prev.pos : 0;
  try {
    const loaded = await eng.playerLoad(srcs);
    state.player = {
      take: tk,
      version: v,
      duration: loaded.durationSecs || tk.durationSecs,
      pos,
      playing: false,
      mix: keepPos && prev?.take.dir === tk.dir ? prev.mix : tk.tracks.map(() => ({ mute: false, solo: false, gainDb: 0 })),
      peaks: tk.tracks.map(() => null),
      output: loaded.output,
    };
    await eng.playerMix(state.player.mix);
    if (pos) await eng.playerSeek(pos);
    if (wasPlaying) await eng.playerPlay(true);
  } catch (e) {
    showNotice("err", t("player.openFailed", { take: takeId(tk), err: String(e) }));
    return;
  }
  render();
  // Peaks arrive one by one; the lanes fill in as they land.
  const me = state.player;
  srcs.forEach((src, i) =>
    eng.trackPeaks(src).then((p) => {
      if (state.player === me) me.peaks[i] = p;
    }).catch(() => {}),
  );
}

async function setView(v: "record" | "play" | "settings") {
  if (state.view === v) return;
  const from = state.view;
  state.view = v;
  state.resetArmed = false;
  if (from === "play" && state.player) {
    await state.engine?.playerUnload();
    state.player = null;
  }
  if (v === "play" && state.monitor) await applyMonitor(null);
  render();
  if (v === "play") refreshTakes();
}

function playerToggle() {
  const pl = state.player;
  if (!pl) return;
  state.engine?.playerPlay(!pl.playing);
}

function playerSeek(secs: number) {
  const pl = state.player;
  if (!pl) return;
  pl.pos = Math.max(0, Math.min(pl.duration, secs));
  state.engine?.playerSeek(pl.pos);
}

function onPlayback(e: PlaybackEvent) {
  const pl = state.player;
  if (!pl) return;
  const changed = pl.playing !== e.playing;
  pl.pos = e.posSecs;
  pl.playing = e.playing;
  if (changed) render();
}

// Seek by clicking or dragging on any track waveform.
let scrubbing = false;
function scrubTo(ev: PointerEvent) {
  const wave = (ev.target as HTMLElement).closest(".pwave");
  if (!wave || !state.player) return;
  const r = wave.getBoundingClientRect();
  playerSeek(((ev.clientX - r.left) / r.width) * state.player.duration);
}
app.addEventListener("pointerdown", (ev) => {
  if (!(ev.target as HTMLElement).closest(".pwave")) return;
  scrubbing = true;
  (ev.target as HTMLElement).setPointerCapture(ev.pointerId);
  scrubTo(ev);
});
app.addEventListener("pointermove", (ev) => { if (scrubbing) scrubTo(ev); });
app.addEventListener("pointerup", () => { scrubbing = false; });

function nextTakePath(): string {
  const p = state.prefs;
  // Keep the take id visible: show only the folder's last segment before session/take.
  const tail = p.outputDir.split("/").filter(Boolean).pop() ?? "";
  return `…/${tail}/${p.session.trim() || tx("slate.sessionFallback")}/S${pad(p.scene)}-T${pad(p.take)}/`;
}

/** How to leave mono mode, per receiver model where we know it. */
function monoHint(d: DeviceInfo): string {
  const lead = t("hint.monoLead");
  if (/dji mic mini/i.test(d.name)) return `${lead} ${t("hint.monoDjiMini")}`;
  if (/dji/i.test(d.name)) return `${lead} ${t("hint.monoDji")}`;
  return `${lead} ${t("hint.monoGeneric")}`;
}

function renderDevice(d: DeviceInfo): string {
  const dp = ensurePrefs(d);
  const rate = d.sampleRate >= 1000 ? tx("device.khz", { rate: d.sampleRate / 1000 }) : tx("device.hz", { rate: d.sampleRate });
  const bt = d.kind === "bluetooth";
  return `
  <section class="dev ${dp.enabled ? "" : "off"}">
    <div class="dev-top">
      <div>
        <div class="dev-name">${esc(deviceLabel(d))}</div>
        <div class="dev-meta">${t("device.meta", { kind: kindText(d.kind), rate, n: d.channels })}${d.isDefault ? t("device.default") : ""}</div>
      </div>
      <button class="switch" role="switch" aria-checked="${dp.enabled}" data-act="device" data-id="${esc(d.id)}"
        aria-label="${ta(dp.enabled ? "device.turnOff" : "device.turnOn", { name: deviceLabel(d) })}" ${state.recording ? "disabled" : ""}></button>
    </div>
    ${dp.enabled ? `<div class="chs">${Array.from({ length: d.channels }, (_, i) => {
      const p = dp.channels[i];
      const key = `${d.id}:${i}`;
      return `<div class="ch" data-key="${esc(key)}">
        <button class="mark-btn" data-act="arm" data-key="${esc(key)}" aria-pressed="${p.armed}" aria-label="${ta(p.armed ? "device.armed" : "device.unarmed", { name: p.name })}" ${state.recording ? `disabled title="${ta("device.locked")}"` : ""}><span class="mark"></span></button>
        <span class="sw" style="--k:${ink(p.color)}"></span>
        <span class="who">${esc(p.name)}</span>
        <span class="dot" data-dot="${esc(key)}"></span>
      </div>`;
    }).join("")}</div>` : ""}
    ${dp.enabled && state.mirrored.has(d.id) ? `<p class="hint">${monoHint(d)}</p>` : ""}
    ${bt && dp.enabled ? `<p class="hint">${t("hint.btOn", { rate })}</p>` : ""}
    ${bt && !dp.enabled ? `<p class="hint quiet">${t("hint.btOff")}</p>` : ""}
  </section>`;
}

function renderLanes(rows: ChanRow[]): string {
  if (!state.devices.length) {
    return `<div class="empty"><h2>${t("lanes.noMicTitle")}</h2><p>${t("lanes.noMicBody")}</p></div>`;
  }
  if (!rows.length) {
    return `<div class="empty"><h2>${t("lanes.noInputTitle")}</h2><p>${t("lanes.noInputBody")}</p></div>`;
  }
  const ticks = [-48, -36, -24, -12, -6, 0];
  // Last label is right-aligned at 0 dB; "dB" lives on it so -6 and 0 never collide.
  const armedFirst = [...rows.filter((r) => r.p.armed), ...rows.filter((r) => !r.p.armed)];
  return `
  <div class="scale cond" aria-hidden="true">
    <span></span><span>${t("lanes.colChannel")}</span><span class="gain-h">${t("lanes.colGain")}</span><span>${t("lanes.colWave")}</span>
    <div class="ticks">${ticks.map((v) => `<span style="left:${((v - METER_FLOOR) / -METER_FLOOR) * 100}%">${v === 0 ? "0" : v}</span>`).join("")}</div>
  </div>
  ${armedFirst.map((r) => renderLane(r)).join("")}`;
}

function renderLane(r: ChanRow): string {
  const { p, key, d } = r;
  const compact = !p.armed;
  const pct = ((p.gainDb + 12) / 36) * 100;
  return `
  <div class="lane ${compact ? "compact" : ""}" data-lane="${esc(key)}" style="--k:${ink(p.color)}">
    <span class="chip"></span>
    <div class="nm" data-lost="${ta("lanes.lost")}">
      <div class="nm-row">
        <input value="${esc(p.name)}" data-name="${esc(key)}" maxlength="32" spellcheck="false" aria-label="${ta("lanes.nameAria", { src: channelSource(d, r.i) })}" ${state.recording ? "disabled" : ""}/>
        <button class="icon-btn listen" data-act="listen" data-key="${esc(key)}" aria-pressed="${state.monitor?.key === key}" aria-label="${ta("lanes.listenAria", { name: p.name })}" title="${ta("lanes.listenTitle")}">${icon.phones}</button>
      </div>
      ${compact ? "" : `<small>${esc(channelSource(d, r.i))}${d.kind === "bluetooth" ? ` · ${d.sampleRate / 1000} → ${state.prefs.sampleRate / 1000} kHz` : ""}</small>`}
    </div>
    ${compact
      ? `<div class="gain"></div><button class="add" data-act="arm" data-key="${esc(key)}" aria-pressed="false" ${state.recording ? "disabled" : ""}>${t("lanes.add")}</button>`
      : `<div class="gain">
           <label class="gain-row"><input type="range" min="-12" max="24" step="1" value="${p.gainDb}" data-gain="${esc(key)}" style="--p:${pct}%" aria-label="${ta("lanes.gainAria", { name: p.name })}" /><output>${p.gainDb > 0 ? "+" : ""}${p.gainDb} dB</output></label>
           <div class="fx" role="group" aria-label="${ta("lanes.cleanAria", { name: p.name })}">${FX.map((f) => {
             const off48 = f === "denoise" && d.sampleRate !== 48000;
             return `<button class="fx-btn" data-act="fx" data-key="${esc(key)}" data-fx="${f}" aria-pressed="${p.clean[f]}" title="${off48 ? ta("fx.denoise48", { rate: d.sampleRate / 1000 }) : ta(`fx.${f}Title`)}" ${off48 ? "disabled" : ""}>${t(`fx.${f}`)}</button>`;
           }).join("")}</div>
         </div>
         <div class="wave"><canvas data-wave="${esc(key)}"></canvas><div class="state"><span>${t("lanes.noSignal")}</span></div></div>`}
    <div class="meter-wrap">
      <div class="meter" data-meter="${esc(key)}" role="meter"  aria-label="${ta("lanes.levelAria", { name: p.name })}" aria-valuemin="-48" aria-valuemax="0">${"<i></i>".repeat(METER_CELLS)}</div>
      <div class="readout"><span data-rms="${esc(key)}">${t("lanes.rms")} —</span><span data-peak="${esc(key)}">${t("lanes.peak")} —</span></div>
    </div>
  </div>`;
}

function renderMonitorBar(): string {
  const m = state.monitor!;
  const row = channels((r) => r.key === m.key)[0];
  return `<span class="mon" role="group" aria-label="${ta("monitor.aria")}">
    ${icon.phones}<span class="mon-name">${esc(row?.p.name ?? "")}</span>
    <span class="seg">
      <button data-act="mon-mode" data-mode="raw" aria-pressed="${!m.processed}">${t("monitor.raw")}</button>
      <button data-act="mon-mode" data-mode="clean" aria-pressed="${m.processed}">${t("monitor.clean")}</button>
    </span>
    <span class="kbd" title="${ta("monitor.toggle")}">T</span>
    <button class="icon-btn" data-act="listen-stop" aria-label="${ta("monitor.stop")}" title="${ta("monitor.stopShort")}">${icon.close}</button>
  </span>`;
}

async function applyMonitor(next: { key: string; processed: boolean } | null) {
  const eng = state.engine;
  if (!eng) return;
  try {
    if (!next) {
      await eng.setMonitor(null);
      state.monitor = null;
    } else {
      const [deviceId, index] = splitKey(next.key);
      const started = await eng.setMonitor({ deviceId, index, processed: next.processed });
      state.monitor = { ...next, output: started?.output ?? "" };
      if (started?.speakers) {
        showNotice("warn", t("monitor.speakers", { output: started.output }));
      }
    }
  } catch (e) {
    state.monitor = null;
    showNotice("err", t("monitor.failed", { err: String(e) }));
  }
  render();
}

function renderNotice() {
  const el = document.getElementById("notice");
  if (!el) return;
  const n = state.notice;
  el.className = `notice ${n?.kind ?? ""}`;
  el.innerHTML = n
    ? `<span class="grow">${n.html}</span>${n.action ? `<button class="link" data-act="notice-action">${esc(n.action.label)}</button>` : ""}<button class="x" data-act="notice-close" aria-label="${ta("notice.close")}">${icon.close}</button>`
    : "";
}

function updateBudget() {
  const el = document.getElementById("budget");
  if (!el) return;
  const b = fmtBudget();
  el.classList.toggle("low", b.low);
  el.querySelector("b")!.textContent = b.text;
}

/* ───────── render: per frame ───────── */

let canvases: { key: string; el: HTMLCanvasElement; ctx: CanvasRenderingContext2D; color: string }[] = [];
function bindCanvases() {
  canvases = [];
  app.querySelectorAll<HTMLCanvasElement>("canvas[data-wave]").forEach((el) => {
    const key = el.dataset.wave!;
    const row = channels((r) => r.key === key)[0];
    const ctx = el.getContext("2d");
    if (ctx && row) canvases.push({ key, el, ctx, color: ink(row.p.color) });
  });
  resizeCanvases();
}
function resizeCanvases() {
  const dpr = window.devicePixelRatio || 1;
  for (const c of canvases) {
    const r = c.el.getBoundingClientRect();
    c.el.width = Math.max(1, Math.round(r.width * dpr));
    c.el.height = Math.max(1, Math.round(r.height * dpr));
  }
}

function dbToCells(db: number) {
  return Math.max(0, Math.min(METER_CELLS, Math.ceil((db - METER_FLOOR) / (-METER_FLOOR / METER_CELLS))));
}

function frame() {
  const now = performance.now();
  // meters
  app.querySelectorAll<HTMLElement>("[data-meter]").forEach((m) => {
    const l = state.live.get(m.dataset.meter!);
    if (!l) return;
    if (now - l.holdAt > 1500) l.hold = Math.max(l.peak, l.hold - 0.6);
    const lit = dbToCells(l.peak);
    const hold = dbToCells(l.hold) - 1;
    const cells = m.children;
    for (let i = 0; i < METER_CELLS; i++) {
      const db = METER_FLOOR + (i + 1) * 2;
      const c = cells[i] as HTMLElement;
      const cls = `${i < lit ? "on" : i === hold ? "hold" : ""} ${db > HOT_DB ? "hot" : ""} ${db > CLIP_DB - 1.5 ? "top" : ""}`;
      if (c.className !== cls) c.className = cls;
    }
    m.setAttribute("aria-valuenow", String(Math.round(Math.max(-48, l.peak))));
  });
  app.querySelectorAll<HTMLElement>("[data-rms]").forEach((el) => {
    const l = state.live.get(el.dataset.rms!);
    if (l) el.textContent = l.rms <= -119 ? `${tx("lanes.rms")} —` : `${tx("lanes.rms")} ${l.rms.toFixed(1)}`;
  });
  app.querySelectorAll<HTMLElement>("[data-peak]").forEach((el) => {
    const key = el.dataset.peak!;
    const l = state.live.get(key);
    if (!l) return;
    if (l.clips > 0) {
      if (!el.querySelector(".clip-btn"))
        el.innerHTML = `<button class="clip-btn" data-act="clip-reset" data-key="${esc(key)}" title="${ta("lanes.clipReset")}">CLIP ×${l.clips}</button>`;
      else el.querySelector(".clip-btn")!.textContent = `CLIP ×${l.clips}`;
    } else {
      el.textContent = l.hold <= -119 ? `${tx("lanes.peak")} —` : `${tx("lanes.peak")} ${l.hold > -0.05 ? "0.0" : l.hold.toFixed(1)}`;
    }
  });
  app.querySelectorAll<HTMLElement>("[data-dot]").forEach((el) => {
    const l = state.live.get(el.dataset.dot!);
    if (!l) return;
    const cls = `dot ${l.clips ? "clip" : l.peak > HOT_DB ? "hot" : l.peak > -50 ? "on" : ""}`;
    if (el.className !== cls) el.className = cls;
  });
  app.querySelectorAll<HTMLElement>("[data-lane]").forEach((el) => {
    const l = state.live.get(el.dataset.lane!);
    el.classList.toggle("lost", !!l && now - l.lastSound > SILENT_MS);
  });
  app.querySelectorAll<HTMLElement>(".ch[data-key]").forEach((el) => {
    const l = state.live.get(el.dataset.key!);
    el.classList.toggle("lost", !!l && now - l.lastSound > SILENT_MS);
  });

  // waveforms
  for (const c of canvases) {
    const l = state.live.get(c.key);
    const { ctx, el } = c;
    const w = el.width;
    const h = el.height;
    ctx.clearRect(0, 0, w, h);
    if (!l) continue;
    const dpr = window.devicePixelRatio || 1;
    const step = 3 * dpr;
    const bars = Math.floor(w / step);
    const per = HISTORY / bars; // the full 30 s history spans the canvas
    ctx.fillStyle = c.color;
    ctx.globalAlpha = state.recording ? 0.9 : 0.5;
    for (let b = 0; b < bars; b++) {
      let db = -120;
      const from = Math.floor(b * per);
      const to = Math.max(from + 1, Math.floor((b + 1) * per));
      for (let k = from; k < to; k++) {
        const v = l.history[(state.head + 1 + k) % HISTORY];
        if (v > db) db = v;
      }
      const amp = Math.max(0, (db + 60) / 60);
      const bh = Math.max(dpr, amp * h * 0.92);
      ctx.fillRect(b * step, (h - bh) / 2, 2 * dpr, bh);
    }
    ctx.globalAlpha = 1;
  }
  drawMarks();
  drawPlayer();

  requestAnimationFrame(frame);
}

/** One chalk line per marker through the whole lane stack, hatched lanes included. */
function drawMarks() {
  const el = document.getElementById("marks") as HTMLCanvasElement | null;
  const main = document.getElementById("lanes");
  if (!el || !main) return;
  const ctx = el.getContext("2d")!;
  const live = state.marks.filter((m) => state.tick - m < HISTORY);
  if (!live.length || !canvases.length) {
    el.style.display = "none";
    return;
  }
  const waves = [...main.querySelectorAll<HTMLElement>(".lane:not(.compact) .wave")];
  if (!waves.length) return;
  const mr = main.getBoundingClientRect();
  const a = waves[0].getBoundingClientRect();
  const z = waves[waves.length - 1].getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const top = a.top - mr.top + main.scrollTop - 12;
  const height = z.bottom - a.top + 24;
  el.style.display = "block";
  el.style.left = `${a.left - mr.left + main.scrollLeft}px`;
  el.style.top = `${top}px`;
  el.style.width = `${a.width}px`;
  el.style.height = `${height}px`;
  const W = Math.round(a.width * dpr);
  const H = Math.round(height * dpr);
  if (el.width !== W || el.height !== H) { el.width = W; el.height = H; }
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = cssVar("--chalk");
  for (const m of live) {
    const x = W - ((state.tick - m) / HISTORY) * W;
    ctx.fillRect(Math.round(x) - dpr, 0, 2 * dpr, H);
  }
}

/* ───────── engine events ───────── */

function onLevels(e: LevelsEvent) {
  const now = performance.now();
  const mirrored = new Set(e.mirrored ?? []);
  if ([...mirrored].some((id) => !state.mirrored.has(id)) || [...state.mirrored].some((id) => !mirrored.has(id))) {
    state.mirrored = mirrored;
    render();
  }
  state.head = (state.head + 1) % HISTORY;
  state.tick++;
  let anySound = false;
  for (const s of e.levels) {
    const l = live(s.key);
    l.peak = s.peakDb;
    l.rms = s.rmsDb;
    if (s.peakDb >= l.hold) { l.hold = s.peakDb; l.holdAt = now; }
    if (s.peakDb >= CLIP_DB) l.clips++;
    if (s.peakDb > SILENT_DB) { l.lastSound = now; anySound = true; }
    l.history[state.head] = s.peakDb;
  }
  // Every open input silent for a while usually means microphone permission.
  if (e.levels.length && !anySound) {
    if (!state.silentSince) state.silentSince = now;
    else if (now - state.silentSince > 5000 && !state.notice) {
      showNotice("warn", t("notice.silentAll"));
    }
  } else state.silentSince = 0;

  if (e.recording) {
    state.elapsedMs = e.elapsedMs;
    const clock = document.getElementById("clock");
    if (clock) clock.textContent = fmtTime(e.elapsedMs);
    if (e.overruns > state.overruns) {
      state.overruns = e.overruns;
      showNotice("err", t("notice.overrun", { n: e.overruns }));
    }
  }
}

function onDevices(list: DeviceInfo[]) {
  const before = new Set(state.devices.map((d) => d.id));
  const after = new Set(list.map((d) => d.id));
  const gone = state.devices.filter((d) => !after.has(d.id));
  const added = list.filter((d) => !before.has(d.id));
  state.devices = list;
  if (gone.length && state.recording) {
    showNotice("err", t("notice.disconnected", { names: gone.map(deviceLabel).join(", ") }));
  } else if (added.length) {
    showNotice("ok", t(state.recording ? "notice.connectedNext" : "notice.connected", { names: added.map(deviceLabel).join(", ") }));
  } else if (gone.length) {
    showNotice("warn", t("notice.removed", { names: gone.map(deviceLabel).join(", ") }));
  }
  render();
  pushConfig();
}

/* ───────── input ───────── */

app.addEventListener("click", async (ev) => {
  const el = (ev.target as HTMLElement).closest<HTMLElement>("[data-act]");
  if (!el || (el as HTMLButtonElement).disabled) return;
  const p = state.prefs;
  switch (el.dataset.act) {
    case "record":
      if (state.view !== "record") await setView("record");
      return toggleRecord();
    case "view": return setView(el.dataset.view as "record" | "play" | "settings");
    case "open-take": {
      const tk = state.takes.find((x) => x.dir === el.dataset.dir);
      if (tk) return openTake(tk);
      return;
    }
    case "play": return playerToggle();
    case "version":
      if (state.player) return openTake(state.player.take, el.dataset.v as "raw" | "clean", true);
      return;
    case "mute":
    case "solo": {
      const pl = state.player;
      if (!pl) return;
      const m = pl.mix[Number(el.dataset.i)];
      if (el.dataset.act === "mute") m.mute = !m.mute; else m.solo = !m.solo;
      state.engine?.playerMix(pl.mix);
      render();
      return;
    }
    case "seek": return playerSeek(Number(el.dataset.secs));
    case "reveal-take":
      if (state.player) state.engine?.reveal(sourcesFor(state.player.take, state.player.version)[0]?.path ?? state.player.take.dir);
      return;
    case "marker": return marker();
    case "set-nav":
      document.getElementById(`set-${el.dataset.sec}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    case "url": return state.engine?.openUrl(el.dataset.url!);
    case "reveal-dir": return state.engine?.reveal(p.outputDir);
    case "set-rate": p.sampleRate = Number(el.dataset.rate); break;
    case "toggle-clean": p.cleanCopies = !p.cleanCopies; break;
    case "toggle-autoupdate": p.autoUpdate = !p.autoUpdate; break;
    case "reset":
      if (!state.resetArmed) {
        state.resetArmed = true;
        rerenderSettings();
        return;
      }
      resetPrefs();
      break;
    case "theme":
      p.theme = el.dataset.theme as Prefs["theme"];
      applyTheme();
      break;
    case "lang":
    {
      // An untouched default session name follows the language.
      const wasDefault = p.session === tx("slate.defaultSession");
      p.lang = el.dataset.code!;
      setLang(p.lang);
      if (wasDefault) p.session = tx("slate.defaultSession");
    }
      break;
    case "update-check": return checkUpdates(true);
    case "update-install": return installUpdate();
    case "update-restart":
      if (state.recording) return showNotice("warn", t("settings.finishTake"));
      return state.engine?.relaunch();
    case "scene+": p.scene++; p.take = 1; break;
    case "scene-": p.scene = Math.max(1, p.scene - 1); p.take = 1; break;
    case "take+": p.take++; break;
    case "take-": p.take = Math.max(1, p.take - 1); break;
    case "device": {
      const dp = p.devices[el.dataset.id!];
      dp.enabled = !dp.enabled;
      pushConfig();
      break;
    }
    case "arm": {
      const [id, i] = splitKey(el.dataset.key!);
      const c = p.devices[id].channels[i];
      c.armed = !c.armed;
      pushConfig();
      break;
    }
    case "rescan":
      state.devices = (await state.engine?.listDevices()) ?? [];
      pushConfig();
      break;
    case "folder": {
      const picked = await state.engine?.chooseFolder(p.outputDir);
      if (!picked) return;
      p.outputDir = picked;
      refreshDisk();
      if (state.view === "play") refreshTakes();
      break;
    }
    case "fx": {
      const [id, i] = splitKey(el.dataset.key!);
      const c = p.devices[id].channels[i];
      const k = el.dataset.fx as keyof CleanFlags;
      c.clean[k] = !c.clean[k];
      pushConfig();
      break;
    }
    case "listen": {
      const key = el.dataset.key!;
      return applyMonitor(state.monitor?.key === key ? null : { key, processed: state.monitor?.processed ?? true });
    }
    case "listen-stop": return applyMonitor(null);
    case "mon-mode":
      if (state.monitor) return applyMonitor({ key: state.monitor.key, processed: el.dataset.mode === "clean" });
      return;
    case "clip-reset": {
      const l = state.live.get(el.dataset.key!);
      if (l) l.clips = 0;
      return;
    }
    case "notice-close": return clearNotice();
    case "notice-action": state.notice?.action?.run(); return;
    case "status-action": state.status?.action?.run(); return;
    default: return;
  }
  savePrefs();
  if (state.view === "settings") rerenderSettings();
  else render();
  updateBudget();
});

function splitKey(key: string): [string, number] {
  const at = key.lastIndexOf(":");
  return [key.slice(0, at), Number(key.slice(at + 1))];
}

app.addEventListener("input", (ev) => {
  const el = ev.target as HTMLInputElement;
  if (el.dataset.pgain && state.player) {
    const m = state.player.mix[Number(el.dataset.pgain)];
    m.gainDb = Number(el.value);
    el.style.setProperty("--p", `${((m.gainDb + 24) / 36) * 100}%`);
    state.engine?.playerMix(state.player.mix);
    return;
  }
  if (el.dataset.gain) {
    const [id, i] = splitKey(el.dataset.gain);
    const c = state.prefs.devices[id].channels[i];
    c.gainDb = Number(el.value);
    el.style.setProperty("--p", `${((c.gainDb + 12) / 36) * 100}%`);
    el.parentElement!.querySelector("output")!.textContent = `${c.gainDb > 0 ? "+" : ""}${c.gainDb} dB`;
    savePrefs();
    pushConfig();
  } else if (el.id === "session") {
    state.prefs.session = el.value;
    el.style.width = sessionWidth(el.value);
    savePrefs();
  }
});

app.addEventListener("change", (ev) => {
  const el = ev.target as HTMLInputElement | HTMLSelectElement;
  if (el instanceof HTMLInputElement && el.dataset.name) {
    const [id, i] = splitKey(el.dataset.name);
    state.prefs.devices[id].channels[i].name = el.value.trim() || tx("names.channel");
    savePrefs();
    pushConfig();
    render();
  } else if (el instanceof HTMLInputElement && el.dataset.fmt) {
    const f = state.prefs.formats;
    f[el.dataset.fmt as keyof Formats] = el.checked;
    if (!f.perChannel && !f.multichannel && !f.mixdown) {
      f.perChannel = true;
      showNotice("warn", t("notice.oneFormat"));
      render();
    }
    savePrefs();
    updateBudget();
  } else if (el instanceof HTMLInputElement && el.id === "clean-copies") {
    state.prefs.cleanCopies = el.checked;
    savePrefs();
  } else if (el.id === "rate") {
    state.prefs.sampleRate = Number(el.value);
    savePrefs();
    render();
  }
});

window.addEventListener("keydown", (ev) => {
  const el = ev.target as HTMLElement;
  if (el.matches("input:not([type=range]):not([type=checkbox]), select, textarea")) {
    if (ev.key === "Enter" || ev.key === "Escape") el.blur();
    return;
  }
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (state.view === "play") {
    const pl = state.player;
    if (ev.code === "Space") {
      ev.preventDefault();
      if (el instanceof HTMLButtonElement && el.dataset.act !== "play") el.click();
      else playerToggle();
    } else if (pl && ev.key === "ArrowLeft") {
      playerSeek(pl.pos - 5);
    } else if (pl && ev.key === "ArrowRight") {
      playerSeek(pl.pos + 5);
    } else if (pl && (ev.key === "t" || ev.key === "T")) {
      const v = pl.version === "clean" ? "raw" : "clean";
      if (pl.take.tracks.some((x) => (v === "clean" ? x.clean : x.raw))) openTake(pl.take, v, true);
    } else if (pl && /^[1-9]$/.test(ev.key)) {
      const m = pl.mix[Number(ev.key) - 1];
      if (m) {
        m.mute = !m.mute;
        state.engine?.playerMix(pl.mix);
        render();
      }
    }
    return;
  }
  if (ev.code === "Space") {
    ev.preventDefault();
    if (!(el instanceof HTMLButtonElement) || el.dataset.act === "record") toggleRecord();
    else el.click();
  } else if ((ev.key === "t" || ev.key === "T") && state.monitor) {
    applyMonitor({ key: state.monitor.key, processed: !state.monitor.processed });
  } else if (ev.key === "m" || ev.key === "M") {
    marker();
  } else if (/^[1-9]$/.test(ev.key) && !state.recording) {
    const row = enabledRows()[Number(ev.key) - 1];
    if (row) {
      row.p.armed = !row.p.armed;
      savePrefs();
      pushConfig();
      render();
    }
  }
});

window.addEventListener("resize", () => { resizeCanvases(); bindPlayerCanvases(); });

/* ───────── boot ───────── */

async function boot() {
  setLang(state.prefs.lang || detectLang());
  applyTheme();
  if (!state.prefs.session) state.prefs.session = tx("slate.defaultSession");
  const engine = await createEngine();
  state.engine = engine;
  state.version = await engine.appVersion().catch(() => __APP_VERSION__);
  // Also moves Music/chips-sound (the pre-rename folder) to Music/Chips Sound on first run.
  const defaultDir = await engine.defaultOutputDir();
  if (!state.prefs.outputDir || /\/Music\/chips-sound\/?$/.test(state.prefs.outputDir)) state.prefs.outputDir = defaultDir;
  engine.on("levels", onLevels);
  engine.on("devices", onDevices);
  engine.on("playback", onPlayback);
  engine.on("takeSaved", (saved) => {
    refreshTakes();
    state.saving = Math.max(0, state.saving - 1);
    const name = saved.dir.split("/").pop();
    const warn = saved.warnings.length ? ` · ${saved.warnings.map(backendText).join(" · ")}` : "";
    showNotice(saved.warnings.length ? "warn" : "ok",
      `${t("notice.saved", { name: name ?? "", dur: fmtTime(saved.durationSecs * 1000), n: saved.files.length })}${warn}`,
      { label: tx("notice.reveal"), run: () => engine.reveal(saved.files[0] ?? saved.dir) });
    refreshDisk();
  });
  engine.on("takeFailed", (e) => {
    state.saving = Math.max(0, state.saving - 1);
    showNotice("err", t("notice.takeFailed", { err: e.message }));
  });
  engine.on("error", (e) => {
    const d = state.devices.find((x) => x.id === e.deviceId);
    showNotice("err", `${d ? `<b>${esc(deviceLabel(d))}</b>: ` : ""}${backendText(e)}`);
  });
  state.devices = await engine.listDevices();
  savePrefs();
  render();
  pushConfig();
  refreshDisk();
  setInterval(refreshDisk, 30_000);
  requestAnimationFrame(frame);
  if (state.prefs.autoUpdate && !engine.demo) setTimeout(() => checkUpdates(false), 4000);
}

boot().catch((e) => {
  app.innerHTML = `<div class="empty"><h2>${t("notice.bootFailed")}</h2><p>${esc(String(e))}</p></div>`;
});
