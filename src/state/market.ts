/* The Marketplace: what's in it, what's open, and what you're publishing. */

import { create } from "zustand";
import { addonOf, modFiles, SHARED_THEME, safeFiles, skillText, type MarketItem, type MarketType } from "@/core/market/pack";
import { readMod } from "@/core/mods/mod";
import { useMods } from "./mods";
import { parseSkillMd } from "@/core/skills/skills";
import { sameTheme, type CustomTheme } from "@/core/theme";
import type { Files } from "@/core/workspace/vfs";
import { useStore } from "./store";

export interface Publishing {
  type: MarketType;
  /** which conversation's files */
  sid?: string;
  skillId?: string;
  themeId?: string;
  /** an installed mod of yours */
  modId?: string;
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
  /** fresh counters or verification from Firestore */
  patch(item: MarketItem): void;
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
  patch: (item) => set((s) => ({ items: s.items?.map((x) => (x.id === item.id ? item : x)) ?? null })),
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
/** a mod, checked, to look at before installing */
export const modOf = async (item: MarketItem) => readMod(modFiles(await contentOf(item)));
export const addonContents = async (item: MarketItem) => addonOf(await contentOf(item));
export const projectFiles = async (item: MarketItem): Promise<Files> => safeFiles(await contentOf(item));
export const skillOf = async (item: MarketItem): Promise<string> => skillText(await contentOf(item));
export const coverOf = async (item: MarketItem): Promise<string> => (await cloud()).cover(item);

/** a copy in a new conversation */
export async function remix(item: MarketItem): Promise<void> {
  useStore.getState().openProject(item.title, await projectFiles(item));
  counted(item);
}

/** an install, counted once per person (signed in) */
export function counted(item: MarketItem, kind: "views" | "downloads" = "downloads"): void {
  void cloud()
    .then((c) => c.countOnce(item, kind))
    .catch(() => undefined);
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
  remember(item, { skills: [id] });
  counted(item);
  return name;
}

/** the themes you made yourself, which are the ones you can publish */
export const ownThemes = (all: CustomTheme[]) => all.filter((t) => !t.id.startsWith(SHARED_THEME));

/** the theme of yours that looks just like this Marketplace theme (yours, or one you installed before) */
export const ownedTheme = (all: CustomTheme[], item: MarketItem): CustomTheme | undefined => (item.theme ? sameTheme(all, item.theme) : undefined);

/** into your themes, and on; importing it again updates it. One that's already among your themes isn't added twice */
export function importTheme(item: MarketItem): void {
  const st = useStore.getState();
  const t = item.theme!;
  const { customThemes } = st.settings;
  const have = ownedTheme(customThemes, item);
  if (have) {
    st.setTheme(have.id);
    return st.toast(`Already in your themes, as “${have.name}”. It's on.`, "info");
  }
  if (customThemes.length >= 24 && !customThemes.some((x) => x.id === t.id)) return st.toast("You have 24 themes, which is the most that fit. Delete one in Settings, Appearance.", "error");
  st.saveCustomTheme(t);
  remember(item, { themes: [t.id] });
  counted(item);
  st.toast(`“${t.name}” is on. You'll find it with your themes.`, "success");
}

/* ---------------- what came from the Marketplace ---------------- */

export interface Installed {
  type: MarketType;
  version: string;
  updatedAt: number;
  mods?: string[];
  themes?: string[];
  skills?: string[];
}
const INSTALLED = "spark.market.installed";

export function installedItems(): Record<string, Installed> {
  try {
    const v = JSON.parse(localStorage.getItem(INSTALLED) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Record<string, Installed>) : {};
  } catch {
    return {};
  }
}
const listeners = new Set<() => void>();
export const onInstalled = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
function write(all: Record<string, Installed>) {
  try {
    localStorage.setItem(INSTALLED, JSON.stringify(all));
  } catch {
    /* only the Update button needs it */
  }
  listeners.forEach((f) => f());
}
function remember(item: MarketItem, what: Pick<Installed, "mods" | "themes" | "skills">) {
  write({ ...installedItems(), [item.id]: { type: item.type, version: item.version, updatedAt: item.updatedAt, ...what } });
}

/** installed, and still there */
export function installedOf(item: MarketItem): Installed | null {
  const r = installedItems()[item.id];
  if (!r) {
    // a theme or skill taken before 7.4 has no record
    if (item.type === "skill" && useStore.getState().settings.skills.some((x) => x.id === `market-${item.id}`)) return { type: "skill", version: "", updatedAt: 0, skills: [`market-${item.id}`] };
    return null;
  }
  const st = useStore.getState();
  const mods = useMods.getState().mods;
  const alive = (r.mods ?? []).some((id) => mods.some((m) => m.manifest.id === id)) || (r.themes ?? []).some((id) => st.settings.customThemes.some((t) => t.id === id)) || (r.skills ?? []).some((id) => st.settings.skills.some((x) => x.id === id));
  return alive ? r : null;
}

export const hasUpdate = (item: MarketItem, r: Installed | null) => !!r && item.updatedAt > r.updatedAt;

/** a mod, on at once */
export async function installMod(item: MarketItem): Promise<void> {
  const mod = readMod(modFiles(await contentOf(item)));
  useMods.getState().install(mod, { kind: "market", itemId: item.id, updatedAt: item.updatedAt }, true);
  remember(item, { mods: [mod.manifest.id] });
  counted(item);
  useStore.getState().toast(`“${mod.manifest.name}” is on. Turn it off any time in Settings, Mods.`, "success");
}

/** everything in an addon, installed and on, in one step; what you have already isn't added twice */
export async function installAddon(item: MarketItem): Promise<string> {
  const a = addonOf(await contentOf(item));
  const st = useStore.getState();
  const done: Required<Pick<Installed, "mods" | "themes" | "skills">> = { mods: [], themes: [], skills: [] };
  const parts: string[] = [];
  for (const files of a.mods) {
    const mod = readMod(files);
    useMods.getState().install(mod, { kind: "addon", itemId: item.id, updatedAt: item.updatedAt }, true);
    done.mods.push(mod.manifest.id);
  }
  if (done.mods.length) parts.push(done.mods.length === 1 ? "1 mod" : `${done.mods.length} mods`);
  a.themes.forEach((t, i) => {
    const have = sameTheme(useStore.getState().settings.customThemes, t);
    const id = have?.id ?? (`${SHARED_THEME}${item.id}-${i}` as CustomTheme["id"]);
    if (!have) useStore.getState().saveCustomTheme({ ...t, id });
    done.themes.push(id);
  });
  if (done.themes.length) {
    st.setTheme(done.themes[0] as CustomTheme["id"]);
    parts.push(done.themes.length === 1 ? "1 theme" : `${done.themes.length} themes`);
  }
  a.skills.forEach((text, i) => {
    const parsed = parseSkillMd(text, `${item.title} ${i + 1}`);
    const id = `addon-${item.id}-${i}`;
    const taken = new Set(useStore.getState().settings.skills.filter((s) => s.id !== id).map((s) => s.name));
    let name = parsed.name;
    for (let n = 2; taken.has(name); n++) name = `${parsed.name}-${n}`;
    useStore.getState().upsertSkill({ id, ...parsed, name, enabled: true, source: "global" });
    done.skills.push(id);
  });
  if (done.skills.length) parts.push(done.skills.length === 1 ? "1 skill" : `${done.skills.length} skills`);
  for (const p of a.projects) useStore.getState().openProject(p.title, safeFiles({ files: p.files }));
  if (a.projects.length) parts.push(a.projects.length === 1 ? "1 project" : `${a.projects.length} projects`);
  remember(item, done);
  counted(item);
  return parts.join(", ") || "nothing";
}

/** takes out what came from it (a project's copy stays: it's a conversation of yours) */
export function uninstall(item: MarketItem): void {
  const r = installedOf(item);
  if (!r) return;
  const st = useStore.getState();
  for (const id of r.mods ?? []) useMods.getState().remove(id);
  for (const id of r.themes ?? []) if (st.settings.customThemes.some((t) => t.id === id)) st.deleteCustomTheme(id);
  for (const id of r.skills ?? []) st.deleteSkill(id);
  const all = installedItems();
  delete all[item.id];
  write(all);
}
