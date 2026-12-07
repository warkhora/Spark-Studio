/* ============================================================
   Converters: provider-neutral ChatMsg[] → provider wire format.
   ============================================================ */

import type { Attachment, ChatMsg } from "../types";
import type { ToolSpec } from "../agent/tools";

function attachmentText(atts: Attachment[] | undefined, vision = true): string {
  if (!atts?.length) return "";
  return atts
    .filter((a) => a.kind !== "image" || !vision)
    .map((a) =>
      a.kind === "image"
        ? `\n\n[Image "${a.name}" omitted — the selected model cannot read images]`
        : a.kind === "text" && a.text != null
        ? `\n\n<attached_file name="${a.name}">\n${a.text}\n</attached_file>`
        : `\n\n[Attached binary file "${a.name}" (${a.mime}, ${a.size} bytes) — content not readable as text]`
    )
    .join("");
}

const images = (atts: Attachment[] | undefined) => (atts ?? []).filter((a) => a.kind === "image" && a.dataUrl);

/* ---------------- OpenAI-compatible ---------------- */

export function toOpenAI(
  system: string,
  history: ChatMsg[],
  opts: { nativeTools: boolean; vision: boolean; cacheBreakpoints?: boolean }
) {
  const out: Record<string, unknown>[] = [{ role: "system", content: system }];
  for (const m of history) {
    if (m.role === "user") {
      const text = m.content + attachmentText(m.attachments, opts.vision);
      const imgs = opts.vision ? images(m.attachments) : [];
      out.push(
        imgs.length
          ? {
              role: "user",
              content: [
                { type: "text", text },
                ...imgs.map((a) => ({ type: "image_url", image_url: { url: a.dataUrl } })),
              ],
            }
          : { role: "user", content: text }
      );
    } else if (m.role === "assistant") {
      if (opts.nativeTools && m.toolCalls?.length) {
        out.push({
          role: "assistant",
          content: m.content || null,
          tool_calls: m.toolCalls.map((c) => ({
            id: c.id,
            type: "function",
            function: { name: c.name, arguments: JSON.stringify(c.args) },
            // Gemini thought signatures must round-trip or the next call is rejected
            ...(c.extra ? { extra_content: c.extra } : {}),
          })),
          ...(m.reasoningDetails?.length ? { reasoning_details: m.reasoningDetails } : {}),
        });
      } else {
        out.push({
          role: "assistant",
          content: m.content || "(no text)",
          ...(m.reasoningDetails?.length ? { reasoning_details: m.reasoningDetails } : {}),
        });
      }
    } else {
      out.push(
        opts.nativeTools
          ? { role: "tool", tool_call_id: m.toolCallId, content: m.content }
          : { role: "user", content: `<tool_result name="${m.name}"${m.isError ? ' error="true"' : ""}>\n${m.content}\n</tool_result>` }
      );
    }
  }
  // strict providers reject consecutive plain user turns — merge them
  const merged: Record<string, unknown>[] = [];
  for (const msg of out) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === "user" && msg.role === "user" && typeof prev.content === "string" && typeof msg.content === "string") {
      prev.content = `${prev.content}\n\n${msg.content}`;
    } else merged.push({ ...msg });
  }
  if (opts.cacheBreakpoints) addOpenAICacheBreakpoints(merged);
  return merged;
}

/** OpenRouter → Anthropic models: cache the system prompt and the newest user turn */
function addOpenAICacheBreakpoints(msgs: Record<string, unknown>[]) {
  const mark = (m: Record<string, unknown> | undefined) => {
    if (!m) return;
    if (typeof m.content === "string") m.content = [{ type: "text", text: m.content, cache_control: { type: "ephemeral" } }];
    else if (Array.isArray(m.content) && m.content.length) {
      const parts = m.content as Record<string, unknown>[];
      const lastText = [...parts].reverse().find((p) => p.type === "text");
      if (lastText) lastText.cache_control = { type: "ephemeral" };
    }
  };
  mark(msgs[0]);
  mark([...msgs].reverse().find((m) => m.role === "user"));
  // in a run of tool calls, what's new is tool results
  const last = msgs[msgs.length - 1];
  if (last?.role === "tool") mark(last);
}

export function openAITools(tools: ToolSpec[]) {
  return tools.map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
}

/* ---------------- Anthropic Messages ---------------- */

type ABlock = Record<string, unknown>;
type AMsg = { role: "user" | "assistant"; content: ABlock[] };

export function toAnthropic(history: ChatMsg[], opts: { nativeTools: boolean; vision: boolean; replayRaw?: boolean }): AMsg[] {
  const out: AMsg[] = [];
  const push = (role: "user" | "assistant", blocks: ABlock[]) => {
    const last = out[out.length - 1];
    // merge consecutive same-role turns (keeps all parallel tool_results in ONE user message)
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };

  for (const m of history) {
    if (m.role === "user") {
      const blocks: ABlock[] = [];
      if (opts.vision) {
        for (const a of images(m.attachments)) {
          const [, meta = "", data = ""] = a.dataUrl!.match(/^data:([^,]*),(.*)$/) ?? [];
          blocks.push({ type: "image", source: { type: "base64", media_type: meta.split(";")[0] || a.mime, data } });
        }
      }
      blocks.push({ type: "text", text: (m.content || " ") + attachmentText(m.attachments, opts.vision) });
      push("user", blocks);
    } else if (m.role === "assistant") {
      // replay the exact blocks (thinking + signature, server tool use/results) when we have them
      if (opts.replayRaw && opts.nativeTools && m.raw?.length) {
        push("assistant", m.raw.map((b) => ({ ...(b as ABlock) })));
        continue;
      }
      const blocks: ABlock[] = [];
      if (m.content) blocks.push({ type: "text", text: m.content });
      if (opts.nativeTools) for (const c of m.toolCalls ?? []) blocks.push({ type: "tool_use", id: c.id, name: c.name, input: c.args });
      if (!blocks.length) blocks.push({ type: "text", text: "(no text)" });
      push("assistant", blocks);
    } else if (opts.nativeTools) {
      push("user", [{ type: "tool_result", tool_use_id: m.toolCallId, content: m.content, ...(m.isError ? { is_error: true } : {}) }]);
    } else {
      push("user", [{ type: "text", text: `<tool_result name="${m.name}">\n${m.content}\n</tool_result>` }]);
    }
  }
  if (out[0]?.role === "assistant") out.unshift({ role: "user", content: [{ type: "text", text: "(continue)" }] });

  // moving cache breakpoint on the newest block → multi-turn prompt caching
  const lastMsg = out[out.length - 1];
  const lastBlock = lastMsg?.content[lastMsg.content.length - 1];
  if (lastBlock) lastBlock.cache_control = { type: "ephemeral" };
  return out;
}

export function anthropicTools(tools: ToolSpec[], eager: boolean) {
  return tools.map((t, i) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
    ...(eager ? { eager_input_streaming: true } : {}),
    // cache breakpoint after the (stable) tool list
    ...(i === tools.length - 1 ? { cache_control: { type: "ephemeral" } } : {}),
  }));
}
