/* Spark Motion: keyframes, easing and the state of every layer at a moment in time. Pure
   functions of (data, t), so the editor, live frames in Slides and Docs, the slideshow and the
   video export all draw the same thing. */

import { newId, type Ease, type Keyframe, type MotionData, type MotionLayer, type MotionProp, type Slide, type SlideElement } from "./types";

export const EASES: { id: Ease; label: string }[] = [
  { id: "linear", label: "Linear" },
  { id: "in", label: "Ease in" },
  { id: "out", label: "Ease out" },
  { id: "inOut", label: "Ease in-out" },
  { id: "spring", label: "Spring" },
  { id: "bounce", label: "Bounce" },
];

const bounceOut = (p: number) => {
  const n = 7.5625;
  const d = 2.75;
  if (p < 1 / d) return n * p * p;
  if (p < 2 / d) return n * (p -= 1.5 / d) * p + 0.75;
  if (p < 2.5 / d) return n * (p -= 2.25 / d) * p + 0.9375;
  return n * (p -= 2.625 / d) * p + 0.984375;
};
const springRaw = (p: number) => 1 - Math.exp(-6 * p) * Math.cos(12 * p);
const SPRING_END = springRaw(1);

export function ease(kind: Ease | undefined, p: number): number {
  const x = Math.min(1, Math.max(0, p));
  switch (kind) {
    case "linear":
      return x;
    case "in":
      return x * x * x;
    case "out":
      return 1 - (1 - x) ** 3;
    case "spring":
      return springRaw(x) / SPRING_END;
    case "bounce":
      return bounceOut(x);
    default:
      return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
  }
}

/* ---------------- values in between ---------------- */

export function parseColor(c: string | undefined): [number, number, number, number] | null {
  if (!c) return null;
  const s = c.trim();
  let m = /^#([0-9a-f]{3,4})$/i.exec(s);
  if (m) {
    const h = [...m[1]].map((x) => parseInt(x + x, 16));
    return [h[0], h[1], h[2], h.length > 3 ? h[3] / 255 : 1];
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s);
  if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16), m[2] ? parseInt(m[2], 16) / 255 : 1];
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(s);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ? (m[4].endsWith("%") ? parseFloat(m[4]) / 100 : Number(m[4])) : 1];
  return null;
}

const rgba = (c: [number, number, number, number]) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${Math.round(c[3] * 1000) / 1000})`;

function mixColor(a: string, b: string, p: number): string {
  const x = parseColor(a);
  const y = parseColor(b);
  if (!x || !y) return p < 0.5 ? a : b;
  return rgba([0, 1, 2, 3].map((i) => x[i] + (y[i] - x[i]) * p) as [number, number, number, number]);
}

const NUM = /-?\d*\.?\d+(?:e[-+]?\d+)?/gi;

/** two paths with the same commands blend point by point; others switch half way */
export function mixPath(a: string, b: string, p: number): string {
  const na = a.match(NUM) ?? [];
  const nb = b.match(NUM) ?? [];
  if (na.length !== nb.length || a.replace(NUM, "#") !== b.replace(NUM, "#")) return p < 0.5 ? a : b;
  let i = 0;
  return a.replace(NUM, () => {
    const v = Number(na[i]) + (Number(nb[i]) - Number(na[i])) * p;
    i++;
    return String(Math.round(v * 100) / 100);
  });
}

function mix(prop: MotionProp, a: number | string, b: number | string, p: number): number | string {
  if (typeof a === "number" && typeof b === "number") return a + (b - a) * p;
  if (prop === "path") return mixPath(String(a), String(b), p);
  if (prop === "fill" || prop === "stroke") return mixColor(String(a), String(b), p);
  const x = Number(a);
  const y = Number(b);
  if (Number.isFinite(x) && Number.isFinite(y)) return x + (y - x) * p;
  return p < 0.5 ? a : b;
}

/** a track's value at t (undefined: the track is empty) */
export function valueAt(keys: Keyframe[] | undefined, prop: MotionProp, t: number): number | string | undefined {
  if (!keys?.length) return undefined;
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    const n = keys[i + 1];
    if (t >= k.t && t <= n.t) return mix(prop, k.v, n.v, ease(k.ease, n.t === k.t ? 1 : (t - k.t) / (n.t - k.t)));
  }
  return last.v;
}

/** a layer as it is at t */
export interface LayerState {
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  scale: number;
  opacity: number;
  fill?: string;
  stroke?: string;
  d?: string;
  /** 0–1: how much of a line, text reveal or bar chart is drawn */
  draw: number;
  /** a counter's number */
  value: number;
}

export function stateAt(l: MotionLayer, t: number): LayerState {
  const tr = l.tracks ?? {};
  const n = (p: MotionProp, base: number) => {
    const v = valueAt(tr[p], p, t);
    return v === undefined ? base : Number(v);
  };
  const draw = Math.min(1, Math.max(0, n("draw", 1)));
  const from = l.from ?? 0;
  const to = l.to ?? 100;
  const v = valueAt(tr.value, "value", t);
  return {
    x: n("x", l.x),
    y: n("y", l.y),
    w: Math.max(0, n("w", l.w)),
    h: Math.max(0, n("h", l.h)),
    rot: n("rot", l.rot ?? 0),
    scale: n("scale", l.scale ?? 1),
    opacity: Math.min(1, Math.max(0, n("opacity", l.opacity ?? 1))),
    fill: (valueAt(tr.fill, "fill", t) as string | undefined) ?? l.fill,
    stroke: (valueAt(tr.stroke, "stroke", t) as string | undefined) ?? l.stroke,
    d: (valueAt(tr.path, "path", t) as string | undefined) ?? l.d,
    draw,
    value: v === undefined ? from + (to - from) * draw : Number(v),
  };
}

/** the moment that shows the most, for still previews: the most visible layers, early on a tie */
export function posterTime(m: MotionData): number {
  let best = 0;
  let most = -1;
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const t = (m.duration * i) / steps;
    let seen = 0;
    for (const l of m.layers) if (!l.hidden && l.shape !== "group") seen += Math.min(1, stateAt(l, t).opacity * 1.5) * (l.shape === "text" || l.shape === "counter" || l.shape === "bars" ? 2 : 1);
    if (seen > most + 0.01) {
      most = seen;
      best = t;
    }
  }
  return best;
}

export function formatCounter(l: MotionLayer, v: number): string {
  const dp = Math.max(0, Math.min(4, l.decimals ?? 0));
  const n = v.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return `${l.prefix ?? ""}${n}${l.suffix ?? ""}`;
}

/* ---------------- editing helpers ---------------- */

export const ANIMATABLE: { prop: MotionProp; label: string; for?: MotionLayer["shape"][] }[] = [
  { prop: "x", label: "X" },
  { prop: "y", label: "Y" },
  { prop: "w", label: "Width" },
  { prop: "h", label: "Height" },
  { prop: "rot", label: "Rotation" },
  { prop: "scale", label: "Scale" },
  { prop: "opacity", label: "Opacity" },
  { prop: "fill", label: "Colour" },
  { prop: "stroke", label: "Stroke colour" },
  { prop: "path", label: "Path (morph)", for: ["path"] },
  { prop: "draw", label: "Draw / reveal" },
  { prop: "value", label: "Number", for: ["counter"] },
];

/** the base value of a property, when it has no keys */
export function baseOf(l: MotionLayer, p: MotionProp): number | string {
  switch (p) {
    case "rot":
      return l.rot ?? 0;
    case "scale":
      return l.scale ?? 1;
    case "opacity":
      return l.opacity ?? 1;
    case "fill":
      return l.fill ?? "#ffffff";
    case "stroke":
      return l.stroke ?? "#ffffff";
    case "path":
      return l.d ?? "";
    case "draw":
      return 1;
    case "value":
      return l.to ?? 100;
    default:
      return l[p];
  }
}

/** a key set (or moved) on a track, kept in time order */
export function setKey(l: MotionLayer, p: MotionProp, t: number, v: number | string, e?: Ease): MotionLayer {
  const keys = [...(l.tracks?.[p] ?? [])].filter((k) => Math.abs(k.t - t) > 1);
  const old = l.tracks?.[p]?.find((k) => Math.abs(k.t - t) <= 1);
  keys.push({ t: Math.round(t), v, ease: e ?? old?.ease ?? "inOut" });
  keys.sort((a, b) => a.t - b.t);
  return { ...l, tracks: { ...l.tracks, [p]: keys } };
}

export function removeKey(l: MotionLayer, p: MotionProp, t: number): MotionLayer {
  const keys = (l.tracks?.[p] ?? []).filter((k) => Math.abs(k.t - t) > 1);
  const tracks = { ...l.tracks };
  if (keys.length) tracks[p] = keys;
  else delete tracks[p];
  return { ...l, tracks };
}

/** every key time of a layer (or of all layers) */
export function keyTimes(layers: MotionLayer[]): number[] {
  const set = new Set<number>();
  for (const l of layers) for (const keys of Object.values(l.tracks ?? {})) for (const k of keys ?? []) set.add(k.t);
  return [...set].sort((a, b) => a - b);
}

/** a layer's own children first-to-last, groups opened */
export function childrenOf(layers: MotionLayer[], parent: string | undefined): MotionLayer[] {
  return layers.filter((l) => (l.parent ?? undefined) === parent);
}

/* ---------------- new animations ---------------- */

export const MOTION_COLORS = ["#ff7a59", "#ffd166", "#06d6a0", "#4cc9f0", "#7b61ff", "#f72585", "#ffffff", "#111827"];

export function newMotion(extra: Partial<MotionData> = {}): MotionData {
  return { w: 1280, h: 720, fps: 30, duration: 4000, bg: "#0f1222", loop: true, layers: [], ...extra };
}

export function newLayer(shape: MotionLayer["shape"], at: Partial<MotionLayer> = {}): MotionLayer {
  const base: MotionLayer = { id: newId(), name: shape[0].toUpperCase() + shape.slice(1), shape, x: 640, y: 360, w: 220, h: 220, fill: "#4cc9f0" };
  if (shape === "text") Object.assign(base, { name: "Text", w: 720, h: 110, text: "Your words here", size: 64, weight: 700, color: "#ffffff", fill: undefined, font: "head" });
  if (shape === "badge") Object.assign(base, { name: "Badge", w: 300, h: 84, text: "New!", size: 32, weight: 700, color: "#111827", fill: "#ffd166", radius: 42 });
  if (shape === "counter") Object.assign(base, { name: "Counter", w: 520, h: 150, from: 0, to: 1000, size: 120, weight: 800, color: "#ffffff", fill: undefined, font: "head", tracks: { draw: [{ t: 0, v: 0, ease: "out" }, { t: 1600, v: 1 }] } });
  if (shape === "line" || shape === "arrow") Object.assign(base, { w: 360, h: 24, fill: undefined, stroke: "#ffffff", strokeW: 8 });
  if (shape === "path") Object.assign(base, { d: "M0 110 C 60 0, 160 0, 220 110 S 160 220, 0 110 Z", fill: "#7b61ff" });
  if (shape === "bars") Object.assign(base, { name: "Bar chart", w: 640, h: 360, values: [30, 55, 42, 80], labels: ["Q1", "Q2", "Q3", "Q4"], fill: "#4cc9f0", color: "#ffffff", tracks: { draw: [{ t: 0, v: 0, ease: "out" }, { t: 1400, v: 1 }] } });
  if (shape === "marker") Object.assign(base, { name: "Map marker", w: 80, h: 110, fill: "#f72585" });
  if (shape === "group") Object.assign(base, { name: "Group", fill: undefined, w: 400, h: 300 });
  if (shape === "rect") base.radius = 24;
  return { ...base, ...at };
}

const k = (t: number, v: number | string, e: Ease = "out"): Keyframe => ({ t, v, ease: e });

/** a whole scene from short pieces: what the AI and the templates build with */
export interface SceneSpec {
  /** ms the scene starts (default: one after another) */
  at?: number;
  /** ms it stays */
  hold?: number;
  title?: string;
  text?: string;
  points?: string[];
  counter?: { to: number; from?: number; prefix?: string; suffix?: string; decimals?: number; label?: string };
  bars?: { labels: string[]; values: number[]; title?: string };
  timeline?: string[];
  badge?: string;
  /** how the title comes in */
  style?: "rise" | "pop" | "type" | "slide";
}

/** layers for a series of scenes, each coming in and going out in turn */
export function buildScenes(scenes: SceneSpec[], opts: { w?: number; h?: number; accent?: string; fg?: string; bg?: string } = {}): MotionData {
  const W = opts.w ?? 1280;
  const H = opts.h ?? 720;
  const fg = opts.fg ?? "#ffffff";
  const accents = [opts.accent ?? "#4cc9f0", "#ffd166", "#ff7a59", "#06d6a0", "#7b61ff"];
  const layers: MotionLayer[] = [];
  let clock = 0;
  scenes.slice(0, 12).forEach((sc, i) => {
    const t0 = sc.at ?? clock;
    const hold = Math.max(1200, Math.min(12000, sc.hold ?? 2800));
    const t1 = t0 + hold;
    const last = i === Math.min(scenes.length, 12) - 1;
    const accent = opts.accent ?? accents[i % accents.length];
    const out = (l: MotionLayer, delay = 0): MotionLayer => {
      // in at t0 + delay, out (unless it's the last scene) at t1
      const tin = t0 + delay;
      const tr = { ...l.tracks };
      tr.opacity = [k(Math.max(0, tin - 1), 0), k(tin, 0), k(tin + 450, 1), ...(last ? [] : [k(t1 - 350, 1, "in"), k(t1, 0)])];
      return { ...l, opacity: 0, tracks: tr };
    };
    let y = H * 0.3;
    if (sc.badge) {
      layers.push(out(newLayer("badge", { name: `Badge ${i + 1}`, text: sc.badge, x: W / 2, y: H * 0.16, w: Math.min(520, 60 + sc.badge.length * 20), h: 64, size: 28, fill: accent, tracks: { scale: [k(t0, 0.4, "spring"), k(t0 + 700, 1)] } })));
    }
    if (sc.title) {
      const style = sc.style ?? (i === 0 ? "pop" : "rise");
      const size = sc.title.length > 40 ? 52 : 72;
      const l = newLayer("text", { name: `Title ${i + 1}`, text: sc.title, x: W / 2, y, w: W * 0.86, h: size * 1.6, size, color: fg, reveal: style === "type" ? "letters" : style === "rise" ? "words" : "none" });
      const tr: MotionLayer["tracks"] = {};
      if (style === "pop") tr.scale = [k(t0, 0.6, "spring"), k(t0 + 800, 1)];
      if (style === "rise" || style === "type") tr.draw = [k(t0, 0, "out"), k(t0 + (style === "type" ? 60 * sc.title.length : 900), 1)];
      if (style === "slide") tr.x = [k(t0, -W * 0.4, "out"), k(t0 + 700, W / 2)];
      if (style === "rise") tr.y = [k(t0, y + 40, "out"), k(t0 + 700, y)];
      layers.push(out({ ...l, tracks: tr }));
      y += size * 1.3;
    }
    if (sc.text) {
      layers.push(out(newLayer("text", { name: `Text ${i + 1}`, text: sc.text, x: W / 2, y: y + 20, w: W * 0.74, h: 120, size: 32, weight: 400, font: "body", color: fg, opacity: 0.85, reveal: "words", tracks: { draw: [k(t0 + 300, 0), k(t0 + 1400, 1)] } }), 250));
      y += 110;
    }
    if (sc.points?.length) {
      sc.points.slice(0, 5).forEach((p, j) => {
        const py = y + 30 + j * 64;
        layers.push(out(newLayer("ellipse", { name: `Dot ${i + 1}.${j + 1}`, x: W * 0.2, y: py, w: 18, h: 18, fill: accent, tracks: { scale: [k(t0 + 400 + j * 250, 0, "spring"), k(t0 + 1000 + j * 250, 1)] } }), 400 + j * 250));
        layers.push(out(newLayer("text", { name: `Point ${i + 1}.${j + 1}`, text: p, x: W * 0.2 + 30 + (W * 0.6) / 2, y: py, w: W * 0.6, h: 56, size: 34, weight: 500, font: "body", color: fg, tracks: { x: [k(t0 + 400 + j * 250, W * 0.2 + 70 + (W * 0.6) / 2), k(t0 + 1000 + j * 250, W * 0.2 + 30 + (W * 0.6) / 2)] } }), 400 + j * 250));
      });
    }
    if (sc.counter) {
      const c = sc.counter;
      layers.push(out(newLayer("counter", { name: `Counter ${i + 1}`, x: W / 2, y: y + 90, w: W * 0.84, h: 170, from: c.from ?? 0, to: c.to, prefix: c.prefix, suffix: c.suffix, decimals: c.decimals, size: 140, color: accent, tracks: { draw: [k(t0 + 200, 0, "out"), k(t0 + 1800, 1)] } }), 200));
      if (c.label) layers.push(out(newLayer("text", { name: `Counter label ${i + 1}`, text: c.label, x: W / 2, y: y + 200, w: W * 0.6, h: 60, size: 30, weight: 500, font: "body", color: fg }), 600));
    }
    if (sc.bars) {
      layers.push(out(newLayer("bars", { name: `Chart ${i + 1}`, labels: sc.bars.labels.slice(0, 10), values: sc.bars.values.slice(0, 10).map(Number), x: W / 2, y: y + 200, w: W * 0.6, h: H * 0.42, fill: accent, color: fg, tracks: { draw: [k(t0 + 300, 0, "out"), k(t0 + 1700, 1)] } }), 200));
    }
    if (sc.timeline?.length) {
      const n = Math.min(6, sc.timeline.length);
      const x0 = W * 0.14;
      const x1 = W * 0.86;
      const ly = y + 150;
      layers.push(out(newLayer("line", { name: `Timeline ${i + 1}`, x: W / 2, y: ly, w: x1 - x0, h: 8, stroke: fg, strokeW: 4, opacity: 0.6, tracks: { draw: [k(t0 + 200, 0, "inOut"), k(t0 + 1200, 1)] } }), 100));
      sc.timeline.slice(0, n).forEach((label, j) => {
        const px = n === 1 ? W / 2 : x0 + ((x1 - x0) * j) / (n - 1);
        const d = 500 + j * 220;
        layers.push(out(newLayer("ellipse", { name: `Stop ${i + 1}.${j + 1}`, x: px, y: ly, w: 28, h: 28, fill: accents[j % accents.length], tracks: { scale: [k(t0 + d, 0, "spring"), k(t0 + d + 600, 1)] } }), d));
        layers.push(out(newLayer("text", { name: `Stop label ${i + 1}.${j + 1}`, text: label, x: px, y: ly + (j % 2 ? -60 : 60), w: 240, h: 50, size: 26, weight: 600, font: "body", color: fg }), d + 100));
      });
    }
    clock = t1;
  });
  const duration = Math.max(2000, ...layers.flatMap((l) => Object.values(l.tracks ?? {}).flatMap((ks) => (ks ?? []).map((x) => x.t))));
  return newMotion({ w: W, h: H, bg: opts.bg ?? "#0f1222", duration: Math.min(120_000, duration + 600), layers });
}

/* ---------------- to Spark Slides: one slide per key moment, joined by Morph ---------------- */

const SHAPE_OF: Partial<Record<MotionLayer["shape"], SlideElement["shape"]>> = { rect: "round", ellipse: "ellipse", triangle: "triangle", star: "star", arrow: "arrow", line: "line" };

/** what Morph can carry: shapes and text */
export const morphable = (l: MotionLayer) => !!SHAPE_OF[l.shape] || l.shape === "text" || l.shape === "badge" || l.shape === "counter";

export function toMorphSlides(m: MotionData, maxSlides = 8): Slide[] {
  const layers = m.layers.filter((l) => morphable(l) && !l.hidden && !l.parent);
  let times = [0, ...keyTimes(layers)].filter((t, i, a) => a.indexOf(t) === i && t <= m.duration);
  // the moments where things have arrived: each key's end, at most maxSlides
  if (times.length > maxSlides) times = Array.from({ length: maxSlides }, (_, i) => times[Math.round((i * (times.length - 1)) / (maxSlides - 1))]);
  const sx = 1280 / m.w;
  const sy = 720 / m.h;
  return times.map((t, i) => {
    const elements: SlideElement[] = [];
    for (const l of layers) {
      const st = stateAt(l, t);
      if (st.opacity < 0.02) continue;
      const w = st.w * st.scale * sx;
      const h = st.h * st.scale * sy;
      const el: SlideElement = { id: newId(), kind: SHAPE_OF[l.shape] ? "shape" : "text", x: st.x * sx - w / 2, y: st.y * sy - h / 2, w, h, rot: st.rot || undefined, opacity: st.opacity < 1 ? st.opacity : undefined, morph: l.id };
      if (el.kind === "shape") {
        el.shape = SHAPE_OF[l.shape];
        el.fill = l.shape === "line" || l.shape === "arrow" ? (st.stroke ?? "#ffffff") : (st.fill ?? "#4cc9f0");
      } else {
        const txt = l.shape === "counter" ? formatCounter(l, st.value) : (l.text ?? "");
        el.html = txt.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>");
        el.size = Math.round((l.size ?? 40) * st.scale * sy);
        el.color = l.color ?? "#ffffff";
        el.weight = l.weight;
        el.align = "center";
        el.valign = "middle";
        el.font = l.font ?? "head";
        if (l.shape === "badge") {
          el.fill = st.fill;
          el.radius = l.radius;
        }
      }
      elements.push(el);
    }
    const next = times[i] - (times[i - 1] ?? 0);
    return { id: newId(), bg: m.bg, transition: i ? "morph" : "fade", speed: Math.max(300, Math.min(2000, next || 600)), elements };
  });
}

/* ---------------- text for the AI and search ---------------- */

export function describeMotion(m: MotionData): string {
  const lines = [`Stage ${m.w}×${m.h}, ${m.fps} fps, ${(m.duration / 1000).toFixed(1)} s${m.loop ? ", loops" : ""}, background ${m.bg}.`, `Layers (top of the list is drawn first):`];
  for (const l of m.layers) {
    const tracks = Object.entries(l.tracks ?? {})
      .filter(([, ks]) => ks?.length)
      .map(([p, ks]) => `${p}: ${ks!.map((x) => `${x.t}ms=${typeof x.v === "number" ? Math.round(x.v * 100) / 100 : x.v}${x.ease && x.ease !== "inOut" ? ` (${x.ease})` : ""}`).join(", ")}`);
    const what = l.text ? ` “${l.text.slice(0, 80)}”` : l.shape === "counter" ? ` ${l.prefix ?? ""}${l.from ?? 0}→${l.to ?? 100}${l.suffix ?? ""}` : l.shape === "bars" ? ` ${l.labels?.join("/")}: ${l.values?.join("/")}` : "";
    lines.push(`- ${l.id} ${l.shape} “${l.name}”${what} at ${Math.round(l.x)},${Math.round(l.y)} ${Math.round(l.w)}×${Math.round(l.h)}${l.fill ? ` fill ${l.fill}` : ""}${l.parent ? ` in ${l.parent}` : ""}${l.hidden ? " hidden" : ""}${tracks.length ? `\n    ${tracks.join("\n    ")}` : ""}`);
  }
  return lines.join("\n");
}
