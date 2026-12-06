/* Custom themes: a 2–4 stop gradient plus saturation & surface-tint controls.
   Everything the app needs (CSS tokens, dark/light classification, swatch) is
   derived from those few numbers, so a saved theme is tiny and always valid. */

export type BuiltinThemeId = "ash" | "black" | "night" | "aurora" | "sunset" | "cyber" | "forest" | "ocean" | "light";
export type ThemeId = BuiltinThemeId | `custom:${string}`;
export type ThemeMode = "dark" | "light";

export interface CustomTheme {
  id: `custom:${string}`;
  name: string;
  /** always 4 colours (#rrggbb); only the first `stopCount` are used */
  stops: string[];
  stopCount: 2 | 3 | 4;
  shape: "linear" | "radial";
  /** linear angle in degrees (0–360) */
  angle: number;
  /** colour saturation, 0–200 (100 = as picked) */
  saturation: number;
  /** how strongly panels pick up the gradient's hue, 0–100 */
  intensity: number;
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
  return { name: "My theme", stops: ["#1b1430", "#2b1d4a", "#0f2b3a", "#0a1a22"], stopCount: 3, shape: "linear", angle: 135, saturation: 100, intensity: 40 };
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

/** ≥ 128 → light (dark text, light logos); < 128 → dark */
export function classifyTheme(t: Pick<CustomTheme, "stops" | "stopCount" | "saturation">): ThemeMode {
  return averageLuminance(t) >= 128 ? "light" : "dark";
}

export function gradientCss(t: Pick<CustomTheme, "stops" | "stopCount" | "saturation" | "shape" | "angle">): string {
  const s = activeStops(t);
  return t.shape === "radial" ? `radial-gradient(circle at 30% 20%, ${s.join(", ")})` : `linear-gradient(${Math.round(t.angle)}deg, ${s.join(", ")})`;
}

/** CSS custom properties for <html> (or a preview container) */
export function themeVars(t: CustomTheme): Record<string, string> {
  const stops = activeStops(t).map(hexToRgb);
  const base: RGB = [0, 1, 2].map((i) => stops.reduce((n, c) => n + c[i], 0) / stops.length) as RGB;
  const k = clamp(t.intensity, 0, 100) / 100;
  const mode = classifyTheme(t);
  const at = (hex: string, w: number) => mix(hexToRgb(hex), base, w * k);
  const vars: Record<string, string> = { "--app-bg": gradientCss(t), "--surface-blur": "blur(10px)" };
  if (mode === "dark") {
    const rim = mix(base, [255, 255, 255], 0.65);
    Object.assign(vars, {
      "--color-bg": rgbToHex(at("#0d0d10", 0.35)),
      "--color-surface": rgba(at("#141417", 0.45), 0.72),
      "--color-raised": rgba(at("#202024", 0.5), 0.7),
      "--color-hover": rgba(at("#2c2c31", 0.55), 0.62),
      "--color-panel": rgbToHex(at("#19191d", 0.35)),
      "--color-line": rgba(rim, 0.11),
      "--color-line-strong": rgba(rim, 0.2),
      "--color-fg": rgbToHex(at("#f1f1f3", 0.06)),
      "--color-muted": rgbToHex(at("#a8a8b0", 0.18)),
      "--color-faint": rgbToHex(at("#7e7e87", 0.18)),
      "--color-dim": rgbToHex(at("#5e5e66", 0.18)),
      "--color-tint": "#ffffff",
      "--color-code": "#d8d8de",
      "--code-bg": "rgb(0 0 0 / 0.35)",
    });
  } else {
    const rim = mix(base, [15, 23, 42], 0.72);
    Object.assign(vars, {
      "--color-bg": rgbToHex(at("#f1f2f4", 0.14)),
      "--color-surface": rgba(at("#ffffff", 0.1), 0.74),
      "--color-raised": rgba(at("#fafafa", 0.12), 0.72),
      "--color-hover": rgba(at("#eceef1", 0.2), 0.74),
      "--color-panel": rgbToHex(at("#ffffff", 0.07)),
      "--color-line": rgba(rim, 0.14),
      "--color-line-strong": rgba(rim, 0.24),
      "--color-fg": "#111827",
      "--color-muted": "#4b5563",
      "--color-faint": "#6b7280",
      "--color-dim": "#9ca3af",
      "--color-tint": "#000000",
      "--color-code": "#1f2937",
      "--code-bg": "rgb(255 255 255 / 0.6)",
    });
  }
  return vars;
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
    stopCount: n === 2 || n === 3 || n === 4 ? n : 3,
    shape: t.shape === "radial" ? "radial" : "linear",
    angle: clamp(Number(t.angle) || 0, 0, 360),
    saturation: clamp(Number(t.saturation ?? 100), 0, 200),
    intensity: clamp(Number(t.intensity ?? 40), 0, 100),
    createdAt: Number(t.createdAt) || Date.now(),
  };
}
