/* ============================================================
   Reasoning / effort capability per provider + model, and the exact
   request fields each level maps to. Only levels a model actually
   accepts are offered; unknown models get no selector at all.

   Sources (verified Dec 2026):
   • Anthropic: output_config.effort low…max on Claude 4.6+ (adaptive
     thinking; Opus 5.5 / Fable cannot disable thinking). Older models
     (Haiku 4.5, Sonnet 4.5, Claude 3.x) use thinking.budget_tokens.
   • OpenRouter: reasoning.effort none|minimal|low|medium|high|xhigh|max;
     per-model levels come from the /models catalog when present.
   • Gemini (OpenAI-compatible): reasoning_effort low|medium|high;
     "none" only on 2.5 Flash; "minimal" is rejected on Gemini 3+.
   • Groq: reasoning_effort low|medium|high on GPT-OSS; none|default on Qwen3.
   ============================================================ */

import type { ProviderConfig } from "./providers";
import type { ProviderId } from "./types";

export type EffortLevel = "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export type Effort = "auto" | EffortLevel;

export const EFFORT_LABEL: Record<Effort, string> = {
  auto: "Auto",
  none: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
};

const ORDER: EffortLevel[] = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

export interface EffortSupport {
  levels: EffortLevel[];
  /** what the model does when nothing is sent */
  defaultHint?: string;
}

const CLAUDE_EFFORT: EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];
const CLAUDE_46: EffortLevel[] = ["low", "medium", "high", "max"];
const CLAUDE_BUDGET: EffortLevel[] = ["none", "low", "medium", "high"];

const claudeFamily = (m: string): "effort" | "effort46" | "budget" | null => {
  const id = m.toLowerCase().replace(/\./g, "-");
  if (!/claude/.test(id)) return null;
  if (/fable|mythos|opus-5|sonnet-5|haiku-5|opus-4-[78]/.test(id)) return "effort";
  if (/opus-4-6|sonnet-4-6/.test(id)) return "effort46";
  if (/haiku-4|sonnet-4-5|opus-4-[015]|claude-3/.test(id)) return "budget";
  return null;
};

/** Claude models whose thinking blocks are only accepted while everything before them is unchanged
    (older ones instead need them replayed inside a tool loop) */
export const thinkingIsBound = (model: string): boolean => claudeFamily(model) === "effort";

export function effortSupport(kind: ProviderId, model: string, cfg?: ProviderConfig): EffortSupport | null {
  const m = model.toLowerCase();
  switch (kind) {
    case "anthropic": {
      const fam = claudeFamily(m);
      if (fam === "effort") return { levels: CLAUDE_EFFORT, defaultHint: /opus-5-5|haiku-5-5/.test(m) ? "medium" : "high" };
      if (fam === "effort46") return { levels: CLAUDE_46, defaultHint: "high" };
      if (fam === "budget") return { levels: CLAUDE_BUDGET, defaultHint: "off" };
      return null;
    }
    case "openrouter": {
      const fromCatalog = cfg?.reasoning?.[model];
      if (fromCatalog?.length) return { levels: sortLevels(fromCatalog) };
      const fam = claudeFamily(m);
      if (fam === "effort") return { levels: CLAUDE_EFFORT };
      if (fam === "effort46") return { levels: CLAUDE_46 };
      if (fam === "budget") return { levels: CLAUDE_BUDGET };
      if (/openai\/(gpt-[56]|o\d)/.test(m)) return { levels: ["none", "minimal", "low", "medium", "high", "xhigh"] };
      if (/google\/gemini-2\.5-flash/.test(m)) return { levels: ["none", "low", "medium", "high"] };
      if (/google\/gemini/.test(m)) return { levels: ["low", "medium", "high"] };
      if (/x-ai\/grok/.test(m)) return { levels: ["low", "high"] };
      if (/deepseek|qwen|kimi|glm|minimax|gpt-oss/.test(m)) return { levels: ["none", "low", "medium", "high"] };
      return null;
    }
    case "gemini": {
      if (/gemini-2\.5-flash/.test(m)) return { levels: ["none", "low", "medium", "high"] };
      if (/gemini-2\.5-pro|gemini-[34]/.test(m)) return { levels: ["low", "medium", "high"] };
      return null;
    }
    case "groq": {
      if (/gpt-oss/.test(m)) return { levels: ["low", "medium", "high"], defaultHint: "medium" };
      if (/qwen3-32b|qwen-qwq|qwen\/qwen3-32b/.test(m)) return { levels: ["none", "high"] };
      return null;
    }
    default:
      return null; // arena routers + custom endpoints: unknown → no selector
  }
}

function sortLevels(list: string[]): EffortLevel[] {
  return ORDER.filter((l) => list.includes(l));
}

/** clamp a requested effort to what the model supports (nearest level, never invent one) */
export function resolveEffort(requested: Effort, support: EffortSupport | null): Effort {
  if (requested === "auto" || !support) return "auto";
  if (support.levels.includes(requested)) return requested;
  const want = ORDER.indexOf(requested);
  let best: EffortLevel = support.levels[0];
  for (const l of support.levels) if (Math.abs(ORDER.indexOf(l) - want) < Math.abs(ORDER.indexOf(best) - want)) best = l;
  return best;
}

const BUDGETS: Partial<Record<EffortLevel, number>> = { low: 4096, medium: 12000, high: 24000 };

/** request-body fields for a resolved effort (empty = send nothing) */
export function effortFields(kind: ProviderId, wire: "openai" | "anthropic", model: string, effort: Effort): Record<string, unknown> {
  if (effort === "auto") return {};
  if (wire === "anthropic") {
    if (kind !== "anthropic") return {};
    const fam = claudeFamily(model);
    if (fam === "budget") {
      if (effort === "none") return {};
      return { thinking: { type: "enabled", budget_tokens: BUDGETS[effort] ?? 12000 } };
    }
    return { output_config: { effort } };
  }
  switch (kind) {
    case "openrouter":
      return { reasoning: effort === "none" ? { effort: "none" } : { effort } };
    case "gemini":
      return { reasoning_effort: effort === "minimal" ? "low" : effort };
    case "groq":
      if (/qwen/.test(model.toLowerCase())) return { reasoning_effort: effort === "none" ? "none" : "default" };
      return { reasoning_effort: effort };
    default:
      return {};
  }
}
