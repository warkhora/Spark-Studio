import { PROVIDERS } from "../providers";
import type { ProviderId } from "../types";

export class LlmError extends Error {
  readonly status: number | null;
  readonly provider: ProviderId;
  readonly detail: string;
  readonly aborted: boolean;
  readonly displayName: string | undefined;

  constructor(opts: { status: number | null; provider: ProviderId; name?: string; detail?: string; aborted?: boolean; title?: string }) {
    super(opts.title ?? titleFor(opts.status, opts.aborted));
    this.status = opts.status;
    this.provider = opts.provider;
    this.detail = (opts.detail ?? "").slice(0, 400);
    this.aborted = !!opts.aborted;
    this.displayName = opts.name;
  }

  /** human message for the UI */
  get friendly(): string {
    const name = this.displayName || PROVIDERS[this.provider].name;
    const hint = hintFor(this.status, name);
    return this.detail ? `${hint} — ${this.detail}` : hint;
  }

  /** the provider rejected something in the request shape (tools, params) */
  get isBadRequest(): boolean {
    return this.status === 400 || this.status === 422;
  }

  /** a rejected reasoning/effort/thinking parameter */
  get mentionsEffort(): boolean {
    return /reasoning|effort|thinking|budget/i.test(this.detail);
  }

  get mentionsTools(): boolean {
    return /tool|function/i.test(this.detail);
  }

  get retryable(): boolean {
    return this.status === null || this.status === 408 || this.status === 429 || (this.status ?? 0) >= 500;
  }
}

function titleFor(status: number | null, aborted?: boolean): string {
  if (aborted) return "Stopped";
  if (status === null) return "Connection failed";
  if (status === 401) return "Invalid API key";
  if (status === 402) return "Out of credits";
  if (status === 403) return "Access denied";
  if (status === 404) return "Model not found";
  if (status === 429) return "Rate limited";
  if (status >= 500) return "Provider error";
  return "Request rejected";
}

function hintFor(status: number | null, name: string): string {
  if (status === null) return `Could not reach ${name}. Check your connection (or CORS for custom endpoints).`;
  if (status === 401) return `${name} rejected the API key.`;
  if (status === 402) return `${name} reports insufficient credits.`;
  if (status === 403) return `${name} refused this model or request.`;
  if (status === 404) return `${name} does not know this model id.`;
  if (status === 429) return `${name} rate limit reached — wait a moment and retry.`;
  if (status >= 500) return `${name} had an internal error.`;
  return `${name} rejected the request (${status}).`;
}

/** pull a readable message out of an error body without leaking huge payloads */
export function extractErrorDetail(raw: string): string {
  try {
    const j = JSON.parse(raw);
    const m = j?.error?.message ?? j?.message ?? j?.error ?? j?.detail;
    if (typeof m === "string") return m;
    if (m) return JSON.stringify(m).slice(0, 300);
  } catch {
    /* not JSON */
  }
  return raw.replace(/\s+/g, " ").trim().slice(0, 300);
}

export function statusFromStreamError(err: unknown): number {
  const e = err as { code?: unknown; type?: unknown; message?: unknown };
  if (typeof e?.code === "number") return e.code;
  const s = `${e?.code ?? ""} ${e?.type ?? ""} ${e?.message ?? ""}`.toLowerCase();
  if (/auth|api.?key|unauthori/.test(s)) return 401;
  if (/rate|overloaded_error|too many/.test(s)) return 429;
  if (/not.?found/.test(s)) return 404;
  if (/credit|billing|insufficient/.test(s)) return 402;
  if (/invalid_request|bad request/.test(s)) return 400;
  return 500;
}
