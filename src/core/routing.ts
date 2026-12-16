/* ============================================================
   3-tier model routing (Settings → Models & Routing).

   • Planner (most capable, e.g. Opus): breaks a task down and writes the blueprint
     before any code or document is made.
   • Coder / Builder (balanced, e.g. Sonnet): does the work from the blueprint: code,
     sites and 3D scenes, documents and slides.
   • Tool & fast action (fastest, cheapest, e.g. Haiku or a local model): subagent
     searches, Ghosthand's quick UI steps, grammar checks, email summaries and other
     one-shot helpers.

   Auto-Optimize picks the three from the providers that are connected, so the expensive
   model only does the part that needs it.
   ============================================================ */

import { kindOf, modelListFor, type ProviderConfig, type ProviderKey } from "./providers";
import { priceOf } from "./pricing";

export type Tier = "planner" | "coder" | "tool";
export const TIERS: Tier[] = ["planner", "coder", "tool"];

export interface RouteSlot {
  provider: ProviderKey;
  model: string;
}

export interface RoutingSettings {
  /** route work by tier; off = the model picked in the composer does everything */
  enabled: boolean;
  /** pick the three from the connected providers (the slots below are then ignored) */
  auto: boolean;
  /** the planner writes a blueprint before Code and Cowork tasks */
  plannerPass: boolean;
  planner: RouteSlot;
  coder: RouteSlot;
  tool: RouteSlot;
}

const EMPTY: RouteSlot = { provider: "openrouter", model: "" };

export const DEFAULT_ROUTING: RoutingSettings = { enabled: false, auto: true, plannerPass: true, planner: EMPTY, coder: EMPTY, tool: EMPTY };

export const TIER_INFO: Record<Tier, { title: string; short: string; blurb: string; example: string }> = {
  planner: { title: "Planner", short: "Plans", blurb: "Highest intelligence. Breaks the task down, plans the architecture and does the hard reasoning before anything is built.", example: "e.g. Claude Opus" },
  coder: { title: "Coder / Builder", short: "Builds", blurb: "Balanced. Writes the code, builds sites and 3D scenes, and makes documents and slides from the planner's blueprint.", example: "e.g. Claude Sonnet" },
  tool: { title: "Tool & fast action", short: "Acts fast", blurb: "Fastest and cheapest. File searches and inspection, Ghosthand's quick UI steps, grammar checks and email triage.", example: "e.g. Claude Haiku or a local model" },
};

const slot = (v: unknown): RouteSlot => {
  const o = (v && typeof v === "object" ? v : {}) as Partial<RouteSlot>;
  return { provider: typeof o.provider === "string" && o.provider ? o.provider : EMPTY.provider, model: typeof o.model === "string" ? o.model.trim() : "" };
};

export function normalizeRouting(raw: unknown): RoutingSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<RoutingSettings>;
  return { enabled: r.enabled === true, auto: r.auto !== false, plannerPass: r.plannerPass !== false, planner: slot(r.planner), coder: slot(r.coder), tool: slot(r.tool) };
}

/* ---------------- Auto-Optimize ---------------- */

const NOT_CHAT = /embed|image|imagen|audio|tts|whisper|transcri|guard|rerank|moderation|dall-e|sora|veo|computer-use|search-preview|realtime/i;

/** what each tier looks for, best first */
const LOOKS: Record<Tier, RegExp[]> = {
  planner: [/opus/i, /gpt-5(\.\d+)?(-pro)?$|gpt-5(\.\d+)?-(pro|thinking)/i, /gemini-[\d.]+-pro/i, /\bo3\b(?!-mini)|o3-pro/i, /grok-4(?!.*fast)/i, /deepseek-(r1|reasoner)/i, /qwen3-max|kimi-k2/i, /gpt-oss-120b/i, /sonnet/i],
  coder: [/sonnet/i, /gpt-5(\.\d+)?(-codex)?$|gpt-5(\.\d+)?-codex/i, /gemini-[\d.]+-pro/i, /devstral|codestral|qwen.*coder/i, /deepseek-(v3|chat)/i, /glm-4|kimi/i, /gpt-oss-120b|llama-3\.3-70b/i, /opus/i],
  tool: [/haiku/i, /flash(?!.*(thinking|image))/i, /gpt-5(\.\d+)?-(mini|nano)|4\.1-mini|4o-mini/i, /gpt-oss-20b|llama-3\.[12]-8b|8b-instant|instant/i, /mini|lite|small|nano|gemma|phi|qwen.*(7b|8b|4b|3b)/i],
};

interface Candidate {
  provider: ProviderKey;
  model: string;
  local: boolean;
  price: number;
}

function candidates(providers: Record<string, ProviderConfig>, ready: (k: ProviderKey) => boolean, first: ProviderKey): Candidate[] {
  const keys = [first, ...Object.keys(providers).filter((k) => k !== first)].filter((k) => providers[k] && ready(k));
  const out: Candidate[] = [];
  for (const k of keys) {
    const cfg = providers[k];
    for (const m of modelListFor(kindOf(k), cfg)) {
      if (NOT_CHAT.test(m.id) || /router|preview-router/i.test(m.id)) continue;
      const p = priceOf(cfg, m.id);
      out.push({ provider: k, model: m.id, local: !!cfg.local, price: p ? p.in + p.out * 4 : Number.NaN });
    }
  }
  return out;
}

function pick(list: Candidate[], tier: Tier, taken: Set<string>): Candidate | null {
  const pool = tier === "tool" ? list : list.filter((c) => !c.local);
  for (const re of LOOKS[tier]) {
    const hit = pool.find((c) => re.test(c.model) && !taken.has(`${c.provider}/${c.model}`));
    if (hit) return hit;
  }
  // a local model makes a fine fast tier
  if (tier === "tool") return list.find((c) => c.local) ?? null;
  return null;
}

/** the best planner, coder and fast model among the connected providers */
export function autoRoute(providers: Record<string, ProviderConfig>, ready: (k: ProviderKey) => boolean, active: { provider: ProviderKey; model: string }): Record<Tier, RouteSlot> {
  const list = candidates(providers, ready, active.provider);
  const fallback: RouteSlot = { provider: active.provider, model: active.model };
  const taken = new Set<string>();
  const coder = pick(list, "coder", taken);
  if (coder) taken.add(`${coder.provider}/${coder.model}`);
  const planner = pick(list, "planner", taken) ?? coder;
  const toolPick = pick(list, "tool", new Set(planner ? [`${planner.provider}/${planner.model}`] : []));
  // the fast tier must not cost more than the builder
  const tool = toolPick && coder && Number.isFinite(toolPick.price) && Number.isFinite(coder.price) && toolPick.price > coder.price ? coder : toolPick ?? coder;
  const as = (c: Candidate | null): RouteSlot => (c ? { provider: c.provider, model: c.model } : fallback);
  return { planner: as(planner), coder: as(coder), tool: as(tool) };
}

/** the model for each tier now (Auto-Optimize works it out afresh, so newly connected providers count) */
export function routeTable(r: RoutingSettings, providers: Record<string, ProviderConfig>, ready: (k: ProviderKey) => boolean, active: { provider: ProviderKey; model: string }): Record<Tier, RouteSlot> {
  if (r.auto) return autoRoute(providers, ready, active);
  const use = (s: RouteSlot, or: RouteSlot): RouteSlot => (s.model && ready(s.provider) ? s : or);
  const main = { provider: active.provider, model: active.model };
  const coder = use(r.coder, main);
  return { planner: use(r.planner, coder), coder, tool: use(r.tool, coder) };
}

export const PLANNER_SYSTEM = `You are the planner in a three-model team. A builder model will carry out the task with tools; you only plan.
Write a short blueprint the builder can follow:
- Goal: one sentence.
- Approach: the architecture or structure, the key decisions and why.
- Steps: 3–10 numbered, concrete steps in order (files, components, sections or slides to make).
- Watch out: pitfalls, edge cases, what "done" means.
No code longer than a line or two. Under 300 words. Plain text, no preamble.`;
