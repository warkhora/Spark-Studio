/* Shared bits of the website: appearance, motion preference, logos. */

import { useSyncExternalStore } from "react";

export type SiteMode = "dark" | "light";

const listeners = new Set<() => void>();
const readMode = (): SiteMode => (document.documentElement.dataset.mode === "light" ? "light" : "dark");

export function useSiteMode(): SiteMode {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    readMode
  );
}

/** index.html applies the saved value before first paint; this changes it */
export function setSiteMode(m: SiteMode) {
  const r = document.documentElement;
  r.dataset.mode = m;
  r.dataset.theme = m === "light" ? "light" : "black";
  r.classList.toggle("dark", m === "dark");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", m === "light" ? "#f8f9fa" : "#000000");
  try {
    localStorage.setItem("spark.site.mode", m);
  } catch {
    /* storage blocked: lasts until reload */
  }
  listeners.forEach((l) => l());
}

const motion = matchMedia("(prefers-reduced-motion: reduce)");
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (cb) => {
      motion.addEventListener("change", cb);
      return () => motion.removeEventListener("change", cb);
    },
    () => motion.matches
  );
}

/** decorative: the product's name is always written next to it */
export function Logo({ size = 28, variant = "studio" }: { size?: number; variant?: "studio" | "buddy" }) {
  const mode = useSiteMode();
  return (
    <span className="flex flex-none items-center justify-center" style={{ width: size, height: size }}>
      {/* the artwork has wide margins: draw it larger than its box */}
      <img className="max-w-none flex-none" src={`/icons/Spark${variant === "buddy" ? "Buddy" : "Studio"}_${mode === "light" ? "Light" : "Dark"}Theme.png`} width={size * 1.4} height={size * 1.4} alt="" />
    </span>
  );
}
