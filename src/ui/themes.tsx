import { useEffect, useLayoutEffect, useMemo } from "react";
import { classifyTheme, gradientCss, themeVars, varsToCss, type BuiltinThemeId, type CustomTheme, type ThemeMode } from "@/core/theme";
import { useStore, type ThemeId } from "@/state/store";
import { IconCheck, IconX } from "./icons";
import { cx } from "./primitives";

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
  { id: "light", name: "Light", blurb: "Crisp, low-glare daylight", swatch: "linear-gradient(135deg,#ffffff,#f3f4f6)", fg: "#111827", mode: "light" },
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
  light: "#f8f9fa",
};

export function customThemeInfo(t: CustomTheme): ThemeInfo {
  const mode = classifyTheme(t);
  return {
    id: t.id,
    name: t.name,
    blurb: `Custom · ${mode === "light" ? "light" : "dark"}`,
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

/** inline custom-theme tokens currently on <html> (so they can be removed on switch) */
let appliedVars: string[] = [];

/** applies the theme to <html> (and mirrors it for the pre-render script in index.html) */
export function useApplyTheme() {
  const theme = useStore((s) => s.settings.theme);
  const customs = useStore((s) => s.settings.customThemes);
  const glass = useStore((s) => s.settings.liquidGlass);
  const motion = useStore((s) => s.settings.motion);
  useLayoutEffect(() => {
    document.documentElement.dataset.motion = motion;
  }, [motion]);
  const custom = theme.startsWith("custom:") ? customs.find((x) => x.id === theme) : undefined;
  useEffect(() => {
    const root = document.documentElement;
    const mode = custom ? classifyTheme(custom) : theme === "light" ? "light" : "dark";
    const vars = custom ? themeVars(custom) : null;
    for (const k of appliedVars) root.style.removeProperty(k);
    appliedVars = [];
    if (vars) {
      for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
      appliedVars = Object.keys(vars);
    }
    root.dataset.theme = custom ? "custom" : theme.startsWith("custom:") ? "ash" : theme;
    root.dataset.mode = mode;
    root.classList.toggle("dark", mode === "dark");
    const color = custom ? custom.stops[0] : THEME_COLOR[theme as BuiltinThemeId] ?? THEME_COLOR.ash;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
    try {
      localStorage.setItem("spark.v2.theme", root.dataset.theme);
      localStorage.setItem("spark.v2.mode", mode);
      if (vars) localStorage.setItem("spark.v2.themevars", varsToCss(vars));
      else localStorage.removeItem("spark.v2.themevars");
    } catch {
      /* optional */
    }
  }, [theme, custom]);
  // Liquid Glass & Flowing Bubbles (Settings → Appearance)
  useEffect(() => {
    document.documentElement.dataset.glass = glass ? "on" : "off";
    try {
      localStorage.setItem("spark.v2.glass", glass ? "on" : "off");
    } catch {
      /* optional */
    }
  }, [glass]);
}

export function ThemeCards({ compact = false }: { compact?: boolean }) {
  const theme = useStore((s) => s.settings.theme);
  const setTheme = useStore((s) => s.setTheme);
  const remove = useStore((s) => s.deleteCustomTheme);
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
