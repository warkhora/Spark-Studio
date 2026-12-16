/* The overlay's entrances, as keyframes from real springs.

   Droplet: the glass starts as a small round drop, then surface tension takes over: it spreads
   out past its size, pulls back and wobbles, width and height out of step (a drop squashes
   one way while it stretches the other), until it settles into the squircle. */

/** an underdamped spring from 0 to 1: ζ damping ratio, f frequency in Hz, t seconds */
function spring(t: number, zeta: number, f: number): number {
  if (t <= 0) return 0;
  const w = 2 * Math.PI * f;
  const wd = w * Math.sqrt(1 - zeta * zeta);
  return 1 - Math.exp(-zeta * w * t) * (Math.cos(wd * t) + ((zeta * w) / wd) * Math.sin(wd * t));
}

const DURATION = 1.2;
/** the drop gathers before it spreads */
const FORM = 0.16;

/** past 1, a spring overshoots; the glass may only bulge as far as the window's margin lets it */
const bulge = (p: number, k: number) => (p > 1 ? 1 + (p - 1) * k : p);

export function droplet(el: HTMLElement, radius: number, room = 24): Animation | null {
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  if (!w || !h || matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const d = Math.min(56, h);
  const sx0 = d / w;
  const sy0 = d / h;
  // these springs overshoot by about a third; scale that down to `room` pixels on each side
  const kx = Math.min(0.2, (room * 2) / (w * 0.32));
  const ky = Math.min(0.5, (room * 2) / (h * 0.3));
  const frames: Keyframe[] = [];
  const n = 72;
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * DURATION;
    let sx: number;
    let sy: number;
    let e = 0;
    if (t < FORM) {
      // a bead of water swells, a little taller than wide, as if it has just landed
      const f = t / FORM;
      const ease = 1 - Math.pow(1 - f, 3);
      sx = sx0 * (0.35 + 0.65 * ease) * (1 - 0.08 * Math.sin(f * Math.PI));
      sy = sy0 * (0.35 + 0.65 * ease) * (1 + 0.1 * Math.sin(f * Math.PI));
    } else {
      // then surface tension: width leads, height follows a beat later at another pitch
      const u = t - FORM;
      const px = spring(u, 0.32, 2.3);
      const py = spring(u - 0.05, 0.3, 2.8);
      sx = sx0 + (1 - sx0) * bulge(px, kx);
      sy = sy0 + (1 - sy0) * bulge(py, ky);
      // round as a drop at first, squircle corners once it has spread out
      e = Math.min(1, Math.max(0, (Math.min(px, py) - 0.15) / 0.75));
    }
    frames.push({
      offset: i / n,
      transform: `scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
      borderRadius: `calc(${(50 * (1 - e)).toFixed(2)}% + ${(radius * e).toFixed(2)}px)`,
      // a drop is round; the glass it becomes is a squircle (superellipse 1 → 2)
      cornerShape: `superellipse(${(1 + e).toFixed(3)})`,
      opacity: Math.min(1, 0.4 + t * 5).toFixed(3),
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
    { duration: 440, delay: 330, easing: "cubic-bezier(.2,.9,.25,1)", fill: "backwards" }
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
