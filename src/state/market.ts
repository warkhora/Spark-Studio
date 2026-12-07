/* The Marketplace: what's in it, what's open, and what you're publishing. */

import { create } from "zustand";
import { safeFiles, skillText, type MarketItem, type MarketType } from "@/core/market/pack";
import { parseSkillMd } from "@/core/skills/skills";
import type { Files } from "@/core/workspace/vfs";
import { useStore } from "./store";

export interface Publishing {
  type: MarketType;
  /** which conversation's files */
  sid?: string;
  skillId?: string;
  /** a new version of this one */
  item?: MarketItem;
}

interface MarketState {
  items: MarketItem[] | null;
  more: boolean;
  loading: boolean;
  error: string | null;
  open: string | null;
  publishing: Publishing | null;
  load(more?: boolean): Promise<void>;
  show(id: string | null): void;
  publish(p: Publishing | null): void;
  /** after publishing */
  put(item: MarketItem): void;
  drop(item: MarketItem): Promise<void>;
}

const cloud = () => import("./marketCloud");

export const useMarket = create<MarketState>()((set, get) => ({
  items: null,
  more: false,
  loading: false,
  error: null,
  open: null,
  publishing: null,
  load: async (more = false) => {
    if (get().loading) return;
    set({ loading: true, error: null });
    try {
      const r = await (await cloud()).list(more);
      set((s) => ({ items: more ? [...(s.items ?? []), ...r.items.filter((x) => !s.items?.some((y) => y.id === x.id))] : r.items, more: r.more }));
    } catch (e) {
      set({ error: (e as Error).message });
    } finally {
      set({ loading: false });
    }
  },
  show: (open) => set({ open }),
  publish: (publishing) => set({ publishing }),
  put: (item) => set((s) => ({ items: [item, ...(s.items ?? []).filter((x) => x.id !== item.id)], publishing: null, open: item.id })),
  drop: async (item) => {
    await (await cloud()).unpublish(item);
    set((s) => ({ items: (s.items ?? []).filter((x) => x.id !== item.id), open: null }));
  },
}));

/* ---------------- taking something ---------------- */

const kept = new Map<string, Promise<unknown>>();
/** its files or its skill; read once */
function contentOf(item: MarketItem): Promise<unknown> {
  const key = `${item.id}:${item.updatedAt}`;
  let p = kept.get(key);
  if (!p) {
    p = cloud().then((c) => c.content(item));
    kept.set(key, p);
    p.catch(() => kept.delete(key));
    if (kept.size > 12) kept.delete(kept.keys().next().value!);
  }
  return p;
}
export const projectFiles = async (item: MarketItem): Promise<Files> => safeFiles(await contentOf(item));
export const skillOf = async (item: MarketItem): Promise<string> => skillText(await contentOf(item));
export const coverOf = async (item: MarketItem): Promise<string> => (await cloud()).cover(item);

/** a copy in a new conversation */
export async function remix(item: MarketItem): Promise<void> {
  useStore.getState().openProject(item.title, await projectFiles(item));
}

/** into Settings, Skills; importing it again updates it, and your own skill of that name is left alone */
export async function importSkill(item: MarketItem): Promise<string> {
  const parsed = parseSkillMd(await skillOf(item), item.title);
  const st = useStore.getState();
  const id = `market-${item.id}`;
  const taken = new Set(st.settings.skills.filter((s) => s.id !== id).map((s) => s.name));
  let name = parsed.name;
  for (let n = 2; taken.has(name); n++) name = `${parsed.name}-${n}`;
  st.upsertSkill({ id, ...parsed, name, enabled: true, source: "global" });
  return name;
}
