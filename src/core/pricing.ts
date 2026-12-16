/* ============================================================
   Bundled model pricing — USD per 1M tokens.

   Carried over from v1 (verified OpenRouter snapshot) and extended
   with Anthropic first-party rates. Models WITHOUT a verified price
   are intentionally absent: cost resolves to null → UI shows "N/A",
   never a fake $0.00.

   Lookup is id-shape agnostic: "anthropic/claude-opus-5.5",
   "claude-opus-5-5" and "models/claude-opus-5-5" all resolve to the
   same canonical key.
   ============================================================ */

import type { Usage } from "./types";

export interface Price {
  in: number;
  out: number;
  /** explicit cache-read rate (per 1M) when the vendor publishes one */
  cacheRead?: number;
  /** explicit cache-write rate (per 1M) */
  cacheWrite?: number;
}

/** fallback multipliers when no explicit cache rate is published */
export const CACHE_READ_MULT = 0.1;
export const CACHE_WRITE_MULT = 1.25;

const TABLE: Record<string, Price> = {
  /* ---- Anthropic (first-party rates; cache reads as published) ---- */
  "claude-fable-5-2": { in: 8, out: 40, cacheRead: 0.2 },
  "claude-mythos-5-2": { in: 8, out: 40, cacheRead: 0.2 },
  "claude-mythos-5-1": { in: 10, out: 50 },
  "claude-fable-5-1": { in: 10, out: 50 },
  "claude-fable-5": { in: 10, out: 50 },
  "claude-opus-5-5": { in: 4, out: 20, cacheRead: 0.2 },
  "claude-opus-5": { in: 5, out: 25 },
  "claude-opus-4-8": { in: 5, out: 25 },
  "claude-opus-4-7": { in: 5, out: 25 },
  "claude-opus-4-6": { in: 5, out: 25 },
  "claude-sonnet-5-5": { in: 2, out: 10, cacheRead: 0.1 },
  "claude-sonnet-5": { in: 2, out: 10 },
  "claude-sonnet-4-6": { in: 3, out: 15 },
  "claude-sonnet-4-5": { in: 3, out: 15 },
  // Haiku 5.5: rate shown is for prompts ≤100K tokens ($0.50 / $2.50 beyond)
  "claude-haiku-5-5": { in: 0.1, out: 0.5 },
  "claude-haiku-4-5": { in: 1, out: 5 },

  /* ---- OpenAI ---- */
  "gpt-6-2-astra-pro": { in: 8, out: 40 },
  "gpt-6-2-astra": { in: 8, out: 40 },
  "gpt-6-2-sol-pro": { in: 2, out: 10 },
  "gpt-6-2-sol": { in: 2, out: 10 },
  "gpt-6-1-sol": { in: 2, out: 10 },
  "gpt-6-1-terra": { in: 1, out: 5 },
  "gpt-6-astra-pro": { in: 10, out: 50 },
  "gpt-6-astra": { in: 10, out: 50 },
  "gpt-6-sol": { in: 2, out: 10 },
  "gpt-6-luna": { in: 0.1, out: 0.5 },
  "gpt-5-6-sol-pro": { in: 4, out: 20 },
  "gpt-5-6-sol": { in: 4, out: 20 },
  "gpt-5-6-terra": { in: 2, out: 12 },
  "gpt-5-6-luna": { in: 0.2, out: 1.2 },
  "gpt-5-5-pro": { in: 30, out: 180 },
  "gpt-5-5": { in: 5, out: 30 },

  /* ---- Google (Gemini 4 Carbon intro promo ended 2026-11-30 → full price) ---- */
  "gemini-4-carbon": { in: 4, out: 20 },
  "gemini-4-argon": { in: 2, out: 10 },
  "gemini-4-neon": { in: 3, out: 15 },
  "gemini-4-hydrogen": { in: 1.5, out: 7.5 },
  "gemini-3-8-flash": { in: 0.75, out: 3.75 },
  "gemini-3-7-flash": { in: 0.75, out: 3.75 },
  "gemini-3-6-flash": { in: 0.75, out: 3.75 },
  "gemini-3-5-flash": { in: 1.5, out: 9 },
  "gemini-3-5-flash-lite": { in: 0.3, out: 2.5 },
  "gemini-3-1-pro-preview": { in: 2, out: 12 },
  "gemini-3-1-flash-lite": { in: 0.25, out: 1.5 },

  /* ---- Others ---- */
  "kimi-k3-1-pro": { in: 2, out: 10 },
  "qwen4-max": { in: 1.425, out: 4.275 },
  "minimax-m3-1-flash": { in: 0.075, out: 0.3 },
  "deepseek-v4-1-flash-1017": { in: 0.006, out: 0.5 },
};

/** canonical key: strip vendor/route prefixes and normalise dots → dashes */
export function canonicalModel(id: string): string {
  return id
    .trim()
    .toLowerCase()
    .replace(/^models\//, "")
    .replace(/:free$/, "")
    .split("/")
    .pop()!
    .replace(/\./g, "-");
}

export const isFreeVariant = (id: string) => /:free$/i.test(id.trim());

/**
 * Resolve a verified price. Order: provider live catalog (exact id) →
 * bundled table (canonical). Returns null when nothing is verified.
 */
/** what a model costs with this provider: local models and the user's own Cloud GPU are $0 */
export function priceOf(cfg: { local?: string; livePrices?: Record<string, { in: number; out: number }> } | undefined, modelId: string): Price | null {
  if (cfg?.local) return { in: 0, out: 0, cacheRead: 0, cacheWrite: 0 };
  return priceFor(modelId, cfg?.livePrices);
}

export function priceFor(modelId: string, live?: Record<string, { in: number; out: number }>): Price | null {
  if (isFreeVariant(modelId)) return { in: 0, out: 0 };
  const liveHit = live?.[modelId];
  if (liveHit && Number.isFinite(liveHit.in) && Number.isFinite(liveHit.out)) {
    const table = TABLE[canonicalModel(modelId)];
    return { ...liveHit, cacheRead: table?.cacheRead, cacheWrite: table?.cacheWrite };
  }
  return TABLE[canonicalModel(modelId)] ?? null;
}

const perTok = (perMillion: number) => perMillion / 1e6;

/** cost of one usage record; null when unpriced */
export function costOf(price: Price | null, u: Usage): number | null {
  if (u.reportedCost != null && Number.isFinite(u.reportedCost)) return u.reportedCost;
  if (!price) return null;
  // `input` is the UNCACHED portion (normalised by the stream parsers)
  const readRate = price.cacheRead ?? price.in * CACHE_READ_MULT;
  const writeRate = price.cacheWrite ?? price.in * CACHE_WRITE_MULT;
  return (
    u.input * perTok(price.in) +
    u.cacheRead * perTok(readRate) +
    u.cacheWrite * perTok(writeRate) +
    u.output * perTok(price.out)
  );
}

/** what the cached tokens would have cost at the full input rate, minus what they did cost */
export function cacheSavings(price: Price | null, u: Usage): number | null {
  if (!price) return null;
  const readRate = price.cacheRead ?? price.in * CACHE_READ_MULT;
  return u.cacheRead * perTok(price.in - readRate);
}

export function formatUsd(v: number | null | undefined, opts: { free?: boolean } = {}): string {
  if (v == null || !Number.isFinite(v)) return "N/A";
  if (v === 0) return opts.free ? "Free" : "$0.00";
  if (v < 0.01) return `$${v.toFixed(4)}`;
  if (v < 1) return `$${v.toFixed(3)}`;
  return `$${v.toFixed(2)}`;
}

export function formatPrice(p: Price | null): string {
  if (!p) return "price N/A";
  if (p.in === 0 && p.out === 0) return "Free";
  const f = (n: number) => (n < 0.1 ? n.toFixed(3) : n < 10 ? n.toFixed(2) : n.toFixed(0));
  return `$${f(p.in)} / $${f(p.out)} per 1M`;
}

/** rough token count for strings (≈3.8 chars / token for code + English) */
export const approxTokens = (chars: number) => Math.ceil(chars / 3.8);

/** an amount to spend, in whole cents */
export const money = (n: number) => (n >= 0.01 || n === 0 ? `$${n.toFixed(2)}` : formatUsd(n));
