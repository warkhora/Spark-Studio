/* Draws a Spark Motion animation at a moment in time on a 2D canvas. The editor, live frames
   in Slides and Docs, the slideshow and the video and GIF exports all use this. */

import { formatCounter, stateAt, type LayerState } from "@/core/cowork/motion";
import type { MotionData, MotionLayer } from "@/core/cowork/types";

const FONTS = {
  head: "'Space Grotesk', 'Inter', 'Segoe UI', system-ui, sans-serif",
  body: "'Inter', 'Segoe UI', system-ui, sans-serif",
  mono: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
};

const pathLength = new Map<string, number>();
function lengthOf(d: string): number {
  let n = pathLength.get(d);
  if (n !== undefined) return n;
  try {
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", d);
    n = p.getTotalLength();
  } catch {
    n = 1000;
  }
  if (pathLength.size > 500) pathLength.clear();
  pathLength.set(d, n);
  return n;
}

const paths = new Map<string, Path2D>();
function path2d(d: string): Path2D {
  let p = paths.get(d);
  if (!p) {
    try {
      p = new Path2D(d);
    } catch {
      p = new Path2D();
    }
    if (paths.size > 500) paths.clear();
    paths.set(d, p);
  }
  return p;
}

function fillStyle(ctx: CanvasRenderingContext2D, l: MotionLayer, st: LayerState): string | CanvasGradient | undefined {
  if (!st.fill) return undefined;
  if (!l.fill2) return st.fill;
  const g = ctx.createLinearGradient(-st.w / 2, -st.h / 2, st.w / 2, st.h / 2);
  g.addColorStop(0, st.fill);
  g.addColorStop(1, l.fill2);
  return g;
}

function rounded(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, rr);
}

function star(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? 0.42 : 1;
    const x = (Math.cos(a) * r * w) / 2;
    const y = (Math.sin(a) * r * h) / 2 + h * 0.05;
    if (i) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  }
  ctx.closePath();
}

/** lines of text that fit in a width */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.split(/(\s+)/);
    let line = "";
    for (const w of words) {
      const next = line + w;
      if (line && ctx.measureText(next.trimEnd()).width > width) {
        out.push(line.trimEnd());
        line = w.trimStart();
      } else line = next;
    }
    out.push(line.trimEnd());
  }
  return out;
}

function text(ctx: CanvasRenderingContext2D, l: MotionLayer, st: LayerState, body: string, oneLine = false) {
  let size = l.size ?? 48;
  const font = (px: number) => `${l.weight ?? 700} ${px}px ${FONTS[l.font ?? "head"]}`;
  ctx.font = font(size);
  if (oneLine) {
    // numbers never wrap: they shrink to fit the box instead
    const wide = ctx.measureText(body).width;
    const room = Math.max(40, st.w);
    if (wide > room) {
      size = Math.max(8, (size * room) / wide);
      ctx.font = font(size);
    }
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = l.color ?? "#ffffff";
  const lines = oneLine ? [body] : wrap(ctx, body, Math.max(40, st.w));
  const lh = size * 1.18;
  const y0 = -((lines.length - 1) * lh) / 2;
  const reveal = l.reveal ?? "none";
  const p = st.draw;
  if (reveal === "none" || p >= 1) {
    lines.forEach((ln, i) => ctx.fillText(ln, 0, y0 + i * lh));
    return;
  }
  if (reveal === "letters") {
    const total = lines.reduce((s, x) => s + x.length, 0);
    let left = Math.floor(total * p);
    lines.forEach((ln, i) => {
      if (left <= 0) return;
      const shown = ln.slice(0, left);
      left -= ln.length;
      const full = ctx.measureText(ln).width;
      ctx.textAlign = "left";
      ctx.fillText(shown, -full / 2, y0 + i * lh);
    });
    ctx.textAlign = "center";
    return;
  }
  // words or lines rise and fade in one after another
  const units: { s: string; line: number; x: number }[] = [];
  lines.forEach((ln, i) => {
    if (reveal === "lines") return units.push({ s: ln, line: i, x: 0 });
    const full = ctx.measureText(ln).width;
    let x = -full / 2;
    for (const w of ln.split(/(\s+)/)) {
      const wd = ctx.measureText(w).width;
      if (w.trim()) units.push({ s: w, line: i, x: x + wd / 2 });
      x += wd;
    }
  });
  const n = units.length || 1;
  const base = ctx.globalAlpha;
  units.forEach((u, i) => {
    const q = Math.min(1, Math.max(0, p * (n + 2) - i) / 3);
    if (q <= 0) return;
    ctx.globalAlpha = base * q;
    ctx.fillText(u.s, u.x, y0 + u.line * lh + (1 - q) * size * 0.4);
  });
  ctx.globalAlpha = base;
}

function shape(ctx: CanvasRenderingContext2D, l: MotionLayer, st: LayerState) {
  const { w, h } = st;
  const fill = fillStyle(ctx, l, st);
  const stroke = () => {
    if (st.stroke && (l.strokeW ?? 0) > 0) {
      ctx.strokeStyle = st.stroke;
      ctx.lineWidth = l.strokeW ?? 2;
      ctx.stroke();
    }
  };
  switch (l.shape) {
    case "rect":
      rounded(ctx, -w / 2, -h / 2, w, h, l.radius ?? 0);
      if (fill) (ctx.fillStyle = fill), ctx.fill();
      stroke();
      return;
    case "ellipse":
      ctx.beginPath();
      ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
      if (fill) (ctx.fillStyle = fill), ctx.fill();
      stroke();
      return;
    case "triangle":
      ctx.beginPath();
      ctx.moveTo(0, -h / 2);
      ctx.lineTo(w / 2, h / 2);
      ctx.lineTo(-w / 2, h / 2);
      ctx.closePath();
      if (fill) (ctx.fillStyle = fill), ctx.fill();
      stroke();
      return;
    case "star":
      star(ctx, w, h);
      if (fill) (ctx.fillStyle = fill), ctx.fill();
      stroke();
      return;
    case "line":
    case "arrow": {
      const len = w * st.draw;
      const lw = l.strokeW ?? 6;
      ctx.strokeStyle = st.stroke ?? st.fill ?? "#ffffff";
      ctx.lineWidth = lw;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-w / 2, 0);
      ctx.lineTo(-w / 2 + len, 0);
      ctx.stroke();
      if (l.shape === "arrow" && st.draw > 0.05) {
        const hx = -w / 2 + len;
        const hs = Math.max(12, lw * 3);
        ctx.fillStyle = st.stroke ?? st.fill ?? "#ffffff";
        ctx.beginPath();
        ctx.moveTo(hx + lw / 2, 0);
        ctx.lineTo(hx - hs, -hs * 0.65);
        ctx.lineTo(hx - hs, hs * 0.65);
        ctx.closePath();
        ctx.fill();
      }
      return;
    }
    case "path": {
      if (!st.d) return;
      ctx.translate(-w / 2, -h / 2);
      // a path drawn with keys made for its own box: scale it to the layer
      const p = path2d(st.d);
      if (st.draw < 1) {
        const len = lengthOf(st.d);
        ctx.setLineDash([len * st.draw, len]);
        ctx.strokeStyle = st.stroke ?? st.fill ?? "#ffffff";
        ctx.lineWidth = l.strokeW || 4;
        ctx.lineCap = "round";
        ctx.stroke(p);
        ctx.setLineDash([]);
        if (fill && st.draw > 0.6) {
          ctx.globalAlpha *= (st.draw - 0.6) / 0.4;
          ctx.fillStyle = fill;
          ctx.fill(p);
        }
        return;
      }
      if (fill) (ctx.fillStyle = fill), ctx.fill(p);
      if (st.stroke && (l.strokeW ?? 0) > 0) {
        ctx.strokeStyle = st.stroke;
        ctx.lineWidth = l.strokeW ?? 2;
        ctx.stroke(p);
      }
      return;
    }
    case "text":
      if (fill) {
        rounded(ctx, -w / 2, -h / 2, w, h, l.radius ?? 0);
        ctx.fillStyle = fill;
        ctx.fill();
      }
      text(ctx, l, st, l.text ?? "");
      return;
    case "badge":
      rounded(ctx, -w / 2, -h / 2, w, h, l.radius ?? h / 2);
      ctx.fillStyle = fill ?? "#ffd166";
      ctx.fill();
      stroke();
      ctx.shadowColor = "transparent";
      text(ctx, { ...l, reveal: "none" }, st, l.text ?? "");
      return;
    case "counter":
      text(ctx, { ...l, reveal: "none" }, st, formatCounter(l, st.value), true);
      return;
    case "bars": {
      const vals = l.values ?? [];
      const labels = l.labels ?? [];
      if (!vals.length) return;
      const max = Math.max(1, ...vals.map((v) => Math.abs(v)));
      const labelH = labels.length ? 34 : 0;
      const gap = w / vals.length;
      const bw = gap * 0.62;
      const top = -h / 2;
      const bottom = h / 2 - labelH;
      ctx.strokeStyle = l.color ?? "#ffffff";
      ctx.globalAlpha *= 0.35;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-w / 2, bottom);
      ctx.lineTo(w / 2, bottom);
      ctx.stroke();
      ctx.globalAlpha /= 0.35;
      vals.forEach((v, i) => {
        // each bar grows a little after the one before
        const q = Math.min(1, Math.max(0, st.draw * (vals.length * 0.5 + 1) - i * 0.5));
        const bh = ((bottom - top - 30) * Math.abs(v) * q) / max;
        const x = -w / 2 + gap * i + (gap - bw) / 2;
        ctx.fillStyle = fill ?? "#4cc9f0";
        rounded(ctx, x, bottom - bh, bw, bh, Math.min(8, bw / 4));
        ctx.fill();
        ctx.fillStyle = l.color ?? "#ffffff";
        ctx.font = `600 ${Math.max(12, Math.min(26, bw * 0.32))}px ${FONTS.body}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        if (q > 0.05) {
          const base = ctx.globalAlpha;
          ctx.globalAlpha = base * q;
          ctx.fillText(String(Math.round(v * q * 10) / 10), x + bw / 2, bottom - bh - 6);
          ctx.globalAlpha = base;
        }
        if (labels[i]) {
          ctx.textBaseline = "top";
          ctx.globalAlpha *= 0.8;
          ctx.fillText(labels[i], x + bw / 2, bottom + 8);
          ctx.globalAlpha /= 0.8;
        }
      });
      return;
    }
    case "marker": {
      // a pin: round head, point at the bottom centre (which is the layer's y + h/2)
      const r = w / 2;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.bezierCurveTo(-r * 0.35, h / 2 - h * 0.28, -r, -h / 2 + r * 1.55, -r, -h / 2 + r);
      ctx.arc(0, -h / 2 + r, r, Math.PI, 0);
      ctx.bezierCurveTo(r, -h / 2 + r * 1.55, r * 0.35, h / 2 - h * 0.28, 0, h / 2);
      ctx.closePath();
      ctx.fillStyle = fill ?? "#f72585";
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.beginPath();
      ctx.arc(0, -h / 2 + r, r * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      return;
    }
    default:
      return;
  }
}

function paintLayer(ctx: CanvasRenderingContext2D, all: MotionLayer[], l: MotionLayer, t: number) {
  if (l.hidden) return;
  const st = stateAt(l, t);
  if (st.opacity <= 0.001 || st.scale === 0) return;
  ctx.save();
  ctx.translate(st.x, st.y);
  if (st.rot) ctx.rotate((st.rot * Math.PI) / 180);
  if (st.scale !== 1) ctx.scale(st.scale, st.scale);
  ctx.globalAlpha *= st.opacity;
  if (l.shape === "group") {
    // children are placed on the stage; the group's movement carries them
    ctx.translate(-l.x, -l.y);
    for (const c of all) if (c.parent === l.id) paintLayer(ctx, all, c, t);
    ctx.restore();
    return;
  }
  if (l.glow) {
    ctx.shadowColor = st.fill ?? st.stroke ?? l.color ?? "#ffffff";
    ctx.shadowBlur = l.glow;
  } else if (l.shadow) {
    ctx.shadowColor = "rgba(0,0,0,0.45)";
    ctx.shadowBlur = l.shadow;
    ctx.shadowOffsetY = l.shadow / 3;
  }
  shape(ctx, l, st);
  ctx.restore();
}

/** one frame, drawn to fill a w × h canvas (letterboxed to the stage's shape) */
export function paintFrame(ctx: CanvasRenderingContext2D, m: MotionData, t: number, w: number, h: number, opts: { transparent?: boolean } = {}) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.restore();
  const s = Math.min(w / m.w, h / m.h);
  const ox = (w - m.w * s) / 2;
  const oy = (h - m.h * s) / 2;
  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.rect(0, 0, m.w, m.h);
  ctx.clip();
  if (!opts.transparent) {
    ctx.fillStyle = m.bg || "#000000";
    ctx.fillRect(0, 0, m.w, m.h);
  }
  for (const l of m.layers) if (!l.parent || !m.layers.some((g) => g.id === l.parent)) paintLayer(ctx, m.layers, l, t);
  ctx.restore();
}

/** where a layer sits on the stage at t: its box, for the editor's handles */
export function layerBox(l: MotionLayer, t: number) {
  const st = stateAt(l, t);
  return { x: st.x - (st.w * st.scale) / 2, y: st.y - (st.h * st.scale) / 2, w: st.w * st.scale, h: st.h * st.scale, rot: st.rot };
}
