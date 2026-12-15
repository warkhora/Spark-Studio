/* The slideshow: full screen, transitions (including Morph), animations step by step, a laser
   pointer, a timer, and a presenter view with notes and the next slide. */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { H, W } from "@/core/cowork/slides";
import type { DeckData, Slide } from "@/core/cowork/types";
import { SlideView, stepCount } from "./SlideView";

const fmt = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function Present({ deck, start, onClose }: { deck: DeckData; start: number; onClose: () => void }) {
  const slides = deck.slides.filter((s) => !s.hidden);
  const first = Math.max(0, slides.findIndex((s) => s.id === deck.slides[start]?.id));
  const [i, setI] = useState(first);
  const [step, setStep] = useState(0);
  const [prev, setPrev] = useState<{ slide: Slide; n: number } | null>(null);
  const [presenter, setPresenter] = useState(false);
  const [laser, setLaser] = useState(false);
  const [black, setBlack] = useState(false);
  const [mouse, setMouse] = useState<{ x: number; y: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const began = useRef(Date.now());
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const slide = slides[i];

  useEffect(() => {
    const el = document.documentElement;
    if (!document.fullscreenElement) void el.requestFullscreen?.().catch(() => undefined);
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    const t = setInterval(() => setNow(Date.now()), 500);
    window.addEventListener("resize", onResize);
    return () => {
      clearInterval(t);
      window.removeEventListener("resize", onResize);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  const go = (n: number) => {
    if (n < 0 || n >= slides.length || n === i) return;
    setPrev({ slide: slides[i], n: Date.now() });
    setI(n);
    setStep(n > i ? 0 : stepCount(slides[n]));
    setBlack(false);
  };
  const next = () => {
    if (black) return setBlack(false);
    if (slide && step < stepCount(slide)) setStep(step + 1);
    else go(i + 1);
  };
  const back = () => {
    if (step > 0) setStep(step - 1);
    else go(i - 1);
  };
  const nextRef = useRef(next);
  nextRef.current = next;
  const backRef = useRef(back);
  backRef.current = back;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key;
      if (["ArrowRight", "ArrowDown", " ", "PageDown", "Enter"].includes(k)) {
        e.preventDefault();
        nextRef.current();
      } else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(k)) {
        e.preventDefault();
        backRef.current();
      } else if (k === "Escape") onClose();
      else if (k === "Home") go(0);
      else if (k === "End") go(slides.length - 1);
      else if (k.toLowerCase() === "l") setLaser((v) => !v);
      else if (k.toLowerCase() === "p") setPresenter((v) => !v);
      else if (k.toLowerCase() === "b" || k === ".") setBlack((v) => !v);
      else if (k.toLowerCase() === "r") began.current = Date.now();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  if (!slide)
    return createPortal(
      <div className="cw-show grid place-items-center text-white/70" onClick={onClose}>
        Every slide is hidden. Click to go back.
      </div>,
      document.body
    );

  const area = presenter ? { w: size.w * 0.62, h: size.h * 0.7 } : size;
  const width = Math.min(area.w, (area.h * W) / H);
  const stage = (
    <div
      className="cw-stage relative overflow-hidden"
      style={{ width, height: (width * H) / W, cursor: laser ? "none" : undefined }}
      onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setMouse({ x: e.clientX - r.left, y: e.clientY - r.top });
      }}
      onMouseLeave={() => setMouse(null)}
      onClick={() => !laser && next()}
    >
      {prev && <Outgoing key={`o${prev.n}`} deck={deck} from={prev.slide} to={slide} width={width} onDone={() => setPrev(null)} />}
      <Incoming key={`i${slide.id}${prev?.n ?? ""}`} deck={deck} slide={slide} from={prev?.slide} width={width} shown={step} />
      {black && <div className="absolute inset-0 bg-black" />}
      {laser && mouse && <span className="cw-laser" style={{ left: mouse.x, top: mouse.y }} />}
    </div>
  );

  return createPortal(
    <div className="cw-show" role="dialog" aria-label="Slideshow">
      {presenter ? (
        <div className="grid h-full grid-cols-[62%_1fr] gap-6 p-6 text-white">
          <div className="flex flex-col items-center justify-center gap-4">
            {stage}
            <div className="flex items-center gap-4 text-[13px] text-white/60">
              <button onClick={back} className="cw-show-btn">
                ← Back
              </button>
              <span>
                Slide {i + 1} of {slides.length}
                {stepCount(slide) ? ` · step ${step} of ${stepCount(slide)}` : ""}
              </span>
              <button onClick={next} className="cw-show-btn">
                Next →
              </button>
            </div>
          </div>
          <div className="flex min-h-0 flex-col gap-4">
            <div className="flex items-baseline gap-3">
              <span className="font-mono text-[40px] tabular-nums">{fmt(now - began.current)}</span>
              <button className="cw-show-btn" onClick={() => (began.current = Date.now())}>
                Restart timer
              </button>
              <span className="ml-auto text-[13px] text-white/50">{new Date(now).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
            </div>
            <div>
              <div className="pb-1.5 text-[12px] text-white/50">Next</div>
              {slides[i + 1] ? <SlideView deck={deck} slide={slides[i + 1]} width={Math.min(size.w * 0.3, 420)} /> : <div className="rounded-lg border border-white/15 p-6 text-[13px] text-white/50">End of the presentation</div>}
            </div>
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="pb-1.5 text-[12px] text-white/50">Speaker notes</div>
              <div className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap rounded-lg bg-white/5 p-4 text-[17px] leading-relaxed">{slide.notes?.trim() || <span className="text-white/40">No notes for this slide.</span>}</div>
            </div>
            <p className="text-[11.5px] text-white/40">→ next · ← back · L laser · B black screen · P audience view · R restart timer · Esc end</p>
          </div>
        </div>
      ) : (
        <div className="grid h-full place-items-center">{stage}</div>
      )}
      {!presenter && (
        <div className="cw-show-hud">
          <span className="tabular-nums">{fmt(now - began.current)}</span>
          <span>
            {i + 1} / {slides.length}
          </span>
          <button onClick={() => setLaser((v) => !v)} className={laser ? "text-red-400" : ""}>
            Laser (L)
          </button>
          <button onClick={() => setPresenter(true)}>Presenter view (P)</button>
          <button onClick={onClose}>End (Esc)</button>
        </div>
      )}
    </div>,
    document.body
  );
}

/* ---------------- transitions ---------------- */

const speedOf = (s: Slide) => Math.max(150, Math.min(3000, s.speed ?? 600));
/** which element of the slide before an element continues (Morph) */
const morphPairs = (from: Slide, to: Slide) => {
  const m = new Map<string, string>();
  for (const e of to.elements) {
    const src = from.elements.find((o) => (e.morph && (o.id === e.morph || o.morph === e.morph)) || o.id === e.id);
    if (src) m.set(e.id, src.id);
  }
  return m;
};

function Outgoing({ deck, from, to, width, onDone }: { deck: DeckData; from: Slide; to: Slide; width: number; onDone: () => void }) {
  const t = to.transition ?? "none";
  const ms = speedOf(to);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const timer = setTimeout(onDone, t === "none" ? 0 : ms);
    return () => clearTimeout(timer);
  }, [ms, t, onDone]);
  useLayoutEffect(() => {
    if (t !== "morph" || !ref.current) return;
    // pieces that continue on the next slide are drawn by it; the rest fade away
    const kept = new Set(morphPairs(from, to).values());
    ref.current.querySelectorAll<HTMLElement>("[data-el]").forEach((n) => {
      if (kept.has(n.dataset.el!)) n.style.visibility = "hidden";
      else n.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms * 0.6, fill: "forwards", easing: "ease-out" });
    });
  }, [t, ms, from, to]);
  if (t === "none") return null;
  return (
    <div ref={ref} className={`absolute inset-0 cw-out-${t}`} style={{ animationDuration: `${ms}ms` }}>
      <SlideView deck={deck} slide={from} width={width} />
    </div>
  );
}

function Incoming({ deck, slide, from, width, shown }: { deck: DeckData; slide: Slide; from?: Slide; width: number; shown: number }) {
  const t = from ? (slide.transition ?? "none") : "none";
  const ms = speedOf(slide);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (t !== "morph" || !from || !ref.current) return;
    const pairs = morphPairs(from, slide);
    const byId = new Map(from.elements.map((e) => [e.id, e]));
    ref.current.querySelectorAll<HTMLElement>("[data-el]").forEach((n) => {
      const el = slide.elements.find((e) => e.id === n.dataset.el);
      const src = el && byId.get(pairs.get(el.id) ?? "");
      if (!el) return;
      if (!src) {
        n.animate([{ opacity: 0 }, { opacity: el.opacity ?? 1 }], { duration: ms, easing: "ease-out", fill: "backwards", delay: ms * 0.25 });
        return;
      }
      const sx = src.w / Math.max(1, el.w);
      const sy = src.h / Math.max(1, el.h);
      const dx = src.x - el.x;
      const dy = src.y - el.y;
      n.style.transformOrigin = "0 0";
      const a = n.animate(
        [
          { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy}) rotate(${src.rot ?? 0}deg)`, opacity: src.opacity ?? 1 },
          { transform: `translate(0, 0) scale(1, 1) rotate(${el.rot ?? 0}deg)`, opacity: el.opacity ?? 1 },
        ],
        { duration: ms, easing: "cubic-bezier(.4,0,.2,1)" }
      );
      a.onfinish = a.oncancel = () => void (n.style.transformOrigin = "");
    });
  }, [t, ms, from, slide, width]);
  return (
    <div ref={ref} className={t !== "none" && t !== "morph" ? `absolute inset-0 cw-in-t-${t}` : "absolute inset-0"} style={{ animationDuration: `${ms}ms` }}>
      <SlideView deck={deck} slide={slide} width={width} shown={shown} play />
    </div>
  );
}
