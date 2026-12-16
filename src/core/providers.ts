/* ============================================================
   Provider registry — the ONLY place that knows about endpoints,
   auth headers and provider-specific request extras.

   Rules (deliberately enforced here):
   • Any non-empty key string is accepted. No prefix regexes.
   • Requests are routed strictly to the SELECTED provider. A model
     id's vendor prefix never re-routes a request elsewhere.
   • Provider-specific fields are produced only by that provider's
     `extras()` — nothing incompatible leaks across providers.
   ============================================================ */

import { formatModelDisplayName } from "./modelName";
import { rankModels } from "./modelRank";
import { isDesktop } from "./platform";
import type { ProviderId } from "./types";

export type Wire = "openai" | "anthropic";

export interface ProviderConfig {
  apiKey: string;
  /** custom base URL (required for `custom`, optional override for others) */
  baseUrl?: string;
  /** Arena only: talk to the Anthropic-compatible /v1/messages endpoint */
  arenaAnthropic?: boolean;
  /** OpenRouter only: web search engine */
  orSearch?: "server-tools" | "web-plugin";
  /** models discovered during validation */
  models?: string[];
  /** vision-capable ids discovered during validation (when the catalog says so) */
  visionModels?: string[];
  /** live prices from the provider catalog, USD per 1M tokens */
  livePrices?: Record<string, { in: number; out: number }>;
  validatedAt?: number;
  /** Arena / Anthropic only: call the upstream host directly instead of via /api/proxy */
  direct?: boolean;
  /** custom presets: display name (e.g. "Local Ollama") */
  name?: string;
  /** custom presets: route through the site's /api/proxy (for endpoints without browser CORS) */
  proxy?: boolean;
  /** custom presets: model ids typed by hand (merged with discovered ones) */
  manualModels?: string[];
  /** OpenRouter: reasoning levels per model, from the catalog */
  reasoning?: Record<string, string[]>;
  /** custom presets that cost nothing: a model on this computer, or the user's own Cloud GPU */
  local?: LocalKind;
}

export type LocalKind = "ollama" | "lmstudio" | "local" | "colab";

/** the free endpoints Spark knows how to find */
export const LOCAL_PRESETS: Record<LocalKind, { name: string; baseUrl: string; blurb: string }> = {
  ollama: { name: "Ollama", baseUrl: "http://localhost:11434/v1", blurb: "Runs models on this computer. Free." },
  lmstudio: { name: "LM Studio", baseUrl: "http://localhost:1234/v1", blurb: "Its local server, from the Developer tab. Free." },
  local: { name: "Local endpoint", baseUrl: "http://localhost:8000/v1", blurb: "vLLM, llama.cpp, Jan or any OpenAI-compatible server on your machine or network." },
  colab: { name: "Cloud GPU", baseUrl: "", blurb: "A free Google Colab GPU, reached through a tunnel URL." },
};

export interface ExtrasInput {
  webSearch: boolean;
  /** native function tools are being sent this request */
  hasFunctionTools: boolean;
  modelId: string;
  /** rough prompt size, lets OpenRouter enable context compression only when useful */
  approxPromptTokens: number;
}

export interface ProviderDef {
  id: ProviderId;
  name: string;
  /** compact label for tight UI */
  short: string;
  tagline: string;
  defaultBaseUrl: string;
  keyUrl?: string;
  /** how the key is validated */
  validation: "models" | "probe";
  /** models always shown in the picker for this provider (pinned first) */
  pinned: { id: string; label: string; badge?: string }[];
  /** curated fallbacks when /models cannot be listed */
  fallbackModels: string[];
  /** which built-in web search this provider exposes (null = none) */
  webSearchLabel: string | null;
  /** returns the wire for a given config */
  wire: (cfg: ProviderConfig) => Wire;
  /** provider-specific body fields — tools/plugins/etc. */
  extras: (input: ExtrasInput, cfg: ProviderConfig) => {
    /** extra entries appended to the `tools` array */
    serverTools?: Record<string, unknown>[];
    /** top-level body fields */
    body?: Record<string, unknown>;
  };
}

const trimSlash = (s: string) => s.replace(/\/+$/, "");

export const PROVIDERS: Record<ProviderId, ProviderDef> = {
  arena: {
    id: "arena",
    name: "Arena.ai",
    short: "Arena",
    tagline: "Arena routers incl. the Max coding router",
    defaultBaseUrl: "https://api.arena.ai/v1",
    keyUrl: "https://arena.ai",
    validation: "models",
    pinned: [{ id: "coding-router-preview", label: "Max · Coding Router", badge: "MAX" }],
    fallbackModels: [],
    webSearchLabel: null,
    wire: (cfg) => (cfg.arenaAnthropic ? "anthropic" : "openai"),
    extras: () => ({}),
  },

  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    short: "OpenRouter",
    tagline: "Hundreds of models, one key",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    keyUrl: "https://openrouter.ai/keys",
    validation: "models",
    pinned: [],
    fallbackModels: [
      "anthropic/claude-opus-5.5",
      "anthropic/claude-sonnet-5.5",
      "openai/gpt-6.2-sol",
      "google/gemini-4-neon",
      "qwen/qwen4-max",
      "moonshotai/kimi-k3.1-pro",
    ],
    webSearchLabel: "OpenRouter web search",
    wire: () => "openai",
    extras: ({ webSearch, hasFunctionTools, approxPromptTokens }, cfg) => {
      const plugins: { id: string }[] = [];
      const serverTools: Record<string, unknown>[] = [];
      const engine = cfg.orSearch ?? "server-tools";
      if (webSearch) {
        if (engine === "web-plugin") plugins.push({ id: "web" });
        else serverTools.push({ type: "openrouter:web_search" }, { type: "openrouter:web_fetch" });
      }
      // response-healing repairs malformed tool-call JSON server-side
      if (hasFunctionTools) plugins.push({ id: "response-healing" });
      // only compress when the history is actually large
      if (approxPromptTokens > 60_000) plugins.push({ id: "context-compression" });
      return {
        serverTools,
        body: {
          ...(plugins.length ? { plugins } : {}),
          usage: { include: true },
        },
      };
    },
  },

  groq: {
    id: "groq",
    name: "Groq",
    short: "Groq",
    tagline: "Ultra-fast inference",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    keyUrl: "https://console.groq.com/keys",
    validation: "models",
    pinned: [],
    fallbackModels: ["openai/gpt-oss-120b", "llama-3.3-70b-versatile", "groq/compound"],
    webSearchLabel: "Groq browser search",
    wire: () => "openai",
    extras: ({ webSearch }) => ({
      // Groq built-ins; standard OpenAI function tools are passed separately.
      serverTools: webSearch ? [{ type: "browser_search" }, { type: "code_execution" }] : [],
    }),
  },

  anthropic: {
    id: "anthropic",
    name: "Anthropic",
    short: "Anthropic",
    tagline: "Claude, direct — with prompt caching",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    keyUrl: "https://console.anthropic.com/settings/keys",
    validation: "probe",
    pinned: [
      { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
      { id: "claude-fable-5-2", label: "Claude Fable 5.2" },
    ],
    fallbackModels: [
      "claude-fable-5-1",
      "claude-opus-5",
      "claude-opus-4-8",
      "claude-sonnet-5",
      "claude-sonnet-4-6",
      "claude-haiku-4-5",
    ],
    webSearchLabel: "Claude web search",
    wire: () => "anthropic",
    extras: ({ webSearch, modelId }) => {
      // dynamic-filtering variant on current models; basic variant on older ones
      const legacy = /haiku-4|sonnet-4-5|opus-4-[0-5]\b|claude-3/.test(modelId);
      return {
        serverTools: webSearch
          ? [{ type: legacy ? "web_search_20250305" : "web_search_20260209", name: "web_search", max_uses: 5 }]
          : [],
      };
    },
  },

  gemini: {
    id: "gemini",
    name: "Google AI Studio",
    short: "Gemini",
    tagline: "Gemini via the OpenAI-compatible endpoint",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyUrl: "https://aistudio.google.com/app/apikey",
    validation: "models",
    pinned: [],
    fallbackModels: ["gemini-4-neon", "gemini-4-hydrogen", "gemini-3.8-flash"],
    webSearchLabel: "Grounding with Google Search",
    wire: () => "openai",
    extras: ({ webSearch }) => ({
      serverTools: webSearch ? [{ google_search: {} }] : [],
    }),
  },

  custom: {
    id: "custom",
    name: "Custom OpenAI-Compatible",
    short: "Custom",
    tagline: "Any endpoint that speaks /chat/completions",
    defaultBaseUrl: "",
    validation: "models",
    pinned: [],
    fallbackModels: [],
    webSearchLabel: null,
    wire: () => "openai",
    extras: () => ({}),
  },
};

/* ---------------- provider keys ----------------
   Built-ins are keyed by their id ("openrouter"). Custom OpenAI-compatible
   presets are keyed "custom:<slug>", so users can keep several (Ollama,
   Together, a private proxy…). Core functions take the provider KIND. */

export type ProviderKey = string;

export const BUILTIN_ORDER: ProviderId[] = ["arena", "openrouter", "anthropic", "gemini", "groq"];
const ALL_KINDS: ProviderId[] = [...BUILTIN_ORDER, "custom"];

export const isProviderId = (v: unknown): v is ProviderId => typeof v === "string" && (ALL_KINDS as string[]).includes(v);
export const isCustomKey = (k: string) => /^custom:[\w-]+$/.test(k);
export const isValidKey = (k: unknown): k is ProviderKey =>
  typeof k === "string" && ((isProviderId(k) && k !== "custom") || isCustomKey(k));
export const kindOf = (key: ProviderKey): ProviderId => (isCustomKey(key) || key === "custom" ? "custom" : isProviderId(key) ? key : "openrouter");
export const defOf = (key: ProviderKey): ProviderDef => PROVIDERS[kindOf(key)];
export const labelOf = (key: ProviderKey, cfg?: ProviderConfig) => cfg?.name?.trim() || defOf(key).name;
export const shortOf = (key: ProviderKey, cfg?: ProviderConfig) => cfg?.name?.trim() || defOf(key).short;
export const newCustomKey = () => `custom:${Math.random().toString(36).slice(2, 8)}`;

/* ---------------- CORS proxy ----------------
   Arena and Anthropic don't send Access-Control-Allow-Origin for arbitrary
   web origins, so the browser can't call them directly. Requests go through
   our own same-origin proxy instead: the Vercel Function api/proxy.ts in
   production, and the same handler mounted by vite.config.ts locally.
   A custom base URL or the "direct" switch bypasses it. Custom presets can
   opt in; the real base URL then travels in the x-spark-target header. */

const PROXIED: Partial<Record<ProviderId, string>> = { arena: "arena", anthropic: "anthropic" };

export const isProxyable = (id: ProviderId) => id in PROXIED;

export function usesProxy(id: ProviderId, cfg: ProviderConfig): boolean {
  // the desktop app has no CORS limits: it always talks to providers directly
  if (isDesktop || typeof location === "undefined") return false;
  if (id === "custom") return !!cfg.proxy && !!cfg.baseUrl?.trim();
  return isProxyable(id) && !cfg.direct && !cfg.baseUrl?.trim();
}

/** effective base URL for a provider config */
export function baseUrlOf(id: ProviderId, cfg: ProviderConfig): string {
  if (id === "custom" && usesProxy(id, cfg)) return `${location.origin}/api/proxy/custom`;
  const override = cfg.baseUrl?.trim();
  if (override) return trimSlash(override);
  if (usesProxy(id, cfg)) return `${location.origin}/api/proxy/${PROXIED[id]}/v1`;
  return trimSlash(PROVIDERS[id].defaultBaseUrl);
}

const proxyHeaders = (id: ProviderId, cfg: ProviderConfig): Record<string, string> =>
  id === "custom" && usesProxy(id, cfg) ? { "x-spark-target": trimSlash(cfg.baseUrl!.trim()) } : {};

export interface Endpoint {
  url: string;
  headers: Record<string, string>;
  wire: Wire;
}

/** chat endpoint + headers for the selected provider. No cross-provider fallback. */
export function chatEndpoint(id: ProviderId, cfg: ProviderConfig): Endpoint {
  const def = PROVIDERS[id];
  const base = baseUrlOf(id, cfg);
  const wire = def.wire(cfg);
  if (!base) throw new Error(`${cfg.name || def.name}: no base URL configured.`);

  if (wire === "anthropic") {
    return {
      wire,
      url: `${base}/messages`,
      headers: {
        "content-type": "application/json",
        "x-api-key": cfg.apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
    };
  }

  const headers: Record<string, string> = { "content-type": "application/json", ...proxyHeaders(id, cfg) };
  // local endpoints (Ollama, LM Studio) often need no key at all
  if (cfg.apiKey.trim()) headers.authorization = `Bearer ${cfg.apiKey}`;
  if (id === "openrouter") {
    headers["HTTP-Referer"] = isDesktop || typeof location === "undefined" ? "https://sparkstudioai.vercel.app" : location.origin;
    headers["X-Title"] = "Spark Studio";
  }
  return { wire, url: `${base}/chat/completions`, headers };
}

/** GET /models endpoint used for validation + discovery */
export function modelsEndpoint(id: ProviderId, cfg: ProviderConfig): { url: string; headers: Record<string, string> } | null {
  const base = baseUrlOf(id, cfg);
  if (!base) return null;
  if (PROVIDERS[id].wire(cfg) === "anthropic") {
    return {
      url: `${base}/models`,
      headers: {
        "x-api-key": cfg.apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
    };
  }
  const headers: Record<string, string> = { ...proxyHeaders(id, cfg) };
  if (cfg.apiKey.trim()) headers.authorization = `Bearer ${cfg.apiKey}`;
  return { url: `${base}/models`, headers };
}

export interface ListedModel {
  id: string;
  label: string;
  badge?: string;
  /** goes under "Recommended" */
  recommended?: boolean;
}

/** every model the picker should show for a provider, best first: the recommended and newest ones, then older ones */
export function modelListFor(id: ProviderId, cfg: ProviderConfig | undefined): ListedModel[] {
  const def = PROVIDERS[id];
  const seen = new Set<string>();
  const out: ListedModel[] = [];
  const push = (m: ListedModel) => {
    if (!m.id || seen.has(m.id)) return;
    seen.add(m.id);
    out.push(m);
  };
  def.pinned.forEach(push);
  (cfg?.manualModels ?? []).forEach((m) => push({ id: m, label: formatModelDisplayName(m) }));
  (cfg?.models ?? []).forEach((m) => push({ id: m, label: formatModelDisplayName(m) }));
  if (!cfg?.models?.length && !cfg?.manualModels?.length) def.fallbackModels.forEach((m) => push({ id: m, label: formatModelDisplayName(m) }));
  const byId = new Map(out.map((m) => [m.id, m]));
  // Arena's router and models typed by hand stay on top
  const own = new Set([...out.filter((m) => m.badge).map((m) => m.id), ...(cfg?.manualModels ?? [])]);
  const top = out.filter((m) => own.has(m.id)).map((m) => ({ ...m, recommended: true }));
  return [...top, ...rankModels(out.filter((m) => !own.has(m.id)).map((m) => m.id)).map((r) => ({ ...byId.get(r.id)!, recommended: r.recommended }))];
}

export { formatModelDisplayName };
