/* The active theme's colors, resolved to plain CSS color values, for windows that can't read
   the app's CSS variables: the Spark Overlay's dropdowns and the Ghosthand HUD (v7.6). */

export interface Palette {
  mode: "dark" | "light";
  /** popovers, menus and dialogs */
  panel: string;
  fg: string;
  muted: string;
  faint: string;
  line: string;
  hover: string;
}

const VARS: Record<Exclude<keyof Palette, "mode">, string> = {
  panel: "--color-panel",
  fg: "--color-fg",
  muted: "--color-muted",
  faint: "--color-faint",
  line: "--color-line-strong",
  hover: "--color-hover",
};

/** a computed color, and nothing that could be anything else */
export const SAFE_COLOR = /^(rgba?\([\d.,\s%/]+\)|color\(srgb[\d.\s/%-]+\)|#[0-9a-f]{3,8})$/i;

export function readPalette(): Palette | null {
  if (typeof document === "undefined" || !document.body) return null;
  const probe = document.createElement("i");
  probe.style.cssText = "position:fixed;left:-99px;top:-99px;width:1px;height:1px;pointer-events:none;visibility:hidden";
  document.body.appendChild(probe);
  try {
    const out = { mode: document.documentElement.dataset.mode === "light" ? "light" : "dark" } as Palette;
    for (const [k, v] of Object.entries(VARS) as [keyof typeof VARS, string][]) {
      probe.style.color = `var(${v})`;
      const c = getComputedStyle(probe).color.trim();
      if (!SAFE_COLOR.test(c) || c.length > 80) return null;
      out[k] = c;
    }
    return out;
  } finally {
    probe.remove();
  }
}
