/* The overlay's entrances, as keyframes.

   Droplet: the glass starts as a small round drop, spreads out smoothly, swells once just past its
   size and settles: one crisp bounce, no wobble. Width and height move together. */

const DURATION = 0.62;
/** the drop gathers before it spreads */
const FORM = 0.12;
/** where the single bounce peaks, as a share of the spread */
const PEAK = 0.62;

const easeOut = (f: number) => 1 - Math.pow(1 - f, 3);
const easeInOut = (f: number) => (f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2);

export function droplet(el: HTMLElement, radius: number, room = 24): Animation | null {
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  if (!w || !h || matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const d = Math.min(56, h);
  const sx0 = d / w;
  const sy0 = d / h;
  // the bounce: a few percent past full size, never further than the window's margin allows
  const over = Math.min(0.035, (room * 2) / w, (room * 2) / h);
  const frames: Keyframe[] = [];
  const n = 48;
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * DURATION;
    let k: number; // 0 = the drop, 1 = full size
    let e = 0;
    let bead = 1;
    if (t < FORM) {
      // a bead of water swells into place
      const f = t / FORM;
      k = 0;
      bead = 0.35 + 0.65 * easeOut(f);
    } else {
      const u = (t - FORM) / (DURATION - FORM);
      // spread out to just past full size, then settle back once
      k = u < PEAK ? (1 + over) * easeOut(u / PEAK) : 1 + over * (1 - easeInOut((u - PEAK) / (1 - PEAK)));
      e = Math.min(1, Math.max(0, (Math.min(1, k) - 0.15) / 0.7));
    }
    const sx = (sx0 + (1 - sx0) * k) * bead;
    const sy = (sy0 + (1 - sy0) * k) * bead;
    frames.push({
      offset: i / n,
      transform: `scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
      borderRadius: `calc(${(50 * (1 - e)).toFixed(2)}% + ${(radius * e).toFixed(2)}px)`,
      // a drop is round; the glass it becomes is a squircle (superellipse 1 → 2)
      cornerShape: `superellipse(${(1 + e).toFixed(3)})`,
      opacity: Math.min(1, 0.4 + t * 6).toFixed(3),
    });
  }
  return el.animate(frames, { duration: DURATION * 1000, easing: "linear" });
}

/** the content arrives once the drop has spread */
export function rise(el: HTMLElement): Animation | null {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  return el.animate(
    [
      { opacity: 0, transform: "translateY(6px) scale(0.985)", filter: "blur(4px)" },
      { opacity: 1, transform: "none", filter: "none" },
    ],
    { duration: 420, delay: 240, easing: "cubic-bezier(.2,.9,.25,1)", fill: "backwards" }
  );
}

/** closing: the glass draws back into a drop and dissolves, top edge first, in under a quarter second */
export function vanish(el: HTMLElement, radius: number): Animation | null {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: "forwards" });
  const w = el.offsetWidth || 1;
  const h = el.offsetHeight || 1;
  const sx = Math.max(0.12, 120 / w);
  const sy = Math.max(0.18, 56 / h);
  return el.animate(
    [
      { transform: "none", opacity: 1, filter: "blur(0px)", borderRadius: `${radius}px`, cornerShape: "superellipse(2)" },
      { offset: 0.45, transform: `scale(${(1 + sx) / 2 + 0.02}, ${(1 + sy) / 2})`, opacity: 0.85, filter: "blur(1px)", borderRadius: `calc(25% + ${radius / 2}px)`, cornerShape: "superellipse(1.5)" },
      { transform: `scale(${sx}, ${sy})`, opacity: 0, filter: "blur(6px)", borderRadius: "50%", cornerShape: "superellipse(1)" },
    ],
    { duration: 230, easing: "cubic-bezier(.55,0,.75,.2)", fill: "forwards" }
  );
}
