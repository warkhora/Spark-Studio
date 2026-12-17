import { useLayoutEffect, useMemo } from "react";
import { builtinPanelVars, classifyTheme, gradientCss, themeVars, varsToCss, type BuiltinThemeId, type CustomTheme, type ThemeMode } from "@/core/theme";
import { SHARED_THEME } from "@/core/market/pack";
import { useMarket } from "@/state/market";
import { useStore, type ThemeId } from "@/state/store";
import { IconCheck, IconUpload, IconX } from "./icons";
import { cx } from "./primitives";
import { readPalette } from "./palette";
import { desktop } from "@/core/platform";

export interface ThemeInfo {
  id: ThemeId;
  name: string;
  blurb: string;
  swatch: string;
  fg: string;
  mode: ThemeMode;
  custom?: boolean;
}

export const THEMES: ThemeInfo[] = [
  { id: "ash", name: "Ash Gray", blurb: "Balanced neutral charcoal", swatch: "linear-gradient(135deg,#2a2a2f,#1e1e21)", fg: "#ececee", mode: "dark" },
  { id: "black", name: "Complete Black", blurb: "Pure OLED black", swatch: "linear-gradient(135deg,#101011,#000)", fg: "#f4f4f5", mode: "dark" },
  { id: "night", name: "Night Sky", blurb: "Midnight with violet undertones", swatch: "linear-gradient(160deg,#07060e,#110d24 70%,#2a1f5c)", fg: "#ece9f8", mode: "dark" },
  {
    id: "aurora",
    name: "Aurora Borealis",
    blurb: "Deep teal with turquoise & rose",
    swatch: "radial-gradient(circle at 20% 10%,#0d3b3e,transparent 60%),radial-gradient(circle at 90% 95%,#2a1226,transparent 60%),linear-gradient(170deg,#061a1a,#0a2e2a)",
    fg: "#e6f4f1",
    mode: "dark",
  },
  {
    id: "sunset",
    name: "Sunset",
    blurb: "Dusky plum into a soft copper glow",
    swatch: "radial-gradient(circle at 100% 100%,#5a3420,#462a1c 30%,transparent 70%),linear-gradient(135deg,#12101e,#1b1629 35%,#271b24 65%,#382319)",
    fg: "#f2ece6",
    mode: "dark",
  },
  {
    id: "cyber",
    name: "Cyberpunk Neon",
    blurb: "Carbon navy, magenta & cyan edges",
    swatch: "radial-gradient(circle at 0% 0%,#4a1652,transparent 60%),radial-gradient(circle at 100% 100%,#0e3a4d,transparent 60%),#090a14",
    fg: "#eef2ff",
    mode: "dark",
  },
  { id: "forest", name: "Forest Moss", blurb: "Nordic pine with emerald moss", swatch: "radial-gradient(circle at 90% 100%,#1d3a2b,transparent 65%),linear-gradient(165deg,#0b1410,#13241c)", fg: "#e8efe9", mode: "dark" },
  { id: "ocean", name: "Ocean Abyss", blurb: "Midnight blue into pelagic teal", swatch: "radial-gradient(circle at 90% 100%,#124059,transparent 65%),linear-gradient(170deg,#07131f,#0c2433)", fg: "#e6f1f8", mode: "dark" },
  { id: "light", name: "Light", blurb: "Soft #DDDDDD daylight, low glare", swatch: "linear-gradient(135deg,#e6e6e6,#d2d2d2)", fg: "#111827", mode: "light" },
];

const THEME_COLOR: Record<BuiltinThemeId, string> = {
  ash: "#1e1e21",
  black: "#000000",
  night: "#07060e",
  aurora: "#061a1a",
  sunset: "#12101e",
  cyber: "#090a14",
  forest: "#0b1410",
  ocean: "#07131f",
  light: "#dddddd",
};

export function customThemeInfo(t: CustomTheme): ThemeInfo {
  const mode = classifyTheme(t);
  return {
    id: t.id,
    name: t.name,
    blurb: `${t.id.startsWith(SHARED_THEME) ? "Marketplace" : "Custom"}, ${mode === "light" ? "light" : "dark"}`,
    swatch: gradientCss(t),
    fg: mode === "light" ? "#111827" : "#f1f1f3",
    mode,
    custom: true,
  };
}

/** dark / light for any theme id (custom themes are classified by luminance) */
export function resolveMode(theme: ThemeId, customs: CustomTheme[]): ThemeMode {
  if (theme.startsWith("custom:")) {
    const t = customs.find((x) => x.id === theme);
    return t ? classifyTheme(t) : "dark";
  }
  return theme === "light" ? "light" : "dark";
}

/** the active theme's resolved mode — drives logos, contrast rules and notification icons */
export function useThemeMode(): ThemeMode {
  // returns a primitive, so the selector is stable
  return useStore((s) => resolveMode(s.settings.theme, s.settings.customThemes));
}

/** built-in themes followed by saved custom themes */
export function useThemeList(): ThemeInfo[] {
  const customs = useStore((s) => s.settings.customThemes);
  return useMemo(() => [...THEMES, ...customs.map(customThemeInfo)], [customs]);
}

/** inline tokens currently on <html> (so they can be removed on switch) */
let applied: string[] | null = null;

/** applies the theme and the glass to <html> (and mirrors them for the pre-render script in desktop.html) */
export function useApplyTheme() {
  const theme = useStore((s) => s.settings.theme);
  const customs = useStore((s) => s.settings.customThemes);
  const glass = useStore((s) => s.settings.liquidGlass);
  const panels = useStore((s) => s.settings.panelTransparency);
  const blur = useStore((s) => s.settings.glassBlur);
  const refract = useStore((s) => s.settings.refraction);
  const strength = useStore((s) => s.settings.refractionStrength);
  const float = useStore((s) => s.settings.floatingSidebar);
  const motion = useStore((s) => s.settings.motion);
  useLayoutEffect(() => {
    document.documentElement.dataset.motion = motion;
  }, [motion]);
  const custom = theme.startsWith("custom:") ? customs.find((x) => x.id === theme) : undefined;
  useLayoutEffect(() => {
    const root = document.documentElement;
    const mode = custom ? classifyTheme(custom) : theme === "light" ? "light" : "dark";
    // at first, what the pre-render script put there
    for (const k of applied ?? [...root.style]) root.style.removeProperty(k);
    root.dataset.theme = custom ? "custom" : theme.startsWith("custom:") ? "ash" : theme;
    root.dataset.mode = mode;
    root.dataset.glass = glass ? "on" : "off";
    root.dataset.refract = glass && refract ? "on" : "off";
    root.dataset.float = float ? "on" : "off";
    root.classList.toggle("dark", mode === "dark");
    const color = custom ? custom.stops[0] : THEME_COLOR[theme as BuiltinThemeId] ?? THEME_COLOR.ash;
    let vars: Record<string, string>;
    if (custom) vars = themeVars(custom, panels);
    else {
      const own = getComputedStyle(root);
      vars = builtinPanelVars({ surface: own.getPropertyValue("--color-surface"), panel: own.getPropertyValue("--color-panel") }, color, mode, panels);
    }
    // glass: black or white at 0%, nothing at all at 100%
    const clear = panels / 100;
    const tint = `rgb(${mode === "dark" ? "0 0 0" : "255 255 255"} / ${(1 - clear).toFixed(2)})`;
    if (glass) vars["--color-surface"] = tint;
    vars = { ...vars, "--glass-tint": tint, "--glass-clear": clear.toFixed(2), "--glass-blur": `${blur}px`, "--glass-fill": `${Math.round(96 - panels * 0.42)}%`, "--glass-light": String(strength / 100) };
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    applied = Object.keys(vars);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
    // windows of their own (the Ghosthand HUD) wear the same colors
    const palette = readPalette();
    if (palette) void desktop?.ghosthand?.theme?.(palette).catch(() => undefined);
    try {
      localStorage.setItem("spark.v2.theme", root.dataset.theme);
      localStorage.setItem("spark.v2.mode", mode);
      localStorage.setItem("spark.v2.glass", root.dataset.glass);
      localStorage.setItem("spark.v2.float", root.dataset.float);
      localStorage.setItem("spark.v2.themevars", varsToCss(vars));
    } catch {
      /* optional */
    }
  }, [theme, custom, glass, panels, blur, refract, strength, float]);
}

/** what glass does to whatever is behind it: bends it, like a thick, slightly uneven pane */
export function LiquidGlass() {
  const strength = useStore((s) => s.settings.refractionStrength);
  return (
    <svg aria-hidden width="0" height="0" className="pointer-events-none absolute">
      <filter id="liquid-glass" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="0.009 0.012" numOctaves="1" seed="7" result="noise" />
        <feGaussianBlur in="noise" stdDeviation="2" result="pane" />
        <feDisplacementMap in="SourceGraphic" in2="pane" scale={Math.round(strength * 1.2)} xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  );
}

export function ThemeCards({ compact = false }: { compact?: boolean }) {
  const theme = useStore((s) => s.settings.theme);
  const setTheme = useStore((s) => s.setTheme);
  const remove = useStore((s) => s.deleteCustomTheme);
  const setModal = useStore((s) => s.setModal);
  const publish = useMarket((s) => s.publish);
  const list = useThemeList();
  return (
    <div className={cx("grid gap-2.5", compact ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-3")}>
      {list.map((t) => {
        const active = t.id === theme;
        return (
          <div key={t.id} className="group relative">
            <button
              onClick={() => setTheme(t.id)}
              aria-pressed={active}
              title={t.custom ? `${t.name} (${t.mode})` : t.name}
              className={cx(
                "w-full overflow-hidden rounded-xl border text-left transition-colors",
                active ? "border-fg/60" : "border-line-strong hover:border-tint/30"
              )}
            >
              <div className={cx("relative", compact ? "h-11" : "h-20")} style={{ background: t.swatch }}>
                {/* mini UI preview: a panel + two text lines */}
                {!compact && (
                  <div className="absolute inset-x-3 bottom-2.5 space-y-1">
                    <div className="h-1.5 w-2/3 rounded-full opacity-80" style={{ background: t.fg }} />
                    <div className="h-1.5 w-1/3 rounded-full opacity-40" style={{ background: t.fg }} />
                  </div>
                )}
                {active && (
                  <span className="absolute right-2 top-2 grid size-5 place-items-center rounded-full bg-fg text-bg">
                    <IconCheck size={12} strokeWidth={2.6} />
                  </span>
                )}
              </div>
              <div className={cx("bg-panel", compact ? "px-2 py-1.5" : "px-3 py-2")}>
                <div className={cx("truncate font-medium", compact ? "text-[11px]" : "text-[12.5px]")}>{t.name}</div>
                {!compact && <div className="truncate text-[11px] text-faint">{t.blurb}</div>}
              </div>
            </button>
            {t.custom && !compact && !t.id.startsWith(SHARED_THEME) && (
              <button
                onClick={() => {
                  setModal(null);
                  publish({ type: "theme", themeId: t.id });
                }}
                className="absolute left-8.5 top-2 grid size-5 place-items-center rounded-full bg-black/45 text-white opacity-0 transition-opacity hover:bg-black/70 focus-visible:opacity-100 group-hover:opacity-100"
                title={`Share “${t.name}” in the Marketplace`}
                aria-label={`Share custom theme ${t.name} in the Marketplace`}
              >
                <IconUpload size={11} />
              </button>
            )}
            {t.custom && !compact && (
              <button
                onClick={() => remove(t.id)}
                className="absolute left-2 top-2 grid size-5 place-items-center rounded-full bg-black/45 text-white opacity-0 transition-opacity hover:bg-black/70 focus-visible:opacity-100 group-hover:opacity-100"
                title={`Delete “${t.name}”`}
                aria-label={`Delete custom theme ${t.name}`}
              >
                <IconX size={11} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
