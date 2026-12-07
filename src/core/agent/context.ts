/* ============================================================
   How much of the conversation the model gets to see
   (Settings → Token & Context).

   full      everything
   standard  at most the 10 newest messages; older ones become a short digest
   low       short snippets of the last 3 prompts/replies, plus the work in hand

   A "message" here is a prompt, or a reply together with its tool results: they
   can't be taken apart without the provider rejecting the request.

   The cut doesn't move with every step. It stays where it is until there are too
   many messages after it, so what was sent last time is mostly sent again
   unchanged and comes out of the provider's prompt cache. It depends on the
   history only, so the same history always gives the same request.
   ============================================================ */

import type { Attachment, ChatMsg, ToolCall } from "../types";
import { summarizeCall } from "./tools";

export type HistoryLevel = "full" | "standard" | "low";
export const HISTORY_LEVELS: HistoryLevel[] = ["full", "standard", "low"];

/** a prompt, or a reply with everything its tools returned */
interface Unit {
  prompt: boolean;
  msgs: ChatMsg[];
  size: number;
}

/** a user turn that Spark wrote, not the user */
const fromTools = (m: ChatMsg) => m.role === "user" && /^(<tool_result|\[\d+ image\(s\) attached by your tool calls|\[Automatic check)/.test(m.content);

const sizeOf = (m: ChatMsg): number =>
  m.content.length +
  (m.role === "assistant" ? JSON.stringify(m.toolCalls ?? []).length : 0) +
  (m.role === "user" ? (m.attachments ?? []).reduce((n, a) => n + (a.kind === "text" ? (a.text?.length ?? 0) : 4000), 0) : 0);

function unitsOf(history: ChatMsg[]): Unit[] {
  const units: Unit[] = [];
  for (const m of history) {
    const last = units[units.length - 1];
    if (m.role === "user" && !fromTools(m)) units.push({ prompt: true, msgs: [m], size: sizeOf(m) });
    else if (m.role === "assistant" || !last) units.push({ prompt: false, msgs: [m], size: sizeOf(m) });
    else {
      last.msgs.push(m);
      last.size += sizeOf(m);
    }
  }
  return units;
}

interface Limits {
  /** messages after the cut, at most */
  max: number;
  /** messages kept when the cut moves */
  keep: number;
  /** characters after the cut before it moves */
  chars: number;
  /** characters of one tool result */
  result: number;
  digest: number;
}
const LIMITS: Record<"standard" | "low", Limits> = {
  standard: { max: 10, keep: 4, chars: 90_000, result: 16_000, digest: 5000 },
  low: { max: 4, keep: 2, chars: 30_000, result: 6000, digest: 1600 },
};

export function shapeHistory(history: ChatMsg[], level: HistoryLevel): ChatMsg[] {
  if (level === "full" || !history.length) return history;
  const L = LIMITS[level];
  const units = unitsOf(history);
  const n = units.length;

  // where the window starts, and before which message its contents are shortened
  let start = 0;
  let whole = 0;
  let chars = 0;
  for (let j = 0; j < n; j++) {
    chars += units[j].size;
    if (units[j].prompt && j > 0) {
      // a new request: the last one's tool output has done its job
      whole = j;
      start = Math.max(start, j - (level === "low" ? 0 : L.max - 3));
    }
    if (j - start + 1 > L.max || (chars > L.chars && j - Math.max(start, whole) >= L.keep)) {
      start = Math.max(start, j - L.keep + 1);
      whole = Math.max(whole, j - 1);
      chars = units.slice(whole, j + 1).reduce((s, u) => s + u.size, 0);
    } else if (units[j].prompt) chars = units[j].size;
  }

  const request = lastIndex(units, (u) => u.prompt);
  const out: ChatMsg[] = [];
  const old = units.slice(0, start);
  if (old.length) {
    const lost = request >= 0 && request < start ? units[request].msgs[0] : null;
    const told = level === "low" ? snippets(units, request, start) : digest(old, L.digest);
    const head = `[Earlier in this conversation, shortened to save tokens]\n${told}`;
    out.push({
      role: "user",
      content: lost ? `${head}\n\n[The request you are working on]\n${lost.content}` : head,
      ...(lost?.role === "user" && lost.attachments?.length ? { attachments: lost.attachments } : {}),
    });
  }
  units.slice(start).forEach((u, i) => {
    const at = start + i;
    if (at < whole && !(u.prompt && at === request)) out.push(...u.msgs.map(shorten));
    else out.push(...u.msgs.map((m) => (m.role === "tool" ? { ...m, content: clip(m.content, L.result) } : m)));
  });
  return out;
}

function lastIndex<T>(list: T[], fn: (x: T) => boolean): number {
  for (let i = list.length - 1; i >= 0; i--) if (fn(list[i])) return i;
  return -1;
}

/* ---------------- making it shorter ---------------- */

/** what stands in for something that was taken out */
const GONE = "⟨shortened";
/** a model copied the stand-in instead of writing the real thing */
export const isStandIn = (text: string): boolean => text.includes(GONE);

/** the beginning and the end of something long */
export function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const head = Math.floor(max * 0.7);
  const tail = max - head;
  return `${s.slice(0, head)}\n${GONE}: ${(s.length - max).toLocaleString("en-US")} characters left out⟩\n${s.slice(-tail)}`;
}

const first = (s: string, max: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};

/** tool calls written as text, for models without native ones */
const TAG_BODY = /<(write|edit|diff|artifact)\b([^>]*)>[\s\S]*?<\/\1>/gi;

function shortenArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (typeof v === "string") out[k] = v.length > 300 ? `${GONE}: ${v.length.toLocaleString("en-US")} characters⟩` : v;
    else if (v && typeof v === "object" && JSON.stringify(v).length > 400) out[k] = Array.isArray(v) ? [] : {};
    else out[k] = v;
  }
  return out;
}

const withoutFiles = (list: Attachment[] | undefined): string => (list?.length ? `\n[Attached then: ${list.map((a) => a.name).join(", ")}]` : "");

/** a message whose details don't matter any more */
function shorten(m: ChatMsg): ChatMsg {
  if (m.role === "tool") return { ...m, content: m.content.length > 400 ? `${m.content.slice(0, 300)}\n${GONE}; call the tool again if you need it⟩` : m.content };
  if (m.role === "user") {
    const text = fromTools(m) ? first(m.content, 400) : m.content.length > 4000 ? clip(m.content, 4000) : m.content;
    return { role: "user", content: text + withoutFiles(m.attachments) };
  }
  const calls = m.toolCalls?.map((c): ToolCall => ({ ...c, args: shortenArgs(c.args) }));
  return {
    role: "assistant",
    content: clip(m.content.replace(TAG_BODY, (_, tag: string, attrs: string) => `<${tag}${attrs}>${GONE}⟩</${tag}>`), 3000),
    ...(calls?.length ? { toolCalls: calls } : {}),
    ...(m.reasoningDetails?.length && calls?.length ? { reasoningDetails: m.reasoningDetails } : {}),
  };
}

/** one line per step */
function digest(units: Unit[], max: number): string {
  const changed = new Set<string>();
  const lines = units.map((u) => {
    const head = u.msgs[0];
    if (u.prompt) return `User: ${first(head.content, 500)}`;
    if (head.role !== "assistant") return "";
    const failed = new Set(u.msgs.flatMap((m) => (m.role === "tool" && m.isError ? [m.toolCallId] : [])));
    const did = (head.toolCalls ?? []).map((c) => {
      const path = typeof c.args.path === "string" ? c.args.path : "";
      const bad = failed.has(c.id);
      if (path && /^(write|edit|diff_edit)_file$/.test(c.name)) {
        if (!bad) changed.add(path);
        return `${c.name === "write_file" ? "wrote" : "edited"} ${path}${bad ? " (failed)" : ""}`;
      }
      return `${first(summarizeCall(c.name, c.args), 80)}${bad ? " (failed)" : ""}`;
    });
    const said = first(head.content.replace(TAG_BODY, ""), did.length ? 160 : 400);
    return [said && `You: ${said}`, did.length && `  did: ${did.join("; ")}`].filter(Boolean).join("\n");
  });
  const files = changed.size ? `Files you changed: ${[...changed].slice(-40).join(", ")}\n` : "";
  // what it was all about, then the newest steps that fit
  const [goal, ...rest] = lines.filter(Boolean);
  const keep: string[] = [];
  let left = max - goal.length - files.length;
  for (let i = rest.length - 1; i >= 0 && left > 0; i--) {
    keep.unshift(rest[i]);
    left -= rest[i].length;
  }
  return `${files}${goal}\n${keep.length < rest.length ? `(${rest.length - keep.length} steps left out)\n` : ""}${keep.join("\n")}`;
}

/** Low: the last three things said before the current request, and a word on the work since */
function snippets(units: Unit[], request: number, start: number): string {
  const said = units
    .slice(0, Math.max(0, request))
    .filter((u) => u.msgs[0].content.trim() && u.msgs[0].role !== "tool")
    .slice(-3)
    .map((u) => `${u.prompt ? "User" : "You"}: ${first(u.msgs[0].content.replace(TAG_BODY, ""), 500)}`);
  const since = request >= 0 && request < start ? digest(units.slice(request, start), LIMITS.low.digest) : "";
  return [...said, since].filter(Boolean).join("\n") || "(nothing important)";
}

/* ---------------- Claude's thinking ---------------- */

const THINKING = new Set(["thinking", "redacted_thinking"]);
const withoutThinking = (m: ChatMsg): ChatMsg => {
  if (m.role !== "assistant" || !m.raw?.length) return m;
  const raw = m.raw.filter((b) => !THINKING.has(String((b as { type?: unknown }).type)));
  return raw.length === m.raw.length ? m : { ...m, raw: raw.length ? raw : undefined };
};

/** Current Claude models reject a thinking block once anything before it (system prompt, tools, earlier
    messages) has changed. So when it has, what was thought until then isn't sent any more. */
export function thinkingGuard() {
  let sent: string[] | null = null;
  let from = Infinity;
  return (history: ChatMsg[], shaped: ChatMsg[], prefix: string): ChatMsg[] => {
    const bare = shaped.map(withoutThinking);
    const key = [prefix, ...bare.map((m) => JSON.stringify(m))];
    if (!sent || !sent.every((k, i) => k === key[i])) from = history.length;
    sent = key;
    const valid = new Set(history.slice(from));
    return shaped.map((m, i) => (valid.has(m) ? m : bare[i]));
  };
}

/* ---------------- handing over ---------------- */

/** what an agent did since the user's last request, without asking it */
export function workSoFar(history: ChatMsg[]): { request: string; files: string[]; done: string[]; last: string } {
  const units = unitsOf(history);
  const at = lastIndex(units, (u) => u.prompt);
  const since = units.slice(at + 1);
  const files = new Set<string>();
  const done: string[] = [];
  let last = "";
  for (const u of since) {
    const head = u.msgs[0];
    if (head.role !== "assistant") continue;
    if (head.content.trim()) last = head.content.trim();
    const failed = new Set(u.msgs.flatMap((m) => (m.role === "tool" && m.isError ? [m.toolCallId] : [])));
    for (const c of head.toolCalls ?? []) {
      if (failed.has(c.id) || c.name === "discover_tools" || c.name === "hand_off") continue;
      const path = typeof c.args.path === "string" ? c.args.path : "";
      if (path && /^(write|edit|diff_edit)_file$/.test(c.name)) {
        files.add(path);
        done.push(`${c.name === "write_file" ? "Wrote" : "Edited"} ${path}`);
      } else if (!/^(read_file|list_files|search_)/.test(c.name)) done.push(first(summarizeCall(c.name, c.args), 100));
    }
  }
  return { request: at >= 0 ? clip(units[at].msgs[0].content, 6000) : "", files: [...files].slice(0, 60), done: [...new Set(done)].slice(-25), last: first(last, 800) };
}
