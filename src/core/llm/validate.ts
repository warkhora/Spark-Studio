/* ============================================================
   Key validation + model discovery — always against the SELECTED
   provider's own host. No prefix checks: any non-empty string goes
   to the provider, and the provider alone decides.
   ============================================================ */

import { xfetch } from "../platform";
import { baseUrlOf, chatEndpoint, modelsEndpoint, PROVIDERS, type ProviderConfig } from "../providers";
import type { ProviderId } from "../types";
import { extractErrorDetail } from "./errors";

export interface ValidationResult {
  ok: boolean;
  /** probe could not reach the host (CORS / offline) — user may save anyway */
  inconclusive?: boolean;
  status: number | null;
  message: string;
  models?: string[];
  visionModels?: string[];
  livePrices?: Record<string, { in: number; out: number }>;
  /** OpenRouter: reasoning effort levels each model accepts */
  reasoning?: Record<string, string[]>;
}

const EFFORT_VALUES = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

/** pull accepted effort levels out of a catalog entry, whatever the field is called */
function reasoningLevels(m: any): string[] | null {
  const params: unknown = m?.supported_parameters;
  const supports = Array.isArray(params) && (params.includes("reasoning") || params.includes("reasoning_effort"));
  const r = m?.reasoning;
  if (r && typeof r === "object") {
    for (const v of Object.values(r)) {
      if (Array.isArray(v) && v.length && v.every((x) => typeof x === "string" && EFFORT_VALUES.includes(x))) {
        const levels = v as string[];
        return r.mandatory === true || r.is_mandatory === true ? levels.filter((l) => l !== "none") : levels;
      }
    }
  }
  void supports; // supported but levels unlisted → heuristic in core/effort.ts
  return null;
}

const NON_CHAT = /embed|whisper|tts|guard|imagen|veo|aqa|moderation|transcribe|audio-preview|rerank/i;

function parseCatalog(json: any, provider: ProviderId) {
  const list: any[] = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
  const models: string[] = [];
  const visionModels: string[] = [];
  const livePrices: Record<string, { in: number; out: number }> = {};
  const reasoning: Record<string, string[]> = {};
  for (const m of list) {
    const raw = typeof m === "string" ? m : (m?.id ?? m?.name);
    if (typeof raw !== "string" || !raw) continue;
    const id = provider === "gemini" ? raw.replace(/^models\//, "") : raw;
    if (NON_CHAT.test(id)) continue;
    models.push(id);
    const levels = reasoningLevels(m);
    if (levels?.length) reasoning[id] = levels;
    const mods: unknown = m?.architecture?.input_modalities;
    if (Array.isArray(mods) && mods.includes("image")) visionModels.push(id);
    const p = m?.pricing;
    if (p && p.prompt != null && p.completion != null) {
      const pin = parseFloat(p.prompt);
      const pout = parseFloat(p.completion);
      // OpenRouter uses -1 for dynamic router pricing → treat as unverified
      if (Number.isFinite(pin) && Number.isFinite(pout) && pin >= 0 && pout >= 0) {
        livePrices[id] = { in: pin * 1e6, out: pout * 1e6 };
      }
    }
  }
  return { models: models.sort(), visionModels, livePrices, reasoning };
}

async function timedFetch(url: string, init: RequestInit, ms = 12_000): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await xfetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

export async function validateKey(provider: ProviderId, cfg: ProviderConfig, displayName?: string): Promise<ValidationResult> {
  const name = displayName || PROVIDERS[provider].name;
  // custom endpoints (Ollama, LM Studio…) may legitimately need no key
  if (!cfg.apiKey.trim() && provider !== "custom") return { ok: false, status: null, message: "Enter an API key first." };
  if (!baseUrlOf(provider, cfg)) return { ok: false, status: null, message: "Enter the endpoint base URL first." };

  /* Anthropic: no /models dependency — minimal 1-token probe */
  if (PROVIDERS[provider].validation === "probe") {
    const ep = chatEndpoint(provider, cfg);
    try {
      const res = await timedFetch(ep.url, {
        method: "POST",
        headers: ep.headers,
        body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 1, messages: [{ role: "user", content: "ping" }] }),
      });
      if (res.ok) return { ok: true, status: res.status, message: `Key accepted by ${name}.` };
      const detail = extractErrorDetail(await res.text().catch(() => ""));
      // 400/404/429/529 mean the credentials passed; only auth failures reject the key
      if ([400, 404, 413, 429, 529].includes(res.status)) {
        return { ok: true, status: res.status, message: `Key accepted by ${name} (probe returned ${res.status}).` };
      }
      return { ok: false, status: res.status, message: `${name} rejected the key (${res.status}): ${detail}` };
    } catch {
      return { ok: false, inconclusive: true, status: null, message: `Could not reach ${name} . You can still save the key.` };
    }
  }

  /* everyone else: GET {base}/models with the provider's own auth */
  const ep = modelsEndpoint(provider, cfg.arenaAnthropic ? { ...cfg, arenaAnthropic: false } : cfg);
  if (!ep) return { ok: false, status: null, message: "No models endpoint for this provider." };
  try {
    const res = await timedFetch(ep.url, { headers: ep.headers });
    if (!res.ok) {
      const detail = extractErrorDetail(await res.text().catch(() => ""));
      return { ok: false, status: res.status, message: `${name} rejected the key (${res.status})${detail ? `: ${detail}` : ""}` };
    }
    const catalog = parseCatalog(await res.json().catch(() => ({})), provider);

    // OpenRouter's /models is public — confirm the key itself via /key
    if (provider === "openrouter") {
      const keyRes = await timedFetch(`${baseUrlOf(provider, cfg)}/key`, { headers: ep.headers }).catch(() => null);
      if (keyRes && (keyRes.status === 401 || keyRes.status === 403)) {
        return { ok: false, status: keyRes.status, message: "OpenRouter rejected the key." };
      }
    }
    return {
      ok: true,
      status: res.status,
      message: catalog.models.length ? `Connected · ${catalog.models.length} models available` : `Connected to ${name}.`,
      ...catalog,
    };
  } catch {
    return {
      ok: false,
      inconclusive: true,
      status: null,
      message: `Could not reach ${name} (network or CORS). You can still save the key.`,
    };
  }
}
