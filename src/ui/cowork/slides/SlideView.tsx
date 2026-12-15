/* One slide, drawn at any size: thumbnails, the editor's canvas, the slideshow and exports. */

import { memo, type CSSProperties } from "react";
import { FONT_STACK, H, ICONS, paletteOf, W } from "@/core/cowork/slides";
import type { DeckData, Palette, Slide, SlideElement } from "@/core/cowork/types";
import { Chart } from "../Chart";
import { EmbedView } from "../Embed";
import { safeHtml } from "../safe";

export const fontOf = (el: SlideElement, p: Palette) => (el.font === "mono" ? FONT_STACK.mono : el.font === "head" ? p.head : p.body);

export function shapePath(shape: string, w: number, h: number, r = 0): string {
  switch (shape) {
    case "ellipse":
      return `M${w / 2},0A${w / 2},${h / 2} 0 1,1 ${w / 2 - 0.01},0Z`;
    case "triangle":
      return `M${w / 2},0L${w},${h}L0,${h}Z`;
    case "diamond":
      return `M${w / 2},0L${w},${h / 2}L${w / 2},${h}L0,${h / 2}Z`;
    case "arrow": {
      const t = h * 0.3;
      const head = Math.min(w * 0.4, h);
      return `M0,${t}L${w - head},${t}L${w - head},0L${w},${h / 2}L${w - head},${h}L${w - head},${h - t}L0,${h - t}Z`;
    }
    case "star": {
      const pts: string[] = [];
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const rr = i % 2 ? 0.42 : 1;
        pts.push(`${w / 2 + (w / 2) * rr * Math.cos(a)},${h / 2 + (h / 2) * rr * Math.sin(a)}`);
      }
      return `M${pts.join("L")}Z`;
    }
    case "line":
      return w >= h ? `M0,${h / 2}L${w},${h / 2}` : `M${w / 2},0L${w / 2},${h}`;
    case "round": {
      const k = Math.min(r || 18, w / 2, h / 2);
      return `M${k},0H${w - k}A${k},${k} 0 0 1 ${w},${k}V${h - k}A${k},${k} 0 0 1 ${w - k},${h}H${k}A${k},${k} 0 0 1 0,${h - k}V${k}A${k},${k} 0 0 1 ${k},0Z`;
    }
    default:
      return `M0,0H${w}V${h}H0Z`;
  }
}

/** what's inside an element's box */
export const ElementBody = memo(function ElementBody({ el, p, editing }: { el: SlideElement; p: Palette; editing?: boolean }) {
  const text: CSSProperties = {
    fontFamily: fontOf(el, p),
    fontSize: el.size ?? 24,
    fontWeight: el.weight ?? 400,
    color: el.color ?? p.fg,
    textAlign: el.align ?? "left",
    lineHeight: el.font === "head" ? 1.12 : 1.32,
    justifyContent: el.valign === "middle" ? "center" : el.valign === "bottom" ? "flex-end" : "flex-start",
  };
  switch (el.kind) {
    case "text":
      return editing ? null : <div className="cw-el-text" style={text} dangerouslySetInnerHTML={{ __html: safeHtml(el.html) }} />;
    case "shape": {
      const line = el.shape === "line";
      return (
        <>
          <svg className="absolute inset-0" width="100%" height="100%" viewBox={`0 0 ${Math.max(1, el.w)} ${Math.max(1, el.h)}`} preserveAspectRatio="none" aria-hidden="true">
            <path d={shapePath(el.shape ?? "rect", Math.max(1, el.w), Math.max(1, el.h), el.radius)} fill={line ? "none" : (el.fill ?? p.accent)} stroke={line ? (el.fill ?? p.muted) : el.border?.color} strokeWidth={line ? Math.max(2, el.border?.w ?? 3) : (el.border?.w ?? 0)} vectorEffect="non-scaling-stroke" />
          </svg>
          {el.html && !editing && <div className="cw-el-text relative" style={{ ...text, justifyContent: "center", textAlign: el.align ?? "center", padding: "0 12px" }} dangerouslySetInnerHTML={{ __html: safeHtml(el.html) }} />}
        </>
      );
    }
    case "image":
      return el.src ? (
        <img src={el.src} alt="" draggable={false} className="h-full w-full" style={{ objectFit: el.fit ?? "cover", borderRadius: el.radius ?? 0 }} />
      ) : (
        <div className="grid h-full w-full place-items-center" style={{ background: p.surface, color: p.muted, borderRadius: el.radius ?? 0, fontFamily: p.body, fontSize: 20 }}>
          Image
        </div>
      );
    case "icon":
      return (
        <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke={el.color ?? p.accent} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={ICONS[el.icon ?? "spark"] ?? ICONS.spark} />
        </svg>
      );
    case "chart":
      return el.chart ? <Chart data={el.chart} width={el.w} height={el.h} colors={{ fg: p.fg, muted: p.muted, grid: `${p.muted}55`, series: [p.accent, p.accent2, "#6b9cff", "#3fbf7f", "#e5577c", "#9b7bff"] }} font={p.body} /> : null;
    case "code":
      return (
        <pre className="h-full w-full overflow-hidden whitespace-pre-wrap" style={{ margin: 0, padding: 18, background: el.fill ?? p.surface, color: el.color ?? p.fg, fontFamily: FONT_STACK.mono, fontSize: el.size ?? 18, lineHeight: 1.45, borderRadius: el.radius ?? 12 }}>
          {el.code}
        </pre>
      );
    case "embed":
      return el.embed ? <EmbedView embed={el.embed} width={el.w} height={el.h} colors={{ fg: p.fg, muted: p.muted, grid: `${p.muted}55`, series: [p.accent, p.accent2, "#6b9cff", "#3fbf7f"] }} font={p.body} onOpen={false} /> : null;
  }
  return null;
});

export function boxStyle(el: SlideElement): CSSProperties {
  return {
    position: "absolute",
    left: el.x,
    top: el.y,
    width: el.w,
    height: el.h,
    opacity: el.opacity ?? 1,
    transform: el.rot ? `rotate(${el.rot}deg)` : undefined,
    filter: el.shadow ? "drop-shadow(0 12px 24px rgb(0 0 0 / 0.28))" : undefined,
    border: el.border && el.kind !== "shape" ? `${el.border.w}px solid ${el.border.color}` : undefined,
    borderRadius: el.kind === "image" || el.kind === "code" ? (el.radius ?? 0) : undefined,
    overflow: el.kind === "image" ? "hidden" : undefined,
  };
}

export function slideBg(slide: Slide, p: Palette): string {
  return slide.bg ?? p.bg;
}

/** `shown`: how many animation steps have played (the slideshow); undefined = everything */
export const SlideView = memo(function SlideView({ deck, slide, width, shown, play }: { deck: DeckData; slide: Slide; width: number; shown?: number; play?: boolean }) {
  const p = paletteOf(deck);
  const scale = width / W;
  const steps = animSteps(slide);
  return (
    <div style={{ width, height: H * scale, overflow: "hidden", position: "relative", background: slideBg(slide, p) }}>
      <div style={{ width: W, height: H, transform: `scale(${scale})`, transformOrigin: "0 0", position: "absolute", left: 0, top: 0 }}>
        {slide.elements.map((el) => {
          const step = steps.get(el.id);
          const hidden = shown !== undefined && step !== undefined && step >= shown;
          const anim = play && step !== undefined && step === shown! - 1 ? el.anim : undefined;
          return (
            <div key={el.id} data-el={el.id} style={{ ...boxStyle(el), visibility: hidden ? "hidden" : undefined }} className={cx2(anim?.in && anim.in !== "none" && `cw-in-${anim.in}`, el.anim?.emphasis && el.anim.emphasis !== "none" && shown !== undefined && !hidden && `cw-em-${el.anim.emphasis}`)}>
              <div style={{ position: "relative", width: "100%", height: "100%", animationDelay: anim?.delay ? `${anim.delay}ms` : undefined }}>
                <ElementBody el={el} p={p} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});

const cx2 = (...xs: (string | false | undefined)[]) => xs.filter(Boolean).join(" ") || undefined;

/** which click brings each animated element in: elements with the same order come together */
export function animSteps(slide: Slide): Map<string, number> {
  const animated = slide.elements.filter((e) => e.anim?.in && e.anim.in !== "none");
  const orders = [...new Set(animated.map((e) => e.anim!.order ?? 0))].sort((a, b) => a - b);
  return new Map(animated.map((e) => [e.id, orders.indexOf(e.anim!.order ?? 0)]));
}
export const stepCount = (slide: Slide) => new Set(slide.elements.filter((e) => e.anim?.in && e.anim.in !== "none").map((e) => e.anim!.order ?? 0)).size;
