/* Motion: one easing for the whole app, and one switch (Settings → Appearance → Animations).

   Layout changes never animate width or margin. The new layout is applied at once and the
   elements that moved are slid from their old place with a GPU transform (FLIP), so nothing
   reflows frame by frame and no scrollbar can appear halfway through. */

import { useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";

export type MotionLevel = "full" | "reduced" | "off";
export const MOTION_LEVELS: MotionLevel[] = ["full", "reduced", "off"];
export const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";

/** what a new install starts with: the operating system's own preference */
export const systemMotion = (): MotionLevel => (typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches ? "reduced" : "full");

export const motionLevel = (): MotionLevel => (document.documentElement.dataset.motion as MotionLevel) || systemMotion();

/** how long an exit animation needs at the current level */
export const motionMs = (ms: number) => (motionLevel() === "off" ? 0 : motionLevel() === "reduced" ? Math.min(ms, 140) : ms);

/** crossfade + slide between Studio and SparkBuddy. The old screen is a snapshot, so it can't
    flash the new screen's data while it leaves. */
export function switchView(dir: "forward" | "back", update: () => void): void {
  const root = document.documentElement;
  if (motionLevel() === "off" || document.hidden || !document.startViewTransition) return update();
  root.dataset.vt = dir;
  const done = () => delete root.dataset.vt;
  try {
    const t = document.startViewTransition(() => flushSync(update));
    // a skipped transition rejects these; an unhandled rejection would pause a running agent
    t.ready.catch(() => undefined);
    t.updateCallbackDone.catch(() => undefined);
    t.finished.then(done, done);
  } catch {
    done();
    update();
  }
}

const flipTargets = () => [...document.querySelectorAll<HTMLElement>("[data-flip]")];

/** when `dep` changes, every [data-flip] element glides from where it was to where it now is */
export function useFlip(dep: unknown): void {
  const prev = useRef(dep);
  const before = useRef<Map<HTMLElement, DOMRect> | null>(null);
  // measured while rendering, i.e. before React commits the new layout
  if (prev.current !== dep && !before.current && motionLevel() === "full") before.current = new Map(flipTargets().map((el) => [el, el.getBoundingClientRect()]));
  useLayoutEffect(() => {
    prev.current = dep;
    const old = before.current;
    before.current = null;
    if (!old) return;
    for (const el of flipTargets()) {
      const a = old.get(el);
      if (!a) continue;
      const b = el.getBoundingClientRect();
      // keep a right-aligned element's right edge, anything else its left edge
      const dx = el.dataset.flip === "right" ? a.right - b.right : a.left - b.left;
      if (Math.abs(dx) < 1) continue;
      el.animate([{ transform: `translateX(${dx}px)` }, { transform: "none" }], { duration: 360, easing: EASE_OUT });
    }
  }, [dep]);
}
