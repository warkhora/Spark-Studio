/* Official dual-theme brand marks. The PNG follows the active theme's resolved
   mode: Light (or a custom theme classified light) → _LightTheme.png, every
   dark built-in (or a custom theme classified dark) → _DarkTheme.png. */

import { BUDDY_LOGO_ICON } from "@/core/types";
import { cx } from "./primitives";
import { useThemeMode } from "./themes";

export type BrandVariant = "studio" | "buddy";

export function brandLogoSrc(variant: BrandVariant, mode: "dark" | "light"): string {
  return `/icons/${variant === "studio" ? "SparkStudio" : "SparkBuddy"}_${mode === "light" ? "LightTheme" : "DarkTheme"}.png`;
}

export function BrandLogo({ variant, size = 20, className, title }: { variant: BrandVariant; size?: number; className?: string; title?: string }) {
  const mode = useThemeMode();
  const src = brandLogoSrc(variant, mode);
  return (
    <img
      // a new key per file replays the fade-in, so switching themes cross-fades the mark
      key={src}
      src={src}
      width={size}
      height={size}
      alt={title ?? (variant === "studio" ? "Spark Studio" : "SparkBuddy")}
      draggable={false}
      decoding="async"
      className={cx("brand-logo flex-none object-contain", className)}
      style={{ width: size, height: size }}
    />
  );
}

/** a SparkBuddy's avatar: the brand logo by default, or the emoji the user picked */
export function BuddyAvatar({ icon, size = 18, className }: { icon: string; size?: number; className?: string }) {
  if (!icon || icon === BUDDY_LOGO_ICON) return <BrandLogo variant="buddy" size={size} className={className} />;
  return (
    <span className={cx("leading-none", className)} style={{ fontSize: Math.round(size * 0.95) }} aria-hidden>
      {icon}
    </span>
  );
}
