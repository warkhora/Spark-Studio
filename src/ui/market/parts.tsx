/* Small Marketplace pieces: who made it, the Official and Verified marks, the counters, and the
   action bar on what you installed or published. */

import { useEffect, useState, type ReactNode } from "react";
import { officialLabel, OFFICIAL_NAME } from "@/core/market/admin";
import type { MarketItem } from "@/core/market/pack";
import { hasUpdate, installedOf, onInstalled, type Installed } from "@/state/market";
import { useMods } from "@/state/mods";
import { useStore } from "@/state/store";
import { IconDownload, IconEye, IconHeart, IconShield, IconSpark } from "../icons";
import { cx } from "../primitives";

/** never an email address: official creations say Spark Studio */
export const byline = (item: MarketItem) => (item.official ? OFFICIAL_NAME : item.authorName);

export function Marks({ item, className }: { item: MarketItem; className?: string }) {
  if (!item.official && !item.verified) return null;
  return (
    <span className={cx("inline-flex flex-wrap items-center gap-1", className)}>
      {item.official && (
        <span className="inline-flex items-center gap-1 rounded-full bg-spark/15 px-1.5 py-[1px] text-[10.5px] font-semibold text-spark" title="Made by Spark Studio">
          <IconSpark size={10} /> {officialLabel(item.type)}
        </span>
      )}
      {item.verified && !item.official && (
        <span className="inline-flex items-center gap-1 rounded-full bg-ok/12 px-1.5 py-[1px] text-[10.5px] font-semibold text-ok" title="Checked by Spark Studio">
          <IconShield size={10} /> Verified
        </span>
      )}
    </span>
  );
}

const short = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

export function Stats({ item, className }: { item: MarketItem; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2.5 text-[11.5px] tabular-nums text-faint", className)}>
      <span className="inline-flex items-center gap-1" title={`${item.likes} likes`}>
        <IconHeart size={11} /> {short(item.likes)}
      </span>
      <span className="inline-flex items-center gap-1" title={`${item.downloads} installs`}>
        <IconDownload size={11} /> {short(item.downloads)}
      </span>
      <span className="inline-flex items-center gap-1" title={`${item.views} views`}>
        <IconEye size={11} /> {short(item.views)}
      </span>
    </span>
  );
}

/** what you have installed from this item, kept up to date */
export function useInstalled(item: MarketItem): Installed | null {
  const [, redraw] = useState(0);
  useEffect(() => onInstalled(() => redraw((n) => n + 1)), []);
  // also when a mod, theme or skill is removed elsewhere
  useMods((s) => s.mods.length);
  useStore((s) => s.settings.customThemes.length + s.settings.skills.length);
  return installedOf(item);
}

export { hasUpdate };

/** the row of buttons under an installed or owned item */
export function ActionBar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("flex flex-wrap items-center gap-2 rounded-xl border border-line bg-tint/[0.03] p-2", className)}>{children}</div>;
}
