/* The 3D sandbox, seen from the app: which conversation is in 2D or 3D, and the frame each scene
   runs in. A frame is kept alive while you look at something else, so a game doesn't start over
   when you open the Files tab, and an agent can keep playing. */

import { create } from "zustand";
import { desktop } from "@/core/platform";
import type { Files } from "@/core/workspace/vfs";
import { assetName, QUALITY, SCENE_FILE, SCRIPT_FILE, type AssetSpec, type AssetStats, type FrameStatus, type LoadArgs, type Quality, type SceneDoc, type SceneObject } from "@/sandbox3d/types";
import { sceneText } from "@/sandbox3d/scenes";
import { sendSettings, useNative } from "./native";

export type SandboxMode = "2d" | "3d";
export type SandboxTab = "scene" | "studio" | "timeline" | "players";

export interface Recording {
  id: string;
  name: string;
  url: string;
  type: string;
  bytes: number;
  seconds: number;
  at: number;
}

export interface Player {
  id: string;
  name: string;
  goal: string;
  /** a SparkBuddy whose instructions and model it uses */
  buddy?: string;
  /** the object it steers */
  object?: string;
  /** the side it plays, when the game has turns */
  side?: string;
  /** you, not an agent */
  human?: boolean;
}
export interface PlaySetup {
  players: Player[];
  /** most moves (or rounds) before it stops */
  limit: number;
}

interface SceneUi {
  status: FrameStatus | null;
  errors: string[];
  fatal: string | null;
  quality: Quality;
  tab: SandboxTab;
  /** the asset open in the studio */
  asset: string | null;
  stats: AssetStats | null;
  recordings: Recording[];
  setup: PlaySetup | null;
  gizmo: "translate" | "rotate" | "scale";
}
const BLANK: SceneUi = { status: null, errors: [], fatal: null, quality: QUALITY.realtime, tab: "scene", asset: null, stats: null, recordings: [], setup: null, gizmo: "translate" };

interface SandboxState {
  /** what was chosen; otherwise the files decide */
  modes: Record<string, SandboxMode>;
  ui: Record<string, SceneUi>;
  setMode(sid: string, mode: SandboxMode): void;
  patch(sid: string, p: Partial<SceneUi>): void;
}

const KEY = "spark.v5.sandbox";
const saved = (): Record<string, SandboxMode> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    return {};
  }
};

export const useSandbox = create<SandboxState>()((set) => ({
  modes: saved(),
  ui: {},
  setMode: (sid, mode) =>
    set((s) => {
      const modes = { ...s.modes, [sid]: mode };
      try {
        localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(modes).slice(-60))));
      } catch {
        /* only a convenience */
      }
      return { modes };
    }),
  patch: (sid, p) => set((s) => ({ ui: { ...s.ui, [sid]: { ...(s.ui[sid] ?? BLANK), ...p } } })),
}));

export const sceneUi = (sid: string): SceneUi => useSandbox.getState().ui[sid] ?? BLANK;
export const useSceneUi = (sid: string): SceneUi => useSandbox((s) => s.ui[sid] ?? BLANK);
export const modeFor = (chosen: SandboxMode | undefined, files: Files): SandboxMode => (!desktop ? "2d" : (chosen ?? (files[SCENE_FILE] ? "3d" : "2d")));
export const sandboxMode = (sid: string, files: Files): SandboxMode => modeFor(useSandbox.getState().modes[sid], files);

/* ---------------- files ↔ scene ---------------- */

export interface SceneFiles extends LoadArgs {
  problems: string[];
}

const parse = <T>(files: Files, path: string, problems: string[], empty: T): T => {
  const text = files[path]?.content;
  if (!text?.trim()) return empty;
  try {
    const v = JSON.parse(text);
    if (v && typeof v === "object" && !Array.isArray(v)) return v as T;
    problems.push(`${path}: must be a JSON object`);
  } catch (e) {
    problems.push(`${path}: ${(e as Error).message}`);
  }
  return empty;
};

export function readScene(files: Files): SceneFiles {
  const problems: string[] = [];
  const scene = parse<SceneDoc>(files, SCENE_FILE, problems, { objects: [] });
  if (!Array.isArray(scene.objects)) scene.objects = [];
  const assets: Record<string, AssetSpec> = {};
  for (const p of Object.keys(files)) {
    const name = assetName(p);
    if (name) assets[name] = parse<AssetSpec>(files, p, problems, { name, parts: [] });
  }
  return { scene, assets, script: files[SCRIPT_FILE]?.content ?? "", problems };
}

export { sceneText };

/** the next free id: crate, crate-2, crate-3 … */
export function freeId(objects: SceneObject[], base: string): string {
  const used = new Set(objects.map((o) => o.id));
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

/* ---------------- frames ---------------- */

type Waiting = { resolve: (v: any) => void; reject: (e: Error) => void; timer: number };
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>3D sandbox</title></head><body><script src="/sandbox3d.js"></script></body></html>`;
/** this many scenes stay loaded at once */
const KEEP = 2;

let engineCode: Promise<string> | null = null;
const loadEngine = () =>
  (engineCode ??= fetch("/sandbox3d.js").then(async (r) => {
    if (!r.ok) throw new Error("The 3D engine is missing from this installation.");
    return r.text();
  })).catch((e) => {
    engineCode = null;
    throw e;
  });

export class SceneFrame {
  readonly el: HTMLIFrameElement;
  private ready: Promise<void>;
  private isReady!: () => void;
  private failed!: (e: Error) => void;
  private waiting = new Map<number, Waiting>();
  private seq = 0;
  private last: LoadArgs | null = null;
  used = Date.now();
  onEvent: ((event: string, data: any) => void) | null = null;
  /** v8: where the engine's messages for the native renderer go (state/native.ts), and whether the engine draws with it */
  nativeSink: ((type: number, data: ArrayBuffer) => void) | null = null;
  nativeView: ((on: boolean) => void) | null = null;

  constructor(readonly sid: string) {
    this.el = document.createElement("iframe");
    this.el.title = "3D sandbox";
    this.el.setAttribute("sandbox", "allow-scripts allow-pointer-lock");
    this.el.allow = "fullscreen; gamepad";
    this.el.className = "scene-frame";
    this.ready = new Promise((res, rej) => {
      this.isReady = res;
      this.failed = rej;
    });
    this.ready.catch(() => {});
    window.addEventListener("message", this.hear);
    park(this.el);
    void this.start();
  }

  private async start() {
    try {
      const code = await loadEngine();
      const url = await desktop!.publishPreview(`scene:${this.sid}`, { files: { "index.html": PAGE, "sandbox3d.js": code }, entry: "index.html", root: null, base: "" });
      this.el.src = `${url}/`;
      window.setTimeout(() => this.failed(new Error("The 3D sandbox didn't start.")), 20_000);
    } catch (e) {
      this.failed(e as Error);
      useSandbox.getState().patch(this.sid, { fatal: (e as Error).message });
    }
  }

  private hear = (e: MessageEvent) => {
    if (!this.el.contentWindow || e.source !== this.el.contentWindow || e.data?.__spark3d !== 1) return;
    const m = e.data as { id?: number; ok?: boolean; value?: unknown; error?: string; event?: string; data?: any };
    if (m.event) return this.event(m.event, m.data);
    const w = this.waiting.get(m.id ?? -1);
    if (!w) return;
    this.waiting.delete(m.id!);
    window.clearTimeout(w.timer);
    if (m.ok) w.resolve(m.value);
    else w.reject(new Error(m.error ?? "The sandbox couldn't do that."));
  };

  private event(event: string, data: any) {
    if (event === "native") {
      if (data && data.data instanceof ArrayBuffer) this.nativeSink?.(Number(data.type), data.data);
      return;
    }
    if (event === "nativeView") {
      this.nativeView?.(!!data);
      return;
    }
    const { patch } = useSandbox.getState();
    if (event === "ready") {
      // the camera's field of view first: loading a scene puts the camera home with it
      this.sendView();
      // a frame that was moved the hard way starts over: give it everything again
      if (this.last) {
        this.post(0, "load", this.last);
        this.post(0, "quality", sceneUi(this.sid).quality);
        // the native renderer was drawing it: it draws again, from scratch
        if (this.nativeSink) this.post(0, "native", { on: true });
      }
      this.isReady();
      patch(this.sid, { fatal: null });
    } else if (event === "status") patch(this.sid, { status: data });
    else if (event === "error") patch(this.sid, { errors: [...sceneUi(this.sid).errors.filter((x) => x !== data), String(data)].slice(-8) });
    else if (event === "fatal") {
      patch(this.sid, { fatal: String(data) });
      this.failed(new Error(String(data)));
    }
    this.onEvent?.(event, data);
  }

  /** the person's view settings (Graphics, Camera): the field of view, the same in both renderers */
  sendView() {
    this.post(0, "view", { fov: useNative.getState().prefs.fov });
  }

  private post(id: number, cmd: string, args: unknown) {
    this.el.contentWindow?.postMessage({ __spark3d: 1, id, cmd, args }, "*");
  }

  /** a message that needs no answer (v8: mouse input from the native renderer) */
  tell(cmd: string, args: unknown = {}) {
    this.post(0, cmd, args);
  }

  async call<T = any>(cmd: string, args: unknown = {}, ms = 30_000): Promise<T> {
    this.used = Date.now();
    await this.ready;
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error("The 3D sandbox didn't answer in time."));
      }, ms);
      this.waiting.set(id, { resolve, reject, timer });
      this.post(id, cmd, args);
    });
  }

  /** what the files say now */
  async sync(files: Files): Promise<{ errors: string[] }> {
    const { problems, ...args } = readScene(files);
    // a file that's half written isn't a reason to empty the scene
    if (problems.some((p) => p.startsWith(SCENE_FILE)) && this.last) args.scene = this.last.scene;
    this.last = structuredClone(args);
    const r = await this.call<{ errors: string[] }>("load", args);
    const errors = [...problems, ...r.errors];
    const ui = sceneUi(this.sid);
    if (errors.join("\n") !== ui.errors.join("\n")) useSandbox.getState().patch(this.sid, { errors });
    return { errors };
  }
  /** a change the frame already made itself */
  remember(files: Files) {
    const { problems, ...args } = readScene(files);
    if (!problems.length) this.last = args;
  }

  close() {
    window.removeEventListener("message", this.hear);
    for (const w of this.waiting.values()) {
      window.clearTimeout(w.timer);
      w.reject(new Error("The 3D sandbox was closed."));
    }
    this.waiting.clear();
    this.failed(new Error("The 3D sandbox was closed."));
    this.el.remove();
  }
}

/* a place off screen for frames nobody is looking at */
let lot: HTMLElement | null = null;
function park(el: HTMLElement) {
  if (!lot) {
    lot = document.createElement("div");
    lot.className = "scene-lot";
    lot.setAttribute("aria-hidden", "true");
    document.body.append(lot);
  }
  moveTo(lot, el);
}
/** move a frame without reloading it */
export function moveTo(parent: Element, el: Element) {
  if (el.parentNode === parent) return;
  const p = parent as Element & { moveBefore?: (n: Element, ref: Node | null) => void };
  if (p.moveBefore && el.isConnected && parent.isConnected) {
    try {
      p.moveBefore(el, null);
      return;
    } catch {
      /* the slow way */
    }
  }
  parent.append(el);
}
export const parkFrame = (f: SceneFrame) => park(f.el);

const frames = new Map<string, SceneFrame>();
// a new field of view goes to every scene at once, live
useNative.subscribe((s, before) => {
  if (s.prefs.fov !== before.prefs.fov) for (const f of frames.values()) f.sendView();
});
export const existingFrame = (sid: string) => frames.get(sid) ?? null;
export function sceneFrame(sid: string): SceneFrame {
  let f = frames.get(sid);
  if (!f) {
    f = new SceneFrame(sid);
    frames.set(sid, f);
    const others = [...frames.values()].filter((x) => x !== f && x.el.parentElement === lot).sort((a, b) => a.used - b.used);
    while (frames.size > KEEP && others.length) closeFrame(others.shift()!.sid);
  }
  f.used = Date.now();
  return f;
}
export function closeFrame(sid: string) {
  frames.get(sid)?.close();
  frames.delete(sid);
  const ui = useSandbox.getState().ui[sid];
  if (ui) useSandbox.getState().patch(sid, { status: null, fatal: null });
}

/* ---------------- things several places do ---------------- */

export async function applyQuality(sid: string, q: Partial<Quality>): Promise<{ available: boolean }> {
  const now = sceneUi(sid).quality;
  const next: Quality = q.mode && q.mode !== now.mode ? { ...QUALITY[q.mode], ...q } : { ...now, ...q };
  const clean: Quality = { mode: next.mode in QUALITY ? next.mode : "realtime", rays: Math.max(1, Math.min(16, Math.round(next.rays) || 1)), samples: Math.max(1, Math.min(4000, Math.round(next.samples) || 1)), bounces: Math.max(1, Math.min(16, Math.round(next.bounces) || 1)) };
  useSandbox.getState().patch(sid, { quality: clean });
  sendSettings();
  return sceneFrame(sid).call("quality", clean);
}

export async function recordScene(sid: string, o: { seconds?: number; timeline?: boolean; width?: number; height?: number; format?: string; name?: string }): Promise<Recording> {
  const length = o.timeline ? sceneUi(sid).status?.timeline.duration || 180 : o.seconds ?? 180;
  const r = await sceneFrame(sid).call<{ data: ArrayBuffer; type: string; seconds: number }>("record", o, (length + 40) * 1000);
  const ext = r.type.includes("mp4") ? "mp4" : "webm";
  const base = (o.name || "scene").replace(/\.(mp4|webm)$/i, "").replace(/[^\w -]+/g, "").trim() || "scene";
  const rec: Recording = { id: Math.random().toString(36).slice(2, 9), name: `${base}.${ext}`, url: URL.createObjectURL(new Blob([r.data], { type: r.type })), type: r.type, bytes: r.data.byteLength, seconds: Math.round(r.seconds * 10) / 10, at: Date.now() };
  const list = [rec, ...sceneUi(sid).recordings];
  for (const old of list.slice(8)) URL.revokeObjectURL(old.url);
  useSandbox.getState().patch(sid, { recordings: list.slice(0, 8) });
  return rec;
}
export const stopRecording = (sid: string) => sceneFrame(sid).call("stopRecording");

export async function openAsset(sid: string, name: string | null, spec: AssetSpec | null): Promise<AssetStats | null> {
  const stats = await sceneFrame(sid).call<AssetStats | null>("studio", { spec });
  useSandbox.getState().patch(sid, { asset: spec ? name : null, stats });
  return stats;
}
