/* Installed Spark Mods: which are on, where their widgets sit, and safe mode.
   Kept in this account's own storage (spark.mods, switched with the account like every spark* key). */

import { create } from "zustand";
import type { HistoryLevel } from "@/core/agent/context";
import { MOD_LIMITS, type Mod, type ModManifest } from "@/core/mods/mod";

export type ModSource = { kind: "market"; itemId: string; updatedAt: number } | { kind: "workspace"; sid: string } | { kind: "addon"; itemId: string; updatedAt: number } | { kind: "local" };

export interface InstalledMod extends Mod {
  enabled: boolean;
  source: ModSource;
  installedAt: number;
}

export interface WidgetPlace {
  x?: number;
  y?: number;
  hidden?: boolean;
  /** set by the widget itself (SparkModAPI resize) */
  w?: number;
  h?: number;
}

interface ModsState {
  mods: InstalledMod[];
  /** every mod off at once, without forgetting which were on */
  safeMode: boolean;
  places: Record<string, WidgetPlace>;
  /** set by the mods while they run (checked tokens) */
  live: Record<string, Record<string, string>>;
  /** stopped this session, and why */
  stopped: Record<string, string>;
  install(mod: Mod, source: ModSource, enable?: boolean): InstalledMod;
  toggle(id: string, on?: boolean): void;
  remove(id: string): void;
  setSafeMode(on: boolean): void;
  place(key: string, p: WidgetPlace): void;
  setLive(id: string, tokens: Record<string, string> | null): void;
  stop(id: string, why: string): void;
}

const KEY = "spark.mods";
const MAX = 24;

function load(): Pick<ModsState, "mods" | "safeMode" | "places"> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<ModsState> | null;
    if (raw && Array.isArray(raw.mods))
      return {
        mods: raw.mods.filter((m) => m && m.manifest && typeof m.manifest.id === "string" && m.files && typeof m.files === "object").slice(0, MAX),
        safeMode: raw.safeMode === true || new URLSearchParams(location.search).has("safe"),
        places: raw.places && typeof raw.places === "object" ? raw.places : {},
      };
  } catch {
    /* a broken copy: start without mods */
  }
  return { mods: [], safeMode: new URLSearchParams(location.search).has("safe"), places: {} };
}

let timer: number | undefined;
function save(s: ModsState) {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ mods: s.mods, safeMode: s.safeMode, places: s.places }));
    } catch {
      useModsToast?.("Your mods couldn't be saved: storage is full.");
    }
  }, 150);
}
let useModsToast: ((t: string) => void) | null = null;
export const setModsToast = (fn: (t: string) => void) => (useModsToast = fn);

export const useMods = create<ModsState>()((set, get) => ({
  ...load(),
  live: {},
  stopped: {},
  install: (mod, source, enable = true) => {
    const old = get().mods.find((m) => m.manifest.id === mod.manifest.id);
    if (!old && get().mods.length >= MAX) throw new Error(`You have ${MAX} mods, which is the most. Remove one in Settings, Mods.`);
    const next: InstalledMod = { ...mod, enabled: enable || (old?.enabled ?? false), source, installedAt: Date.now() };
    set((s) => ({ mods: old ? s.mods.map((m) => (m === old ? next : m)) : [...s.mods, next], stopped: omit(s.stopped, mod.manifest.id), live: omit(s.live, mod.manifest.id) }));
    save(get());
    return next;
  },
  toggle: (id, on) => {
    set((s) => ({ mods: s.mods.map((m) => (m.manifest.id === id ? { ...m, enabled: on ?? !m.enabled } : m)), stopped: omit(s.stopped, id), live: omit(s.live, id) }));
    save(get());
  },
  remove: (id) => {
    set((s) => ({ mods: s.mods.filter((m) => m.manifest.id !== id), live: omit(s.live, id), stopped: omit(s.stopped, id), places: Object.fromEntries(Object.entries(s.places).filter(([k]) => !k.startsWith(`${id}/`))) }));
    try {
      localStorage.removeItem(dataKey(id));
    } catch {
      /* nothing to remove */
    }
    save(get());
  },
  setSafeMode: (safeMode) => {
    set({ safeMode, live: {} });
    save(get());
  },
  place: (key, p) => {
    set((s) => ({ places: { ...s.places, [key]: { ...s.places[key], ...p } } }));
    save(get());
  },
  setLive: (id, tokens) => set((s) => ({ live: tokens && Object.keys(tokens).length ? { ...s.live, [id]: tokens } : omit(s.live, id) })),
  stop: (id, why) => set((s) => ({ stopped: { ...s.stopped, [id]: why }, live: omit(s.live, id) })),
}));

function omit<T>(o: Record<string, T>, k: string): Record<string, T> {
  if (!(k in o)) return o;
  const { [k]: _, ...rest } = o;
  return rest;
}

/** the mods running now */
export const runningMods = (s: Pick<ModsState, "mods" | "safeMode" | "stopped">): InstalledMod[] => (s.safeMode ? [] : s.mods.filter((m) => m.enabled && !s.stopped[m.manifest.id]));

/** a mod's history pacing wins over Settings while it's on (the first one that sets it) */
export function modHistory(): { level: HistoryLevel; by: string } | null {
  const m = runningMods(useMods.getState()).find((x) => x.manifest.pacing.history);
  return m ? { level: m.manifest.pacing.history!, by: m.manifest.name } : null;
}

/* ---------------- a mod's own storage ---------------- */

export const dataKey = (id: string) => `spark.mods.data.${id}`;

export function modData(id: string): Record<string, unknown> {
  try {
    const v = JSON.parse(localStorage.getItem(dataKey(id)) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function setModData(id: string, data: Record<string, unknown>): void {
  const text = JSON.stringify(data);
  if (text.length > MOD_LIMITS.storage) throw new Error(`A mod can keep at most ${MOD_LIMITS.storage / 1000} KB.`);
  localStorage.setItem(dataKey(id), text);
}

export const installedFrom = (itemId: string) => useMods.getState().mods.filter((m) => (m.source.kind === "market" || m.source.kind === "addon") && m.source.itemId === itemId);
export type { ModManifest };
