/* Custom themes: one solid colour or a 2–4 stop gradient, plus saturation & surface-tint controls.
   Everything the app needs (CSS tokens, dark/light classification, swatch) is
   derived from those few numbers, so a saved theme is tiny and always valid. */

export type BuiltinThemeId = "ash" | "black" | "night" | "aurora" | "sunset" | "cyber" | "forest" | "ocean" | "light";
export type ThemeId = BuiltinThemeId | `custom:${string}`;
export type ThemeMode = "dark" | "light";
export type ThemeBase = "auto" | ThemeMode;
export type StopCount = 1 | 2 | 3 | 4;

export interface CustomTheme {
  id: `custom:${string}`;
  name: string;
  /** always 4 colours (#rrggbb); only the first `stopCount` are used (1 = a solid colour) */
  stops: string[];
  stopCount: StopCount;
  shape: "linear" | "radial";
  /** linear angle in degrees (0–360) */
  angle: number;
  /** colour saturation, 0–200 (100 = as picked) */
  saturation: number;
  /** how strongly panels pick up the gradient's hue, 0–100 */
  intensity: number;
  /** light or dark; "auto" goes by how bright the colours are */
  base: ThemeBase;
  createdAt: number;
}

export const BUILTIN_THEMES: BuiltinThemeId[] = ["ash", "black", "night", "aurora", "sunset", "cyber", "forest", "ocean", "light"];

export const DIRECTION_PRESETS: { id: string; label: string; shape: CustomTheme["shape"]; angle: number }[] = [
  { id: "br", label: "To Bottom Right", shape: "linear", angle: 135 },
  { id: "r", label: "To Right", shape: "linear", angle: 90 },
  { id: "b", label: "To Bottom", shape: "linear", angle: 180 },
  { id: "radial", label: "Radial", shape: "radial", angle: 135 },
];

export function newCustomTheme(): Omit<CustomTheme, "id" | "createdAt"> {
  return { name: "My theme", stops: ["#1b1430", "#2b1d4a", "#0f2b3a", "#0a1a22"], stopCount: 3, shape: "linear", angle: 135, saturation: 100, intensity: 40, base: "auto" };
}

/* ---------------- colour math ---------------- */

type RGB = [number, number, number];

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function isHex(s: string): boolean {
  return /^#?[0-9a-f]{6}$/i.test(s.trim()) || /^#?[0-9a-f]{3}$/i.test(s.trim());
}

export function normHex(s: string): string {
  let h = s.trim().replace(/^#/, "").toLowerCase();
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  return /^[0-9a-f]{6}$/.test(h) ? `#${h}` : "#000000";
}

export function hexToRgb(hex: string): RGB {
  const h = normHex(hex).slice(1);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function rgbToHex([r, g, b]: RGB): string {
  return `#${[r, g, b].map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0")).join("")}`;
}

/** h 0–360, s/l 0–1 */
export function rgbToHsl([r, g, b]: RGB): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

export function hslToRgb([h, s, l]: [number, number, number]): RGB {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

/** HSV (h 0–360, s/v 0–1) ↔ RGB, for the colour picker's square */
export function hsvToRgb(h: number, s: number, v: number): RGB {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}

export function rgbToHsv([r, g, b]: RGB): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, max === 0 ? 0 : d / max, max];
}

/** perceived luminance, 0–255: L = 0.299R + 0.587G + 0.114B */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const rgba = (c: RGB, a: number) => `rgb(${c.map((v) => Math.round(clamp(v, 0, 255))).join(" ")} / ${a})`;

function saturate(hex: string, pct: number): string {
  if (pct === 100) return normHex(hex);
  const [h, s, l] = rgbToHsl(hexToRgb(hex));
  return rgbToHex(hslToRgb([h, clamp((s * pct) / 100, 0, 1), l]));
}

/* ---------------- derived theme ---------------- */

/** the stops actually in use, after the saturation slider */
export function activeStops(t: Pick<CustomTheme, "stops" | "stopCount" | "saturation">): string[] {
  return t.stops.slice(0, t.stopCount).map((c) => saturate(c, t.saturation));
}

/** average luminance of the active stops */
export function averageLuminance(t: Pick<CustomTheme, "stops" | "stopCount" | "saturation">): number {
  const s = activeStops(t);
  return s.reduce((n, c) => n + luminance(c), 0) / s.length;
}

type Colors = Pick<CustomTheme, "stops" | "stopCount" | "saturation" | "base">;

/** as chosen, or by brightness: ≥ 128 → light (dark text, light logos); < 128 → dark */
export function classifyTheme(t: Colors): ThemeMode {
  if (t.base === "dark" || t.base === "light") return t.base;
  return averageLuminance(t) >= 128 ? "light" : "dark";
}

/** WCAG relative luminance, 0–1 */
const relative = (c: RGB) => {
  const [r, g, b] = c.map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const DEEPEST = 0.42;
const BRIGHTEST = 0.11;

/** the stops as painted: the same hues, only as deep or as pale as readable text needs */
function paintStops(t: Colors): RGB[] {
  const dark = classifyTheme(t) === "dark";
  return activeStops(t).map((hex) => {
    const [h, s, l] = rgbToHsl(hexToRgb(hex));
    for (let i = 0; ; i++) {
      const c = hslToRgb([h, s, dark ? l * (1 - i / 50) : l + ((1 - l) * i) / 50]);
      if (i === 50 || (dark ? relative(c) <= BRIGHTEST : relative(c) >= DEEPEST)) return c;
    }
  });
}

export function gradientCss(t: Colors & Pick<CustomTheme, "shape" | "angle">): string {
  const s = paintStops(t).map(rgbToHex);
  // one colour: a gradient needs two stops
  if (s.length === 1) s.push(s[0]);
  return t.shape === "radial" ? `radial-gradient(circle at 30% 20%, ${s.join(", ")})` : `linear-gradient(${Math.round(t.angle)}deg, ${s.join(", ")})`;
}

/** panels at this transparency look the way each built-in theme was drawn */
export const PANELS = 75;

/** CSS custom properties for <html> (or a preview container). `panels`: 0 = solid black or white, 100 = the bare gradient */
export function themeVars(t: CustomTheme, panels = PANELS): Record<string, string> {
  const stops = paintStops(t);
  const hue: RGB = [0, 1, 2].map((i) => stops.reduce((n, c) => n + c[i], 0) / stops.length) as RGB;
  const dark = classifyTheme(t) === "dark";
  const clear = clamp(panels, 0, 100) / 100;
  const k = clamp(t.intensity, 0, 100) / 100;
  const base: RGB = dark ? [0, 0, 0] : [255, 255, 255];
  const ink: RGB = dark ? [255, 255, 255] : [12, 18, 32];
  // the harder the background is to read on, the closer all text moves to pure white or near-black
  const lum = stops.map(relative);
  const hard = dark ? clamp(Math.max(...lum) / BRIGHTEST, 0, 1) : clamp((1 - Math.min(...lum)) / (1 - DEEPEST), 0, 1);
  const text = (easy: number, tough: number) => rgbToHex(mix(ink, hue, easy + (tough - easy) * hard));
  const surface = rgba(base, 1 - clear);
  const gradient = gradientCss(t);
  const tint = mix(ink, hue, 0.2 + 0.6 * k);
  return {
    "--app-bg": gradient,
    // dialogs: the same gradient under the same veil as the panels
    "--panel-bg": `linear-gradient(${surface} 0 0), ${gradient}`,
    "--color-bg": rgbToHex(mix(base, hue, clear * (0.2 + 0.4 * k))),
    "--color-surface": surface,
    "--color-raised": dark ? rgba(tint, 0.1) : rgba(base, 0.42),
    "--color-hover": dark ? rgba(tint, 0.17) : rgba(tint, 0.1 + 0.06 * k),
    "--color-panel": rgbToHex(mix(base, hue, clear)),
    "--color-line": rgba(tint, dark ? 0.14 : 0.18),
    "--color-line-strong": rgba(tint, dark ? 0.24 : 0.3),
    "--color-fg": text(0.05, 0),
    "--color-muted": dark ? text(0.34, 0.16) : text(0.26, 0.1),
    "--color-faint": dark ? text(0.5, 0.28) : text(0.38, 0.2),
    "--color-dim": dark ? text(0.62, 0.42) : text(0.52, 0.34),
    "--color-tint": dark ? "#ffffff" : "#000000",
    "--color-code": text(0.14, 0.06),
    "--code-bg": rgba(base, dark ? 0.34 : 0.5),
  };
}

/** the same slider for a built-in theme, from its own colours */
export function builtinPanelVars(own: { surface: string; panel: string }, hue: string, mode: ThemeMode, panels: number): Record<string, string> {
  const p = clamp(panels, 0, 100);
  if (p === PANELS) return {};
  const blend = (color: string, pct: number, to: string) => `color-mix(in srgb, ${color} ${Math.round(pct)}%, ${to})`;
  if (p < PANELS) {
    const solid = mode === "dark" ? "#000" : "#fff";
    return { "--color-surface": blend(own.surface, (p / PANELS) * 100, solid), "--color-panel": blend(own.panel, (p / PANELS) * 100, solid) };
  }
  const left = ((100 - p) / (100 - PANELS)) * 100;
  return { "--color-surface": blend(own.surface, left, "transparent"), "--color-panel": blend(own.panel, left, hue) };
}

export function varsToCss(vars: Record<string, string>): string {
  return Object.entries(vars)
    .map(([k, v]) => `${k}:${v}`)
    .join(";");
}

/** sanitize a theme read from storage */
export function normalizeCustomTheme(x: unknown): CustomTheme | null {
  if (!x || typeof x !== "object") return null;
  const t = x as Partial<CustomTheme>;
  if (typeof t.id !== "string" || !t.id.startsWith("custom:") || !Array.isArray(t.stops)) return null;
  const stops = [0, 1, 2, 3].map((i) => (typeof t.stops![i] === "string" && isHex(t.stops![i]) ? normHex(t.stops![i]) : "#1b1b1f"));
  const n = Number(t.stopCount);
  return {
    id: t.id as CustomTheme["id"],
    name: String(t.name ?? "Custom theme").slice(0, 40) || "Custom theme",
    stops,
    stopCount: n === 1 || n === 2 || n === 3 || n === 4 ? n : 3,
    shape: t.shape === "radial" ? "radial" : "linear",
    angle: clamp(Number(t.angle) || 0, 0, 360),
    saturation: clamp(Number(t.saturation ?? 100), 0, 200),
    intensity: clamp(Number(t.intensity ?? 40), 0, 100),
    base: t.base === "dark" || t.base === "light" ? t.base : "auto",
    createdAt: Number(t.createdAt) || Date.now(),
  };
}

/* ---------------- one copy of each theme ---------------- */

/** what a theme looks like, whatever it's called, whoever made it: two themes with the same signature are the same theme */
export function themeSignature(t: Pick<CustomTheme, "stops" | "stopCount" | "shape" | "angle" | "saturation" | "intensity" | "base">): string {
  const n = Math.min(4, Math.max(1, Math.round(Number(t.stopCount) || 3)));
  const stops = t.stops.slice(0, n).map((c) => normHex(c));
  // the direction doesn't matter for one colour, nor the angle for a radial gradient
  const shape = n === 1 ? "solid" : t.shape === "radial" ? "radial" : `linear${Math.round((((Number(t.angle) || 0) % 360) + 360) % 360 / 5) * 5}`;
  const r5 = (v: number) => Math.round((Number(v) || 0) / 5) * 5;
  return [stops.join(","), shape, r5(t.saturation ?? 100), r5(t.intensity ?? 40), t.base === "dark" || t.base === "light" ? t.base : "auto"].join("|");
}

/** keeps the first copy of each theme (your own before a Marketplace copy); remap: removed id → the id kept */
export function dedupeThemes(list: CustomTheme[]): { list: CustomTheme[]; remap: Map<string, string> } {
  const own = (t: CustomTheme) => !t.id.startsWith("custom:market-");
  const ordered = [...list.filter(own), ...list.filter((t) => !own(t))];
  const kept = new Map<string, CustomTheme>();
  const remap = new Map<string, string>();
  for (const t of ordered) {
    const sig = themeSignature(t);
    const first = kept.get(sig);
    if (first) remap.set(t.id, first.id);
    else kept.set(sig, t);
  }
  const keep = new Set([...kept.values()].map((t) => t.id));
  return { list: list.filter((t) => keep.has(t.id)).slice(0, 24), remap };
}

/** a theme of yours that looks just like this one */
export const sameTheme = (all: CustomTheme[], t: Parameters<typeof themeSignature>[0]): CustomTheme | undefined => {
  const sig = themeSignature(t);
  return all.find((x) => themeSignature(x) === sig);
};
