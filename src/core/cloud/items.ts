/* Cloud sync: what syncs, and its exact shape. Everything else stays on the computer:
   conversations, files, connector and Telegram tokens, permission rules, spending
   alerts, memory, and (unless the user opts in) provider API keys.

   `clean` is applied to both sides before comparing, so a field this version doesn't
   know can't make two computers overwrite each other forever. */

import { BUILTIN_THEMES, normalizeCustomTheme } from "../theme";
import { BUDDY_LOGO_ICON, BUDDY_SCHEDULE_MS, DEFAULT_BUDDY_SCOPE, type BuddyConfig, type BuddyConnectorScope, type TeamConfig } from "../types";
import { EFFORT_LABEL, type Effort } from "../effort";
import type { ProviderConfig } from "../providers";
import type { Skill } from "../skills/skills";
import type { Settings } from "@/state/store";

export type Kind = "theme" | "skill" | "buddy" | "prefs" | "keys" | "cowork";
export type Data = Record<string, unknown>;
export interface Item {
  kind: Kind;
  id: string;
  data: Data;
}

export const docIdOf = (kind: Kind, id: string) => (kind === "prefs" || kind === "keys" ? kind : `${kind}_${encodeURIComponent(id)}`);

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 200) : []);
const obj = (v: unknown): Data => (v && typeof v === "object" && !Array.isArray(v) ? (v as Data) : {});
const effort = (v: unknown) => (typeof v === "string" && Object.hasOwn(EFFORT_LABEL, v) ? (v as Effort) : undefined);
const oneOf = <T extends string>(v: unknown, list: readonly T[]) => (list.includes(v as T) ? (v as T) : list[0]);

/* ---------------- buddies: the agent, not its conversation ----------------
   Not synced: paused and run times (each computer runs its own schedule), Telegram
   mirroring, and permission rules (one computer's "always allow" isn't another's). */

export type SyncedBuddy = Pick<BuddyConfig, "name" | "icon" | "mission" | "schedule" | "scheduledTask" | "provider" | "model" | "effort" | "connectors" | "disabledSkills" | "maxSteps" | "team">;

function cleanTeam(x: unknown): TeamConfig | undefined {
  const t = obj(x);
  const members = (Array.isArray(t.members) ? t.members : []).slice(0, 8).map((v, i) => {
    const m = obj(v);
    return { id: str(m.id, 40) || `m${i}`, name: str(m.name, 80) || "Agent", icon: str(m.icon, 40) || BUDDY_LOGO_ICON, role: str(m.role, 20_000), provider: str(m.provider, 200) || undefined, model: str(m.model, 300) || undefined };
  });
  return members.length ? { flow: oneOf(t.flow, ["sequence", "parallel"] as const), rounds: Math.min(3, Math.max(1, Math.round(Number(t.rounds)) || 1)), members } : undefined;
}

export function cleanBuddy(x: Data): SyncedBuddy {
  const scope = obj(x.connectors);
  return {
    name: str(x.name, 200),
    icon: str(x.icon, 40) || BUDDY_LOGO_ICON,
    mission: str(x.mission, 100_000),
    schedule: typeof x.schedule === "string" && Object.hasOwn(BUDDY_SCHEDULE_MS, x.schedule) ? (x.schedule as BuddyConfig["schedule"]) : "manual",
    scheduledTask: str(x.scheduledTask, 100_000),
    provider: str(x.provider, 200) || undefined,
    model: str(x.model, 300) || undefined,
    effort: effort(x.effort),
    connectors: Object.fromEntries(Object.entries(DEFAULT_BUDDY_SCOPE).map(([k, d]) => [k, typeof scope[k] === "boolean" ? scope[k] : d])) as unknown as BuddyConnectorScope,
    disabledSkills: strs(x.disabledSkills),
    maxSteps: Math.min(1000, Math.max(1, Math.round(Number(x.maxSteps)) || 40)),
    team: cleanTeam(x.team),
  };
}

export function cleanSkill(x: Data, id: string): Skill {
  return {
    id,
    name: str(x.name, 200),
    description: str(x.description, 4000),
    triggers: strs(x.triggers),
    body: str(x.body, 250_000),
    enabled: x.enabled !== false,
    source: "global",
  };
}

export type SyncedPrefs = Pick<Settings, "theme" | "liquidGlass" | "effort" | "webSearch" | "searchMode" | "toolMode" | "subagentModel" | "models">;

/** models of custom endpoints belong to the computer that has the endpoint */
export const sharedModels = (m: unknown) => Object.fromEntries(Object.entries(obj(m)).filter((e): e is [string, string] => !e[0].startsWith("custom:") && typeof e[1] === "string"));

export function cleanPrefs(x: Data): SyncedPrefs {
  const theme = str(x.theme, 100);
  return {
    theme: ((BUILTIN_THEMES as string[]).includes(theme) || theme.startsWith("custom:") ? theme : "ash") as SyncedPrefs["theme"],
    liquidGlass: x.liquidGlass !== false,
    effort: effort(x.effort) ?? "auto",
    webSearch: x.webSearch !== false,
    searchMode: oneOf(x.searchMode, ["spark", "provider"] as const),
    toolMode: oneOf(x.toolMode, ["auto", "native", "text"] as const),
    subagentModel: str(x.subagentModel, 300),
    models: sharedModels(x.models),
  };
}

/* ---------------- provider keys (opt-in, always encrypted) ---------------- */

const KEY_FIELDS = ["apiKey", "baseUrl", "name", "arenaAnthropic", "orSearch", "direct", "proxy", "manualModels", "local"] as const;
export type SyncedProvider = Pick<ProviderConfig, (typeof KEY_FIELDS)[number]>;

export function cleanKeys(x: Data): { providers: Record<string, SyncedProvider> } {
  const out: Record<string, SyncedProvider> = {};
  for (const [k, v] of Object.entries(obj(x.providers))) {
    const p = obj(v);
    if (!p.apiKey && !p.baseUrl) continue;
    out[k] = { apiKey: "", ...Object.fromEntries(KEY_FIELDS.filter((f) => p[f] !== undefined && p[f] !== "").map((f) => [f, p[f]])) } as SyncedProvider;
  }
  return { providers: out };
}

/** the synced settings of one provider replaced; what this computer discovered about it kept */
export function withKeys(local: ProviderConfig | undefined, next: SyncedProvider): ProviderConfig {
  const rest: Partial<ProviderConfig> = { ...local };
  for (const f of KEY_FIELDS) delete rest[f];
  return { ...rest, ...next };
}

/** null = not something this version can use */
export function clean(kind: Kind, id: string, data: Data): Data | null {
  if (kind === "theme") return normalizeCustomTheme({ ...data, id, createdAt: Number(data.createdAt) || 1 }) as Data | null;
  if (kind === "skill") return str(data.name, 200) ? (cleanSkill(data, id) as unknown as Data) : null;
  if (kind === "buddy") return cleanBuddy(data) as unknown as Data;
  if (kind === "prefs") return cleanPrefs(data) as unknown as Data;
  if (kind === "keys") return cleanKeys(data);
  if (kind === "cowork") return cleanCowork(data, id);
  return null;
}

/* ---------------- Spark Cowork: every file (docs, slides, sheets, motion, mail, canvas) and the folder list ---------------- */

/** a Firestore document holds at most 1 MiB: bigger files stay on their computer */
export const COWORK_MAX = 700_000;

/** checked, not copied: the same object comes back, so it's hashed once */
function cleanCowork(data: Data, id: string): Data | null {
  if (id === "_folders") return Array.isArray(data.folders) ? data : null;
  if (!["doc", "slides", "sheet", "motion", "mail", "canvas"].includes(data.kind as string) || typeof data.title !== "string" || !data.data || typeof data.data !== "object") return null;
  if (!Array.isArray(data.tags) || typeof data.createdAt !== "number" || typeof data.updatedAt !== "number") return null;
  return data;
}
