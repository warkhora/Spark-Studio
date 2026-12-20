/* v8: Spark's native 3D renderer on Windows (spark-rt: Direct3D 12 + DirectX Raytracing, NVIDIA DLSS
   through Streamline), from the app's side.

   The 3D engine keeps running in its frame and stays in charge of the scene; in native mode it
   sends spark-rt what to draw (src/sandbox3d/runtime/native.ts) and skips drawing itself.
   spark-rt's window lies over the viewport. Spark's own controls over the viewport are cut out of
   it (data-native-hole); anything else of Spark's that covers the viewport (menus, popovers,
   dialogs) gets a frozen picture underneath instead, until it goes away.

   Everything else (macOS, Linux, no DirectX Raytracing, the renderer switched to WebGL) keeps the
   in-app WebGL renderer, as before. */

import { create } from "zustand";
import { desktop, type NativeCaps, type NativeEvent, type NativeHole, type NativeStatus } from "@/core/platform";
import type { Quality } from "@/sandbox3d/types";
import type { SceneFrame } from "./sandbox";

/* ---------------- settings ---------------- */

export type RendererChoice = "native" | "webgl";
/** 0 off, 1 Quality, 2 Balanced, 3 Performance, 4 Ultra Performance */
export type SrMode = 0 | 1 | 2 | 3 | 4;
/** 0 off, 2..6 frames shown per frame drawn, 7 dynamic */
export type FgMode = 0 | 2 | 3 | 4 | 5 | 6 | 7;
export type RtPreset = 0 | 1 | 2;

export interface GraphicsPrefs {
  renderer: RendererChoice;
  /** Ray traced lighting: Low, Medium, High */
  rtPreset: RtPreset;
  sr: SrMode;
  /** DLSS Ray Reconstruction: on by itself with ray or path traced lighting, where the card has it */
  rr: boolean;
  fg: FgMode;
  /** not available yet (needs NVIDIA's DLSS 5 SDK) */
  dlss5: boolean;
  vsync: boolean;
}
const KEY = "spark.graphics";
export const GRAPHICS_DEFAULTS: GraphicsPrefs = { renderer: "native", rtPreset: 1, sr: 0, rr: true, fg: 0, dlss5: false, vsync: false };

function loadPrefs(): GraphicsPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<GraphicsPrefs>;
    const p = { ...GRAPHICS_DEFAULTS, ...v };
    return {
      renderer: p.renderer === "webgl" ? "webgl" : "native",
      rtPreset: ([0, 1, 2] as const).includes(p.rtPreset) ? p.rtPreset : 1,
      sr: ([0, 1, 2, 3, 4] as const).includes(p.sr) ? p.sr : 0,
      rr: p.rr !== false,
      fg: ([0, 2, 3, 4, 5, 6, 7] as const).includes(p.fg) ? p.fg : 0,
      dlss5: false,
      vsync: !!p.vsync,
    };
  } catch {
    return { ...GRAPHICS_DEFAULTS };
  }
}

export type NativePhase = "off" | "starting" | "on" | "unavailable" | "stopped";

interface NativeState {
  prefs: GraphicsPrefs;
  phase: NativePhase;
  caps: NativeCaps | null;
  status: NativeStatus | null;
  /** why it isn't drawing, in words for people */
  why: string;
  /** attached to the viewport */
  drawing: boolean;
  /** what's on screen is spark-rt's (false while WebGL draws the Asset Studio's mesh views or a recording) */
  showing: boolean;
  /** goes up to make the viewport attach again (after a restart) */
  generation: number;
  setPrefs(p: Partial<GraphicsPrefs>): void;
}

export const nativeAvailable = () => !!desktop?.native && desktop.platform === "win32";

export const useNative = create<NativeState>()((set, get) => ({
  prefs: loadPrefs(),
  phase: "off",
  caps: null,
  status: null,
  why: "",
  drawing: false,
  showing: false,
  generation: 0,
  setPrefs: (p) => {
    const before = get().prefs;
    const prefs = { ...before, ...p, dlss5: false };
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch {
      /* only a convenience */
    }
    set({ prefs });
    // the renderer switch re-attaches the viewport (Sandbox.tsx); the rest goes to spark-rt
    if (prefs.renderer === before.renderer) sendSettings();
  },
}));
const patch = (p: Partial<NativeState>) => useNative.setState(p);

/** "RTX 5070" for "NVIDIA GeForce RTX 5070" */
export const shortGpu = (name = "") => name.replace(/^(NVIDIA|AMD|Intel\(R\))\s+/i, "").replace(/^(GeForce|Radeon)\s+/i, "").trim() || name;

/** what the HUD shows: the renderer and card, then lighting, DLSS and frames a second (generated ones count, as on a monitor) */
export function nativeHud(s: NativeStatus | null, caps: NativeCaps | null): [string, string] {
  if (!caps?.ok) return ["", ""];
  const top = `${caps.backend ?? "D3D12 DXR"} · ${shortGpu(caps.adapter)}`;
  if (!s) return [top, ""];
  const shown = Math.round(s.presented || s.fps);
  const fps = s.fps < 1 ? "still" : s.presented > s.fps * 1.2 ? `${shown} fps (${Math.round(s.fps)} drawn)` : `${shown} fps`;
  const fgPaused = !!s.fgStatus && /FG|Frame/i.test(s.dlss);
  return [top, `${s.lighting} · ${s.dlss === "Off" ? "DLSS off" : `DLSS ${s.dlss}${fgPaused ? " (paused)" : ""}`} · ${fps}`];
}
export const nativeSummary = (s: NativeStatus | null, caps: NativeCaps | null) => nativeHud(s, caps).filter(Boolean).join(" · ");

/* ---------------- spark-rt messages ---------------- */

const MSG_SETTINGS = 1;

function settingsMessage(q: Quality, prefs: GraphicsPrefs): ArrayBuffer {
  const b = new ArrayBuffer(36);
  const dv = new DataView(b);
  const lighting = q.mode === "path" ? 2 : q.mode === "ray" ? 1 : 0;
  const caps = useNative.getState().caps;
  const fg = caps?.fg ? prefs.fg : 0;
  [lighting, prefs.rtPreset, Math.max(1, Math.min(16, q.bounces || 5)), caps?.sr ? prefs.sr : 0, caps?.rr && prefs.rr ? 1 : 0, fg, 0].forEach((v, i) => dv.setUint32(i * 4, v, true));
  dv.setFloat32(28, 0, true); // dynamic frame generation aims at the display's refresh rate
  dv.setUint32(32, prefs.vsync ? 1 : 0, true);
  return b;
}

/* ---------------- the one viewport it draws ---------------- */

interface Attached {
  sid: string;
  frame: SceneFrame;
  slot: HTMLElement;
  quality: () => Quality;
  /** the engine says it draws (false: the Asset Studio's special views and recordings, which WebGL draws) */
  engineDraws: boolean;
  frozen: HTMLCanvasElement | null;
  freezing: boolean;
  stop: () => void;
}
let at: Attached | null = null;
let current: (() => void) | null = null;
let listening = false;
let startPromise: Promise<NativeCaps> | null = null;

function listen() {
  if (listening || !desktop?.native) return;
  listening = true;
  desktop.native.onEvent(hear);
}

function hear(m: NativeEvent) {
  switch (m.t) {
    case "caps":
      patch({ caps: m });
      return;
    case "status":
      patch({ status: m });
      return;
    case "input":
      at?.frame.tell("nativeInput", m);
      return;
    case "focus":
      // the keyboard goes to the scene, for WASD and the game's own keys
      if (at) {
        at.frame.el.focus({ preventScroll: true });
        at.frame.el.contentWindow?.focus();
      }
      return;
    case "error":
      fallBack(`The native renderer stopped: ${m.message}`);
      return;
    case "exit":
      fallBack("The native renderer stopped unexpectedly.");
      return;
  }
}

/** spark-rt is gone: the frame draws with WebGL again */
function fallBack(why: string) {
  startPromise = null;
  patch({ phase: "stopped", why, drawing: false, showing: false, caps: null, status: null });
  if (at) {
    void at.frame.call("native", { on: false }).catch(() => {});
    unfreeze(at, false);
  }
}

async function ensureStarted(): Promise<NativeCaps> {
  listen();
  const s = useNative.getState();
  if (s.caps?.ok && s.phase === "on") return s.caps;
  if (!startPromise) {
    patch({ phase: "starting", why: "" });
    startPromise = desktop!.native!.start().then((caps) => {
      if (caps.ok) patch({ caps, phase: "on", why: "" });
      else {
        patch({ caps, phase: "unavailable", why: caps.why || "The native renderer isn't available." });
        startPromise = null;
      }
      return caps;
    });
  }
  return startPromise;
}

/** the scene's viewport is on screen: let spark-rt draw it. Returns how to stop. */
export function attachNative(sid: string, frame: SceneFrame, slot: HTMLElement, quality: () => Quality): () => void {
  current?.();
  if (!nativeAvailable() || useNative.getState().prefs.renderer !== "native") return () => {};
  const me: Attached = { sid, frame, slot, quality, engineDraws: true, frozen: null, freezing: false, stop: () => {} };
  at = me;
  let alive = true;
  void ensureStarted().then(async (caps) => {
    if (!alive || at !== me || !caps.ok) return;
    try {
      await frame.call("native", { on: true });
    } catch {
      return;
    }
    if (!alive || at !== me) return;
    frame.nativeSink = (type, data) => desktop?.native?.send(type, data);
    frame.nativeView = (on) => {
      me.engineDraws = on;
      patch({ showing: on });
      track();
    };
    sendSettings();
    patch({ drawing: true, showing: true });
    me.stop = follow(me);
  });
  const stop = () => {
    alive = false;
    if (at !== me) return;
    me.stop();
    frame.nativeSink = null;
    frame.nativeView = null;
    unfreeze(me, false);
    desktop?.native?.bounds({ x: 0, y: 0, width: 1, height: 1 }, [], false);
    void frame.call("native", { on: false }).catch(() => {});
    at = null;
    patch({ drawing: false, showing: false, status: null });
  };
  current = () => {
    stop();
    current = null;
  };
  return current;
}

/** the lighting of the scene changed (Real-Time, Ray Traced, Path Traced) or a graphics setting did */
export function sendSettings() {
  if (!at?.frame.nativeSink) return;
  desktop?.native?.send(MSG_SETTINGS, settingsMessage(at.quality(), useNative.getState().prefs));
  if (at.frozen) refreshFrozen(at);
}

/** start again after it stopped */
export function restartNative() {
  startPromise = null;
  patch({ phase: "off", why: "", caps: null, generation: useNative.getState().generation + 1 });
}

/* ---------------- where the viewport is ---------------- */

const HOLE = "[data-native-hole]";
let tracker: (() => void) | null = null;
const track = () => tracker?.();

function follow(me: Attached): () => void {
  let raf = 0, last = 0;
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(run);
  };
  // at most ~30 times a second: a streaming answer changes the page all the time
  const run = () => {
    raf = 0;
    if (at !== me) return;
    if (performance.now() - last < 30) return schedule();
    last = performance.now();
    update(me);
  };
  tracker = schedule;
  const ro = new ResizeObserver(schedule);
  ro.observe(me.slot);
  document.querySelectorAll<HTMLElement>(HOLE).forEach((el) => ro.observe(el));
  const mo = new MutationObserver(() => {
    document.querySelectorAll<HTMLElement>(HOLE).forEach((el) => ro.observe(el));
    schedule();
  });
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-state", "style", "class", "hidden", "open"] });
  addEventListener("resize", schedule);
  addEventListener("scroll", schedule, true);
  document.addEventListener("visibilitychange", schedule);
  // menus that animate in and out, and anything else that moves without telling
  const poll = window.setInterval(schedule, 200);
  schedule();
  return () => {
    cancelAnimationFrame(raf);
    ro.disconnect();
    mo.disconnect();
    removeEventListener("resize", schedule);
    removeEventListener("scroll", schedule, true);
    document.removeEventListener("visibilitychange", schedule);
    window.clearInterval(poll);
    if (tracker === schedule) tracker = null;
  };
}

function update(me: Attached) {
  const r = me.slot.getBoundingClientRect();
  const onScreen = me.slot.isConnected && r.width > 4 && r.height > 4 && document.visibilityState === "visible" && me.engineDraws && useNative.getState().phase === "on";
  // Spark's controls over the viewport are cut out of spark-rt's window
  const holes: NativeHole[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(HOLE)) {
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height || b.right <= r.left || b.left >= r.right || b.bottom <= r.top || b.top >= r.bottom) continue;
    const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
    holes.push({ x: b.left - r.left, y: b.top - r.top, width: b.width, height: b.height, radius });
  }
  const covered = onScreen && coveredAt(me, r);
  if (covered && !me.frozen && !me.freezing) void freeze(me);
  if (!covered && me.frozen) {
    desktop?.native?.bounds({ x: r.left, y: r.top, width: r.width, height: r.height }, holes, onScreen);
    unfreeze(me, true);
    return;
  }
  desktop?.native?.bounds({ x: r.left, y: r.top, width: r.width, height: r.height }, holes, onScreen && !me.frozen && !me.freezing);
}

/** something of Spark's lies over the viewport that isn't one of its cut-out controls */
function coveredAt(me: Attached, r: DOMRect): boolean {
  const cols = 9, rows = 6;
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const x = r.left + ((i + 0.5) / cols) * r.width, y = r.top + ((j + 0.5) / rows) * r.height;
      const el = document.elementFromPoint(x, y);
      if (!el || me.slot.contains(el) || el.closest(HOLE)) continue;
      // the viewport's own surroundings (the scene panel and its overlays) don't count
      if (el.closest("[data-native-pass]")) continue;
      return true;
    }
  return false;
}

/* ---------------- the frozen picture ---------------- */

async function freeze(me: Attached) {
  me.freezing = true;
  const shot = await desktop?.native?.snapshot().catch(() => null);
  me.freezing = false;
  if (at !== me) return;
  const c = me.frozen ?? document.createElement("canvas");
  c.className = "native-frozen";
  Object.assign(c.style, { position: "absolute", inset: "0", width: "100%", height: "100%", zIndex: "1", pointerEvents: "none" });
  if (shot && shot.width && shot.height) paint(c, shot);
  if (!c.isConnected) me.slot.append(c);
  me.frozen = c;
  track();
}
function paint(c: HTMLCanvasElement, shot: { width: number; height: number; data: Uint8Array }) {
  c.width = shot.width;
  c.height = shot.height;
  const ctx = c.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(shot.width, shot.height);
  img.data.set(shot.data.subarray(0, shot.width * shot.height * 4));
  // spark-rt's pixels have no alpha of their own
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  ctx.putImageData(img, 0, 0);
}
/** a setting changed while the picture is frozen: show what it looks like now */
let refreshTimer = 0;
function refreshFrozen(me: Attached) {
  window.clearTimeout(refreshTimer);
  let n = 0;
  const again = async () => {
    if (at !== me || !me.frozen) return;
    const shot = await desktop?.native?.snapshot().catch(() => null);
    if (at !== me || !me.frozen) return;
    if (shot && shot.width) paint(me.frozen, shot);
    if (++n < 12) refreshTimer = window.setTimeout(again, 120);
  };
  refreshTimer = window.setTimeout(again, 60);
}
function unfreeze(me: Attached, wait: boolean) {
  const c = me.frozen;
  me.frozen = null;
  if (!c) return;
  // spark-rt's window is back: the frozen picture goes once it has drawn
  if (wait) window.setTimeout(() => c.remove(), 120);
  else c.remove();
}
