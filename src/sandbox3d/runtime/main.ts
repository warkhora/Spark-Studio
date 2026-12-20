/* The frame's side of the conversation with the app: requests in, answers and events out. */

import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import type { AssetSpec, ControlOp, LoadArgs, Quality, StudioView } from "../types";
import { buildAsset, toClip } from "./build";
import { Engine } from "./engine";

const style = document.createElement("style");
style.textContent = `
html,body{margin:0;height:100%;background:#d9dade;overflow:hidden;font:500 14px/1.45 system-ui,sans-serif}
#view{position:fixed;inset:0}
#view canvas{display:block;width:100%;height:100%;outline:none;object-fit:contain}
#gfx{position:fixed;left:10px;bottom:8px;padding:3px 8px;border-radius:7px;background:rgb(0 0 0/.42);color:rgb(255 255 255/.82);font:500 11px/1.4 system-ui,sans-serif;pointer-events:none;white-space:nowrap;max-width:calc(100% - 20px);overflow:hidden;text-overflow:ellipsis}
#hud{position:fixed;left:14px;top:12px;max-width:60%;white-space:pre-wrap;color:#fff;text-shadow:0 1px 3px rgb(0 0 0/.65),0 0 1px rgb(0 0 0/.7);pointer-events:none}`;
document.head.append(style);
const view = document.createElement("div");
view.id = "view";
const canvas = document.createElement("canvas");
canvas.tabIndex = 0;
view.append(canvas);
const hud = document.createElement("div");
hud.id = "hud";
const gfx = document.createElement("div");
gfx.id = "gfx";
document.body.append(view, hud, gfx);

const post = (m: Record<string, unknown>, transfer: Transferable[] = []) => parent.postMessage({ __spark3d: 1, ...m }, "*", transfer);
const emit = (event: string, data?: unknown) => post({ event, data });

let engine: Engine;
try {
  engine = new Engine(canvas, hud);
} catch (e) {
  emit("fatal", `3D graphics aren't available on this computer (${(e as Error).message}).`);
  throw e;
}
engine.emit = (event, data) => {
  // v8: the in-frame badge shows while WebGL draws, the app's own while the native renderer does
  if (event === "nativeView") gfx.hidden = !!data;
  emit(event, data);
};
addEventListener("error", (e) => engine.fail("scene.js", e.error ?? e.message));
addEventListener("unhandledrejection", (e) => engine.fail("scene.js", e.reason));
canvas.addEventListener("webglcontextlost", (e) => {
  e.preventDefault();
  emit("fatal", "The graphics card stopped answering. Reload the sandbox; a lower quality may help.");
});

/* ---------------- recording ---------------- */

let recorder: MediaRecorder | null = null;
const TYPES = ["video/mp4;codecs=avc1.640028", "video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];

/** resolves with the finished video */
function record(o: { seconds?: number; timeline?: boolean; width?: number; height?: number; format?: string }): Promise<{ data: ArrayBuffer; type: string; seconds: number }> {
  if (recorder) return Promise.reject(new Error("Already recording."));
  const order = o.format === "webm" ? [...TYPES].reverse() : TYPES;
  const type = order.find((t) => MediaRecorder.isTypeSupported(t));
  if (!type) return Promise.reject(new Error("This computer can't record video."));
  return new Promise((resolve, reject) => {
    const even = (n: number) => Math.round(n / 2) * 2;
    engine.lockSize({ w: even(Math.min(1920, o.width ?? 1280)), h: even(Math.min(1080, o.height ?? 720)) });
    engine.recording = true;
    engine.select(null);
    engine.draw();
    const r = new MediaRecorder(canvas.captureStream(60), { mimeType: type, videoBitsPerSecond: 14_000_000 });
    const chunks: Blob[] = [];
    const started = performance.now();
    recorder = r;
    const done = () => {
      recorder = null;
      engine.recording = false;
      engine.lockSize(null);
      emit("recording", false);
    };
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onerror = () => {
      done();
      reject(new Error("The recording failed."));
    };
    r.onstop = () => {
      const seconds = (performance.now() - started) / 1000;
      done();
      void new Blob(chunks, { type }).arrayBuffer().then((data) => resolve({ data, type: type.split(";")[0], seconds }), reject);
    };
    r.start(250);
    emit("recording", true);
    const length = o.timeline ? engine.doc.timeline?.duration ?? 0 : o.seconds;
    if (o.timeline) engine.playTimeline(true, 0);
    if (length) setTimeout(() => recorder === r && r.state !== "inactive" && r.stop(), Math.min(180, length) * 1000 + 150);
  });
}

/* ---------------- the native renderer (v8, Windows) ---------------- */

// spark-rt's window lies over this frame and sends the mouse back here; synthetic pointers
// have no real capture, so capturing them must not throw (OrbitControls, TransformControls)
for (const k of ["setPointerCapture", "releasePointerCapture"] as const) {
  const real = canvas[k].bind(canvas);
  canvas[k] = (id: number) => {
    try {
      real(id);
    } catch {
      /* a pointer from spark-rt */
    }
  };
}
interface NativeInput {
  e: "down" | "up" | "move" | "enter" | "leave" | "cancel" | "dblclick" | "wheel";
  b: number;
  bs: number;
  x: number;
  y: number;
  dx?: number;
  dy?: number;
  shift?: boolean;
  ctrl?: boolean;
  alt?: boolean;
}
function nativeInput(a: NativeInput) {
  const r = canvas.getBoundingClientRect();
  const clientX = r.left + a.x * r.width, clientY = r.top + a.y * r.height;
  const base = { clientX, clientY, screenX: clientX, screenY: clientY, bubbles: true, cancelable: true, composed: true, view: window, shiftKey: !!a.shift, ctrlKey: !!a.ctrl, altKey: !!a.alt, buttons: a.bs | 0 };
  if (a.e === "wheel") {
    canvas.dispatchEvent(new WheelEvent("wheel", { ...base, deltaX: a.dx ?? 0, deltaY: a.dy ?? 0, deltaMode: 0 }));
    return;
  }
  const p: PointerEventInit = { ...base, button: a.b, pointerId: 1, pointerType: "mouse", isPrimary: true, width: 1, height: 1, pressure: a.bs ? 0.5 : 0 };
  const fire = (type: string, init: PointerEventInit = p) => canvas.dispatchEvent(type.startsWith("pointer") ? new PointerEvent(type, init) : new MouseEvent(type, init));
  switch (a.e) {
    case "down":
      fire("pointerdown");
      fire("mousedown");
      break;
    case "up":
      fire("pointerup");
      fire("mouseup");
      if (a.b === 2) fire("contextmenu");
      break;
    case "move":
      fire("pointermove", { ...p, button: -1 });
      fire("mousemove", { ...p, button: 0 });
      break;
    case "enter":
      fire("pointerover", { ...p, button: -1 });
      fire("pointerenter", { ...p, button: -1, bubbles: false });
      break;
    case "leave":
      fire("pointerout", { ...p, button: -1 });
      fire("pointerleave", { ...p, button: -1, bubbles: false });
      break;
    case "cancel":
      fire("pointercancel", { ...p, button: -1 });
      break;
    case "dblclick":
      fire("dblclick", { ...p, button: 0 });
      break;
  }
}

/* ---------------- requests ---------------- */

type Args = Record<string, any>;
const commands: Record<string, (a: Args) => unknown> = {
  load: (a) => {
    engine.load(a as unknown as LoadArgs);
    return { errors: engine.errors };
  },
  play: () => engine.play(),
  pause: () => engine.pause(),
  reset: () => engine.reset(),
  quality: (a) => {
    engine.setQuality(a as Partial<Quality>);
    return { available: engine.canTrace };
  },
  select: (a) => engine.select(a.id ?? null),
  gizmo: (a) => engine.gizmoMode(a.mode),
  home: () => engine.homeCamera(),
  view: (a) => engine.setView({ fov: Number(a.fov) }),
  camera: () => ({ position: engine.camera.position.toArray().map((x) => Math.round(x * 100) / 100), target: engine.orbit.target.toArray().map((x) => Math.round(x * 100) / 100), fov: engine.camera.fov }),
  transform: (a) => {
    const o = engine.objs.get(a.id);
    if (!o) return null;
    const deg = (x: number) => Math.round((x * 1800) / Math.PI) / 10;
    return { position: o.node.position.toArray(), rotation: [deg(o.node.rotation.x), deg(o.node.rotation.y), deg(o.node.rotation.z)], scale: o.node.scale.toArray() };
  },
  seek: (a) => engine.seek(Number(a.time) || 0),
  timeline: (a) => engine.playTimeline(!!a.playing, a.from),
  inspect: (a) => engine.inspect(a.ids),
  control: (a) => engine.control((Array.isArray(a.ops) ? a.ops : []) as ControlOp[]),
  picture: (a) => engine.picture(a.type, a.samples, a.width),
  status: () => engine.status(),
  studio: (a) => engine.openStudio((a.spec as AssetSpec) ?? null, !!a.keep),
  look: (a) => engine.studioLook(a.view as StudioView, a.part ?? null),
  studioAnimate: (a) => engine.studioAnimate(a.name ?? null),
  record: (a) => record(a),
  stopRecording: () => {
    if (recorder && recorder.state !== "inactive") recorder.stop();
  },
  /** v8: draw with Spark's native renderer (messages go to the app, which passes them to spark-rt) */
  native: (a) => {
    engine.setNative(a.on ? (type, data) => post({ event: "native", data: { type, data } }, [data]) : null);
    if (!a.on) gfx.hidden = false;
  },
  nativeReset: () => engine.resetNative(),
  nativeInput: (a) => nativeInput(a as NativeInput),
  glb: async (a) => {
    const spec = a.spec as AssetSpec | undefined;
    let root: THREE.Object3D;
    let animations: THREE.AnimationClip[] = [];
    if (spec) {
      const built = buildAsset(spec);
      animations = built.animations.map((x) => toClip(built.parts, x));
      root = built.group;
    } else {
      root = new THREE.Group();
      for (const o of engine.objs.values()) if (o.node.parent === engine.scene) root.add(o.node.clone(true));
    }
    const out = (await new GLTFExporter().parseAsync(root, { binary: true, animations })) as ArrayBuffer;
    return { data: out };
  },
};

addEventListener("message", async (e) => {
  if (e.source !== parent || !e.data || e.data.__spark3d !== 1 || typeof e.data.cmd !== "string") return;
  const { id, cmd, args } = e.data as { id: number; cmd: string; args?: Args };
  try {
    const run = Object.hasOwn(commands, cmd) ? commands[cmd] : null;
    if (!run) throw new Error(`Unknown command ${cmd}`);
    const value = (await run(args ?? {})) as { data?: unknown } | undefined;
    const moved = value && value.data instanceof ArrayBuffer ? [value.data] : [];
    post({ id, ok: true, value }, moved);
  } catch (err) {
    post({ id, ok: false, error: (err as Error)?.message ?? String(err) });
  }
});

const MODE = { realtime: "Real time", ray: "Ray traced", path: "Path traced" } as const;
let last = "";
setInterval(() => {
  const s = engine.status();
  // what draws it, on which card, how fast (v7.8)
  const g = s.gfx;
  const line = [g ? `${g.api} · ${g.backend} · ${g.gpu}` : "", MODE[engine.quality.mode], s.tracing && s.spp ? `${s.spp} ray${s.spp > 1 ? "s" : ""}/px` : "", `${s.fps} fps`].filter(Boolean).join(" · ");
  if (gfx.textContent !== line) gfx.textContent = line;
  const key = JSON.stringify(s);
  if (key === last) return;
  last = key;
  emit("status", s);
}, 250);

engine.frame();
emit("ready");
