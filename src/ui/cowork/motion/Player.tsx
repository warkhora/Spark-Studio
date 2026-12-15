/* A Spark Motion animation playing live: in the editor, inside Docs and Slides, and in the
   slideshow. Nothing is rendered ahead; each frame is drawn when it's shown. */

import { useEffect, useRef } from "react";
import type { MotionData } from "@/core/cowork/types";
import { paintFrame } from "./paint";
import { posterTime } from "@/core/cowork/motion";

export function MotionPlayer({
  data,
  width,
  height,
  playing = true,
  time,
  loop,
  onTime,
  className,
  style,
}: {
  data: MotionData;
  width: number;
  height: number;
  /** false: hold still at `time` (or the middle) */
  playing?: boolean;
  time?: number;
  loop?: boolean;
  onTime?: (t: number) => void;
  className?: string;
  style?: React.CSSProperties;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const dataRef = useRef(data);
  dataRef.current = data;
  const timeRef = useRef(time ?? 0);
  const onTimeRef = useRef(onTime);
  onTimeRef.current = onTime;
  const visible = useRef(true);

  // the canvas at the screen's pixel density
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.max(1, Math.round(width * dpr));
    c.height = Math.max(1, Math.round(height * dpr));
  }, [width, height]);

  // still frames
  useEffect(() => {
    if (playing) return;
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const dpr = c.width / Math.max(1, width);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const t = time ?? posterTime(data);
    timeRef.current = t;
    paintFrame(ctx, data, t, width, height);
  }, [playing, time, data, width, height]);

  // playing: from where it was, paused when off screen
  useEffect(() => {
    if (!playing) return;
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const io = new IntersectionObserver(([e]) => (visible.current = e.isIntersecting));
    io.observe(c);
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const m = dataRef.current;
      const dt = now - last;
      last = now;
      if (!visible.current) return;
      let t = timeRef.current + dt;
      const doLoop = loop ?? m.loop ?? true;
      if (t > m.duration) t = doLoop ? t % Math.max(1, m.duration) : m.duration;
      timeRef.current = t;
      const dpr = c.width / Math.max(1, width);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paintFrame(ctx, m, t, width, height);
      onTimeRef.current?.(t);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
    };
  }, [playing, loop, width, height]);

  // jump when the caller moves the time while playing
  useEffect(() => {
    if (time !== undefined && Math.abs(time - timeRef.current) > 60) timeRef.current = time;
  }, [time]);

  return <canvas ref={ref} className={className} style={{ width, height, display: "block", ...style }} aria-label="Spark Motion animation" role="img" />;
}

/* ---------------- export ---------------- */

/** a .webm, recorded in real time from the canvas */
export async function recordWebm(m: MotionData, onProgress?: (p: number) => void): Promise<Blob> {
  const c = document.createElement("canvas");
  const scale = Math.min(1, 1920 / m.w);
  c.width = Math.round(m.w * scale);
  c.height = Math.round(m.h * scale);
  const ctx = c.getContext("2d")!;
  const type = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error("This computer can't record WebM video.");
  const stream = c.captureStream(m.fps);
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise<Blob>((res) => (rec.onstop = () => res(new Blob(chunks, { type: "video/webm" }))));
  paintFrame(ctx, m, 0, c.width, c.height);
  rec.start(250);
  const start = performance.now();
  await new Promise<void>((res) => {
    const tick = () => {
      const t = performance.now() - start;
      paintFrame(ctx, m, Math.min(t, m.duration), c.width, c.height);
      onProgress?.(Math.min(1, t / m.duration));
      if (t >= m.duration + 120) return res();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  rec.stop();
  stream.getTracks().forEach((t) => t.stop());
  return done;
}

/** a looping .gif at up to 640 px wide and 15 frames a second */
export async function renderGif(m: MotionData, onProgress?: (p: number) => void): Promise<Blob> {
  const { GifWriter } = await import("./gif");
  const scale = Math.min(1, 640 / m.w);
  const w = Math.round(m.w * scale);
  const h = Math.round(m.h * scale);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  const fps = Math.min(15, m.fps);
  const step = 1000 / fps;
  const n = Math.max(1, Math.ceil(m.duration / step));
  const gif = new GifWriter(w, h, m.loop ?? true);
  for (let i = 0; i <= n; i++) {
    paintFrame(ctx, m, Math.min(m.duration, i * step), w, h);
    gif.frame(ctx.getImageData(0, 0, w, h).data, step);
    onProgress?.(i / n);
    // let the window breathe
    if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
  }
  return gif.finish();
}
