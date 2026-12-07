/* ============================================================
   Unified streaming client.
   One call → one model turn. Emits fine-grained events and returns
   the final text, native tool calls, sources and normalised usage.
   `usage.input` is always the UNCACHED prompt portion.
   ============================================================ */

import { xfetch } from "../platform";
import { chatEndpoint, PROVIDERS, type ProviderConfig } from "../providers";
import type { ChatMsg, ProviderId, Source, ToolCall, Usage } from "../types";
import { emptyUsage } from "../types";
import type { ToolSpec } from "../agent/tools";
import { effortFields, type Effort } from "../effort";
import { LlmError, extractErrorDetail, statusFromStreamError } from "./errors";
import { anthropicTools, openAITools, toAnthropic, toOpenAI } from "./wire";

export type { Effort } from "../effort";

export interface StreamRequest {
  /** provider KIND (custom presets → "custom") */
  provider: ProviderId;
  /** display name for errors (custom preset name) */
  providerName?: string;
  config: ProviderConfig;
  model: string;
  system: string;
  history: ChatMsg[];
  /** native function tools (empty → text-tag mode or plain chat) */
  tools: ToolSpec[];
  webSearch: boolean;
  /** strip provider server tools (capability fallback) */
  noServerTools?: boolean;
  vision: boolean;
  effort: Effort;
  signal: AbortSignal;
}

export interface StreamHandlers {
  onText?: (delta: string) => void;
  onReasoning?: (delta: string) => void;
  onToolStart?: (index: number, id: string, name: string) => void;
  onToolArgs?: (index: number, argsSoFar: string) => void;
  onSources?: (sources: Source[]) => void;
  onServerTool?: (label: string) => void;
  onUsage?: (u: Usage) => void;
  /** reasoning-effort field rejected → caller may retry without it */
  /** fires on the first token of any kind (TTFT) */
  onFirstToken?: () => void;
}

export interface StreamResult {
  text: string;
  toolCalls: ToolCall[];
  /** Anthropic: ordered content blocks to replay (thinking signatures, server tools) */
  raw?: unknown[];
  /** OpenRouter: reasoning_details to replay */
  reasoningDetails?: unknown[];
  usage: Usage;
  stopReason: string | null;
}

/* ------------------------------------------------------------ */

async function* sseLines(res: Response, signal: AbortSignal): AsyncGenerator<string> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  try {
    for (;;) {
      if (signal.aborted) throw new DOMException("aborted", "AbortError");
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        if (line.startsWith("data:")) yield line.slice(5).trimStart();
      }
    }
    if (buf.startsWith("data:")) yield buf.slice(5).trimStart();
  } finally {
    reader.releaseLock();
  }
}

const hash = (s: string): string => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

const safeJson = (s: string): Record<string, unknown> | null => {
  if (!s.trim()) return {};
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/* ------------------------------------------------------------ */

export async function streamTurn(req: StreamRequest, h: StreamHandlers): Promise<StreamResult> {
  const ep = chatEndpoint(req.provider, req.config);
  const def = PROVIDERS[req.provider];
  const nativeTools = req.tools.length > 0;
  const approxPromptTokens = Math.ceil(JSON.stringify(req.history).length / 3.8);
  const err = (o: { status: number | null; detail?: string; aborted?: boolean }) => new LlmError({ ...o, provider: req.provider, name: req.providerName });
  const extras = req.noServerTools
    ? {}
    : def.extras({ webSearch: req.webSearch, hasFunctionTools: nativeTools, modelId: req.model, approxPromptTokens }, req.config);
  const serverTools = extras.serverTools ?? [];

  let body: Record<string, unknown>;
  if (ep.wire === "anthropic") {
    const tools = [...anthropicTools(req.tools, req.provider === "anthropic"), ...serverTools];
    body = {
      model: req.model,
      max_tokens: 32000,
      stream: true,
      system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
      messages: toAnthropic(req.history, { nativeTools, vision: req.vision, replayRaw: req.provider === "anthropic" }),
      ...(tools.length ? { tools } : {}),
      // budget-thinking models need their thinking blocks replayed in tool loops; we
      // replay raw blocks, so it's safe — but skip it for Arena's compat endpoint.
      ...effortFields(req.provider, "anthropic", req.model, req.effort),
      ...(extras.body ?? {}),
    };
  } else {
    const tools = [...openAITools(req.tools), ...serverTools];
    body = {
      model: req.model,
      stream: true,
      stream_options: { include_usage: true },
      messages: toOpenAI(req.system, req.history, {
        nativeTools,
        vision: req.vision,
        // OpenRouter passes cache_control through to Anthropic models
        cacheBreakpoints: req.provider === "openrouter" && /^anthropic\//.test(req.model),
      }),
      ...(tools.length ? { tools } : {}),
      ...(nativeTools ? { tool_choice: "auto" } : {}),
      // keeps requests with the same beginning on the machine that has it cached
      ...(/^https:\/\/api\.openai\.com\//.test(ep.url) ? { prompt_cache_key: `spark-${hash(req.system)}` } : {}),
      ...effortFields(req.provider, "openai", req.model, req.effort),
      ...(extras.body ?? {}),
    };
  }

  let res: Response;
  try {
    res = await xfetch(ep.url, { method: "POST", headers: ep.headers, body: JSON.stringify(body), signal: req.signal });
  } catch (e) {
    throw err({ status: null, aborted: (e as Error)?.name === "AbortError" });
  }
  if (!res.ok || !res.body) {
    const raw = await res.text().catch(() => "");
    throw err({ status: res.status, detail: extractErrorDetail(raw) });
  }

  try {
    return ep.wire === "anthropic" ? await parseAnthropic(res, req, h) : await parseOpenAI(res, req, h);
  } catch (e) {
    if (e instanceof LlmError) throw e;
    throw err({ status: null, aborted: (e as Error)?.name === "AbortError" || req.signal.aborted });
  }
}

/* ---------------- OpenAI-compatible stream ---------------- */

async function parseOpenAI(res: Response, req: StreamRequest, h: StreamHandlers): Promise<StreamResult> {
  let text = "";
  let stopReason: string | null = null;
  let first = true;
  const usage = emptyUsage();
  const calls: { id: string; name: string; args: string; gen: boolean; extra?: unknown }[] = [];
  const reasoningDetails: unknown[] = [];
  const seenSources = new Set<string>();

  const firstToken = () => {
    if (first) {
      first = false;
      h.onFirstToken?.();
    }
  };
  const addSources = (list: Source[]) => {
    const fresh = list.filter((s) => s.url && !seenSources.has(s.url));
    fresh.forEach((s) => seenSources.add(s.url));
    if (fresh.length) h.onSources?.(fresh);
  };
  const readUsage = (u: Record<string, any>) => {
    const prompt = u.prompt_tokens ?? u.input_tokens;
    const cached = u.prompt_tokens_details?.cached_tokens ?? u.cache_read_input_tokens ?? 0;
    const written = u.prompt_tokens_details?.cache_write_tokens ?? u.cache_creation_input_tokens ?? 0;
    if (typeof prompt === "number") usage.input = Math.max(0, prompt - cached - written);
    usage.cacheRead = cached;
    usage.cacheWrite = written;
    const out = u.completion_tokens ?? u.output_tokens;
    if (typeof out === "number") usage.output = out;
    const cost = typeof u.cost === "string" ? parseFloat(u.cost) : u.cost;
    if (typeof cost === "number" && Number.isFinite(cost) && cost > 0) usage.reportedCost = cost;
    h.onUsage?.({ ...usage });
  };

  for await (const data of sseLines(res, req.signal)) {
    if (data === "[DONE]") break;
    let j: any;
    try {
      j = JSON.parse(data);
    } catch {
      continue;
    }
    if (j.error) {
      throw new LlmError({
        status: statusFromStreamError(j.error),
        provider: req.provider,
        name: req.providerName,
        detail: typeof j.error.message === "string" ? j.error.message : JSON.stringify(j.error).slice(0, 300),
      });
    }
    const choice = j.choices?.[0];
    const delta = choice?.delta ?? choice?.message ?? {};

    if (typeof delta.content === "string" && delta.content) {
      firstToken();
      text += delta.content;
      h.onText?.(delta.content);
    }
    const reasoning = delta.reasoning ?? delta.reasoning_content;
    if (typeof reasoning === "string" && reasoning) {
      firstToken();
      h.onReasoning?.(reasoning);
    }
    // OpenRouter: structured reasoning must be echoed back in tool loops
    if (Array.isArray(delta.reasoning_details)) reasoningDetails.push(...delta.reasoning_details);
    for (const tc of delta.tool_calls ?? []) {
      firstToken();
      const idx: number = typeof tc.index === "number" ? tc.index : calls.length;
      if (!calls[idx]) {
        calls[idx] = { id: tc.id ?? `spark_${idx}_${Date.now().toString(36)}`, name: tc.function?.name ?? "", args: "", gen: !tc.id };
        h.onToolStart?.(idx, calls[idx].id, calls[idx].name);
      } else if (tc.function?.name && !calls[idx].name) {
        calls[idx].name = tc.function.name;
      }
      if (tc.id && calls[idx].gen) {
        calls[idx].id = tc.id;
        calls[idx].gen = false;
      }
      // Gemini (OpenAI-compat): thought_signature lives in extra_content and must be echoed back
      if (tc.extra_content) calls[idx].extra = tc.extra_content;
      if (typeof tc.function?.arguments === "string") {
        calls[idx].args += tc.function.arguments;
        h.onToolArgs?.(idx, calls[idx].args);
      }
    }
    // OpenRouter / OpenAI url citations
    const anns: any[] = delta.annotations ?? choice?.message?.annotations ?? [];
    const annSources = anns
      .map((a) => a?.url_citation ?? a)
      .filter((c) => typeof c?.url === "string")
      .map((c) => ({ url: c.url as string, title: c.title as string | undefined }));
    if (annSources.length) addSources(annSources);
    if (Array.isArray(j.citations)) addSources(j.citations.filter((u: unknown) => typeof u === "string").map((url: string) => ({ url })));
    // Groq built-in tools
    for (const t of delta.executed_tools ?? []) {
      h.onServerTool?.(t.type === "browser_search" || t.type === "search" ? "Searching the web" : "Running code");
      const results: any[] = t.search_results?.results ?? [];
      addSources(results.filter((r) => r?.url).map((r) => ({ url: r.url, title: r.title })));
    }
    if (choice?.finish_reason) stopReason = choice.finish_reason;
    if (j.usage) readUsage(j.usage);
    if (j.x_groq?.usage) readUsage(j.x_groq.usage);
  }

  const toolCalls: ToolCall[] = [];
  for (const c of calls.filter(Boolean)) {
    const args = safeJson(c.args);
    toolCalls.push({ id: c.id, name: c.name, args: args ?? { __invalid_json: c.args.slice(0, 2000) }, ...(c.extra ? { extra: c.extra } : {}) });
  }
  return { text, toolCalls, usage, stopReason, ...(reasoningDetails.length ? { reasoningDetails: mergeReasoningDetails(reasoningDetails) } : {}) };
}

/* ---------------- Anthropic Messages stream ---------------- */

async function parseAnthropic(res: Response, req: StreamRequest, h: StreamHandlers): Promise<StreamResult> {
  let text = "";
  let stopReason: string | null = null;
  let first = true;
  const usage = emptyUsage();
  const blocks = new Map<number, { kind: string; id?: string; name?: string; json: string; toolIndex?: number; raw: Record<string, any> }>();
  const calls: { id: string; name: string; args: string }[] = [];
  const seen = new Set<string>();

  const firstToken = () => {
    if (first) {
      first = false;
      h.onFirstToken?.();
    }
  };
  const addSources = (list: Source[]) => {
    const fresh = list.filter((s) => s.url && !seen.has(s.url));
    fresh.forEach((s) => seen.add(s.url));
    if (fresh.length) h.onSources?.(fresh);
  };

  for await (const data of sseLines(res, req.signal)) {
    let j: any;
    try {
      j = JSON.parse(data);
    } catch {
      continue;
    }
    switch (j.type) {
      case "message_start": {
        const u = j.message?.usage ?? {};
        usage.input = u.input_tokens ?? 0;
        usage.cacheRead = u.cache_read_input_tokens ?? 0;
        usage.cacheWrite = u.cache_creation_input_tokens ?? 0;
        usage.output = u.output_tokens ?? 0;
        h.onUsage?.({ ...usage });
        break;
      }
      case "content_block_start": {
        const b = j.content_block ?? {};
        // raw copy of the block, completed by deltas -> replayed verbatim next turn
        const raw: Record<string, any> = { ...b };
        if (b.type === "text") raw.text = "";
        if (b.type === "thinking") raw.thinking = b.thinking ?? "";
        const entry = { kind: b.type as string, id: b.id as string | undefined, name: b.name as string | undefined, json: "", toolIndex: undefined as number | undefined, raw };
        if (b.type === "tool_use") {
          firstToken();
          entry.toolIndex = calls.length;
          calls.push({ id: b.id, name: b.name, args: "" });
          h.onToolStart?.(entry.toolIndex, b.id, b.name);
        } else if (b.type === "server_tool_use") {
          firstToken();
          h.onServerTool?.(b.name === "web_fetch" ? "Fetching page" : "Searching the web");
        } else if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
          addSources(b.content.filter((r: any) => r?.url).map((r: any) => ({ url: r.url, title: r.title })));
        } else if (b.type === "text" && Array.isArray(b.citations)) {
          addSources(b.citations.filter((c: any) => c?.url).map((c: any) => ({ url: c.url, title: c.title })));
        }
        blocks.set(j.index, entry);
        break;
      }
      case "content_block_delta": {
        const d = j.delta ?? {};
        const entry = blocks.get(j.index);
        if (d.type === "text_delta" && d.text) {
          firstToken();
          text += d.text;
          if (entry) entry.raw.text += d.text;
          h.onText?.(d.text);
        } else if (d.type === "thinking_delta" && d.thinking) {
          firstToken();
          if (entry) entry.raw.thinking += d.thinking;
          h.onReasoning?.(d.thinking);
        } else if (d.type === "signature_delta" && entry) {
          entry.raw.signature = (entry.raw.signature ?? "") + (d.signature ?? "");
        } else if (d.type === "input_json_delta" && entry) {
          entry.json += d.partial_json ?? "";
          if (entry.toolIndex != null) {
            calls[entry.toolIndex].args = entry.json;
            h.onToolArgs?.(entry.toolIndex, entry.json);
          }
        } else if (d.type === "citations_delta" && d.citation?.url) {
          addSources([{ url: d.citation.url, title: d.citation.title }]);
        }
        break;
      }
      case "message_delta": {
        if (j.delta?.stop_reason) stopReason = j.delta.stop_reason;
        const u = j.usage ?? {};
        if (typeof u.output_tokens === "number") usage.output = u.output_tokens;
        if (typeof u.input_tokens === "number" && u.input_tokens > usage.input) usage.input = u.input_tokens;
        if (typeof u.cache_read_input_tokens === "number") usage.cacheRead = Math.max(usage.cacheRead, u.cache_read_input_tokens);
        if (typeof u.cache_creation_input_tokens === "number") usage.cacheWrite = Math.max(usage.cacheWrite, u.cache_creation_input_tokens);
        h.onUsage?.({ ...usage });
        break;
      }
      case "error":
        throw new LlmError({
          status: statusFromStreamError(j.error),
          provider: req.provider,
          name: req.providerName,
          detail: j.error?.message ?? "stream error",
        });
      default:
        break;
    }
  }

  if (stopReason === "refusal") {
    text += text ? "\n\n" : "";
    text += "_The model declined this request._";
  }

  const toolCalls: ToolCall[] = calls.map((c) => ({
    id: c.id,
    name: c.name,
    args: safeJson(c.args) ?? { __invalid_json: c.args.slice(0, 2000) },
  }));
  // finalize raw blocks: parse tool inputs, drop citations (not needed for replay)
  const raw = [...blocks.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, e]) => {
      const r = { ...e.raw };
      if (r.type === "tool_use" || r.type === "server_tool_use") r.input = safeJson(e.json) ?? r.input ?? {};
      if (r.type === "text") delete r.citations;
      return r;
    })
    .filter((r) => !(r.type === "text" && !r.text));
  return { text, toolCalls, usage, stopReason, raw };
}

/** OpenRouter streams reasoning_details in fragments; merge text fragments of the same block */
function mergeReasoningDetails(list: unknown[]): unknown[] {
  const out: Record<string, any>[] = [];
  for (const item of list as Record<string, any>[]) {
    const last = out[out.length - 1];
    const same = last && last.type === item.type && (last.index ?? 0) === (item.index ?? 0);
    if (same && typeof item.text === "string") {
      Object.assign(last, { ...item, text: (last.text ?? "") + item.text });
    } else if (same && typeof item.summary === "string") {
      Object.assign(last, { ...item, summary: (last.summary ?? "") + item.summary });
    } else if (same && !item.text && !item.summary) {
      Object.assign(last, item);
    } else out.push({ ...item });
  }
  return out;
}

/* ---------------- one-shot helper (compaction, subagents) ---------------- */

export async function completeOnce(
  req: Omit<StreamRequest, "tools" | "webSearch" | "effort"> & { effort?: Effort },
  onUsage?: (u: Usage) => void
): Promise<{ text: string; usage: Usage }> {
  const r = await streamTurn({ ...req, tools: [], webSearch: false, effort: req.effort ?? "auto" }, { onUsage });
  return { text: r.text, usage: r.usage };
}
