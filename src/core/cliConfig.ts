/* What the app shares with the `spark` command (userData/cli/config.json).
   It holds API keys, so the file exists only while the user has the CLI installed. */

import type { HistoryLevel } from "./agent/context";
import type { Effort } from "./effort";
import type { ProviderConfig } from "./providers";
import type { Skill } from "./skills/skills";
import type { CapabilityId } from "./types";

export interface CliConfig {
  app: "spark-studio";
  /** provider key: "anthropic", "custom:abc"… */
  provider: string;
  providers: Record<string, ProviderConfig>;
  models: Record<string, string>;
  subagentModel: string;
  effort: Effort;
  toolMode: "auto" | "native" | "text";
  historyLevel: HistoryLevel;
  web: boolean;
  permissions: Partial<Record<CapabilityId, "ask" | "allow">>;
  autoApproveEdits: boolean;
  autoVerify: boolean;
  skills: Skill[];
  /** the cross-session profile (empty unless it's switched on) */
  memory: string[];
}

/** the settings it is made from (a subset of the app's Settings) */
export interface CliSource extends Omit<CliConfig, "app" | "web" | "memory"> {
  webSearch: boolean;
  crossSessionMemory: boolean;
  memory: { text: string }[];
}

export const cliConfigOf = (s: CliSource): CliConfig => ({
  app: "spark-studio",
  provider: s.provider,
  // only providers that can be used
  providers: Object.fromEntries(Object.entries(s.providers).filter(([, c]) => c.apiKey?.trim() || c.baseUrl?.trim())),
  models: s.models,
  subagentModel: s.subagentModel,
  effort: s.effort,
  toolMode: s.toolMode,
  historyLevel: s.historyLevel,
  web: s.webSearch,
  permissions: s.permissions,
  autoApproveEdits: s.autoApproveEdits,
  autoVerify: s.autoVerify,
  skills: s.skills.filter((k) => k.enabled),
  memory: s.crossSessionMemory ? s.memory.map((m) => m.text) : [],
});
