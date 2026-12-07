/* ============================================================
   The agent loop.
   stream → (text | native tool calls | text tags) → execute → feed
   results back → repeat, until the model stops calling tools, pauses
   for the user (ask_user) or is stopped.

   Resilience built in:
   • capability fallback: provider rejects server tools → retry without;
     rejects function tools → switch to text-tag mode for this run.
   • transient errors (429/5xx/network) retried with backoff on the
     worker clock (keeps progressing in background tabs).
   ============================================================ */

import { streamTurn, type Effort } from "../llm/client";
import { LlmError } from "../llm/errors";
import type { ProviderConfig } from "../providers";
import { meter as appMeter, type LiveMeter } from "../runtime/meter";
import { sleep } from "../runtime/clock";
import type { Attachment, Block, ChatMsg, Mode, ProviderId, Source, ToolCall, Usage } from "../types";
import { executeTool, type AgentHost, type ExecResult, type FileBlockMap } from "./executor";
import { buildSystem } from "./prompts";
import { TagStream, tagToCall } from "./textTags";
import { thinkingIsBound } from "../effort";
import { isRestricted } from "../modelRank";
import { HISTORY_LEVELS, shapeHistory, thinkingGuard, type HistoryLevel } from "./context";
import { discover, groupsFor, lockedIn, offeredTools, toolHint, type ToolScope } from "./toolGroups";
import type { MemoryItem } from "../types";

export interface RunParams {
  host: AgentHost;
  /** provider KIND */
  provider: ProviderId;
  providerName?: string;
  config: ProviderConfig;
  model: string;
  mode: Mode;
  /** full wire history INCLUDING the new user message / tool result */
  history: ChatMsg[];
  memory: MemoryItem[];
  /** cross-session profile memory (Settings → Memory, opt-in) */
  memoryEnabled: boolean;
  /** provider-native server search (only when the user picked it) */
  webSearch: boolean;
  /** Spark's own web_search / fetch_webpage tools */
  webTools: boolean;
  effort: Effort;
  textTools: boolean;
  vision: boolean;
  workspaceSummary: string;
  diskName: string | null;
  /** connectors section for the system prompt (tools come from host.connectorTools) */
  connectorPrompt: string;
  /** instructions that can change while the agent works (the 3D sandbox being switched on) */
  livePrompt?: () => string;
  /** project rules + skill index + active skill instructions */
  skillsPrompt: string;
  /** offer load_skill */
  skillsAvailable: boolean;
  /** "Save workflow as Skill" run: offer save_skill */
  saveSkill: boolean;
  /** SparkBuddy: offer create_plan / update_task_status */
  planning?: boolean;
  /** override the per-mode step budget (SparkBuddy autonomous runs) */
  maxSteps?: number;
  /** SparkBuddy steering: messages the user sent while this run was working */
  drainSteering?: () => string[];
  /** where to count tokens (subagents have their own) */
  meter?: LiveMeter;
  /** tools this host can't offer (the terminal has no preview) */
  excludeTools?: string[];
  /** which tools beyond the core ones are loaded; without it, only what the model loads itself */
  access?: ToolAccess;
  /** how much of the conversation is sent */
  historyLevel?: HistoryLevel;
  /** before every step: may it go on, and what does the model need to know? (the budget) */
  beforeStep?: () => StepGate;
  /** the spark CLI: what to tell the model about where it runs */
  terminal?: string;
  /** auto-verify: called when the model says it's finished. A report means "not yet": the model
      gets it and keeps working. null = nothing to check, or everything is fine */
  verify?: () => Promise<string | null>;
  signal: AbortSignal;
  /** UI hooks */
  onText(delta: string): void;
  onReasoning(delta: string): void;
  onSources(s: Source[]): void;
  onNotice(tone: "info" | "warn" | "error", text: string): void;
  onHistory(h: ChatMsg[]): void;
  onStepUsage(u: Usage): void;
}

export interface ToolAccess {
  /** names of the tools that are switched on */
  on(): ReadonlySet<string>;
  enable(names: string[]): void;
}

export interface StepGate {
  /** stop here, for this reason */
  stop?: string;
  /** something for the model to read before it goes on */
  note?: string;
}

/** tools the model loads, for hosts that don't keep track themselves */
export function toolAccess(start: Iterable<string> = []): ToolAccess {
  const on = new Set(start);
  return { on: () => on, enable: (names) => names.forEach((n) => on.add(n)) };
}

export interface RunOutcome {
  /** paused = interrupted by a network drop; the history is intact and the run can be resumed */
  status: "done" | "awaiting" | "stopped" | "error" | "paused" | "budget";
  error?: string;
  steps: number;
  pendingAsk?: string;
}

const MAX_STEPS: Record<Mode, number> = { code: 48, cowork: 48, chat: 8 };
/** how often a run may be sent back to fix what verification found */
const MAX_VERIFY = 3;
const uid = () => Math.random().toString(36).slice(2, 10);
const PATH_IN_ARGS = /"path"\s*:\s*"((?:[^"\\]|\\.)*)"/;
const FILE_TOOLS = new Set(["write_file", "edit_file", "diff_edit_file"]);

export async function runAgent(p: RunParams): Promise<RunOutcome> {
  const history = [...p.history];
  const meter = p.meter ?? appMeter;
  const maxSteps = p.maxSteps ?? MAX_STEPS[p.mode];
  let textTools = p.textTools;
  let noServerTools = false;
  let effort = p.effort;
  let steps = 0;
  let verified = 0;
  let lastReport = "";

  const access = p.access ?? toolAccess();
  const level = p.historyLevel && HISTORY_LEVELS.includes(p.historyLevel) ? p.historyLevel : "standard";
  const scope = (): ToolScope => ({ mode: p.mode, web: p.webTools, memory: p.memoryEnabled, skills: p.skillsAvailable, saveSkill: p.saveSkill, planning: p.planning, connectors: [...p.host.connectorTools.values()], exclude: p.excludeTools });

  /** every tool call goes through here */
  const run = async (call: ToolCall, blocks: FileBlockMap): Promise<ExecResult> => {
    if (call.name === "discover_tools" || call.name === "enable_tool_group") {
      const r = discover(call.args, scope(), (names) => access.enable(names), textTools);
      p.host.addBlock({ id: uid(), type: "tool", name: "discover_tools", summary: r.summary, status: r.isError ? "failed" : "done", output: r.content });
      return { content: r.content, isError: r.isError };
    }
    const locked = lockedIn(call.name);
    if (locked && !access.on().has(call.name)) return { content: `${call.name} isn't loaded. Call discover_tools with {"enable":["${locked}"]} first.`, isError: true };
    return executeTool(call, p.mode, p.host, blocks);
  };

  const system = () =>
    buildSystem({
      tools: toolHint(groupsFor(scope())),
      mode: p.mode,
      textTools,
      memory: p.memory,
      memoryEnabled: p.memoryEnabled,
      workspaceSummary: p.workspaceSummary,
      diskName: p.diskName,
      webSearch: p.webTools || (p.webSearch && !noServerTools),
      connectors: p.connectorPrompt,
      skills: [p.skillsPrompt, p.livePrompt?.() ?? ""].filter(Boolean).join("\n\n"),
      terminal: p.terminal,
    });
  let sys = system();
  const guard = p.provider === "anthropic" && thinkingIsBound(p.model) ? thinkingGuard() : null;

  while (steps < maxSteps) {
    if (p.signal.aborted) return { status: "stopped", steps };
    // live steering: fold what the user typed mid-run into the newest turn (a new
    // user message after tool results would break some wire formats)
    const gate = p.beforeStep?.() ?? {};
    if (gate.stop) return { status: "budget", error: gate.stop, steps };
    const steer = p.drainSteering?.() ?? [];
    if (steer.length || gate.note) {
      const note = [steer.length && `\n\n[The user sent this while you were working — take it into account now]\n${steer.join("\n")}`, gate.note && `\n\n[From Spark Studio, not the user]\n${gate.note}`].filter(Boolean).join("");
      const last = history[history.length - 1];
      if (last?.role === "tool") history[history.length - 1] = { ...last, content: last.content + note };
      else if (last?.role === "user") history[history.length - 1] = { ...last, content: last.content + note };
      else history.push({ role: "user", content: note.trim() });
      p.onHistory(history);
    }
    steps++;
    if (p.livePrompt) sys = system();
    meter.startStep();
    meter.label = steps === 1 ? "Thinking…" : "Continuing…";

    const tagStream = new TagStream();
    const tagCalls: ToolCall[] = [];
    const tagErrors: string[] = [];
    const fileBlocks: FileBlockMap = new Map();
    const nativeFileBlocks = new Map<number, { id: string; callId: string }>();
    const nativeNames = new Map<number, { id: string; name: string }>();
    let tagSeq = 0;
    let tagOpenBlock: string | null = null;
    let execChain: Promise<void> = Promise.resolve();
    const tagResults: { call: ToolCall; content: string; isError?: boolean }[] = [];
    const toolImages: Attachment[] = [];
    let paused: string | undefined;

    const runTagCall = (call: ToolCall) => {
      execChain = execChain.then(async () => {
        if (p.signal.aborted) return;
        meter.label = "Running tools…";
        const r = await run(call, fileBlocks);
        if (r.attachments?.length) toolImages.push(...r.attachments);
        if (r.pause) paused = call.id;
        else tagResults.push({ call, content: r.content, isError: r.isError });
      });
    };

    const handleTagEvents = (events: ReturnType<TagStream["feed"]>) => {
      for (const e of events) {
        if (e.type === "text") p.onText(e.text);
        else if (e.type === "open" && (e.tag === "write" || e.tag === "edit" || e.tag === "diff")) {
          const path = e.attrs.path ?? e.attrs.file ?? "";
          tagOpenBlock = uid();
          p.host.addBlock({ id: tagOpenBlock, type: "file", path: path || "file", op: e.tag === "write" ? "create" : "update", status: "writing" });
          meter.label = `Writing ${path}…`;
        } else if (e.type === "close") {
          const call = tagToCall(e, ++tagSeq);
          if (call && "error" in call) {
            tagErrors.push(call.error);
            if (tagOpenBlock) p.host.updateBlock(tagOpenBlock, { status: "failed", error: call.error } as Partial<Block>);
          } else if (call) {
            if (tagOpenBlock && (call.name === "write_file" || call.name === "edit_file" || call.name === "diff_edit_file")) fileBlocks.set(call.id, tagOpenBlock);
            tagCalls.push(call);
            runTagCall(call);
          }
          tagOpenBlock = null;
        }
      }
    };

    let result;
    let attempt = 0;
    for (;;) {
      const shaped = shapeHistory(history, level);
      const tools = textTools ? [] : offeredTools(scope(), access.on());
      try {
        result = await streamTurn(
          {
            provider: p.provider,
            providerName: p.providerName,
            config: p.config,
            model: p.model,
            system: sys,
            history: guard ? guard(history, shaped, `${sys}${JSON.stringify(tools)}${p.webSearch && !noServerTools}`) : shaped,
            tools,
            webSearch: p.webSearch,
            noServerTools,
            vision: p.vision,
            effort,
            signal: p.signal,
          },
          {
            onFirstToken: () => meter.firstToken(),
            onText: (d) => {
              meter.chars(d.length);
              handleTagEvents(tagStream.feed(d));
            },
            onReasoning: (d) => {
              meter.chars(d.length);
              p.onReasoning(d);
            },
            onToolStart: (idx, id, name) => {
              nativeNames.set(idx, { id, name });
              meter.label = FILE_TOOLS.has(name) ? "Writing file…" : `Calling ${name}…`;
            },
            onToolArgs: (idx, args) => {
              meter.chars(1);
              const info = nativeNames.get(idx);
              if (!info || !FILE_TOOLS.has(info.name) || nativeFileBlocks.has(idx)) return;
              const m = args.match(PATH_IN_ARGS);
              if (!m) return;
              let path = m[1];
              try {
                path = JSON.parse(`"${m[1]}"`);
              } catch {
                /* keep raw */
              }
              const blockId = uid();
              nativeFileBlocks.set(idx, { id: blockId, callId: info.id });
              p.host.addBlock({ id: blockId, type: "file", path, op: info.name === "write_file" ? "create" : "update", status: "writing" });
              meter.label = `Writing ${path}…`;
            },
            onSources: p.onSources,
            onServerTool: (label) => (meter.label = `${label}…`),
            onUsage: (u) => meter.usage(u),
          }
        );
        break;
      } catch (e) {
        const err = e instanceof LlmError ? e : new LlmError({ status: null, provider: p.provider, detail: (e as Error)?.message });
        if (err.aborted || p.signal.aborted) {
          p.onStepUsage(meter.endStep());
          return { status: "stopped", steps };
        }
        const sentServerTools = p.webSearch && !noServerTools;
        // a rejected reasoning/effort field → retry once at the model's default
        if (err.isBadRequest && effort !== "auto" && err.mentionsEffort) {
          effort = "auto";
          p.onNotice("info", "This model rejected the selected effort level — continuing with its default.");
          continue;
        }
        // escalation order: drop server tools first (most common culprit), then function tools
        if (err.isBadRequest && sentServerTools) {
          noServerTools = true;
          sys = system();
          p.onNotice("warn", "Web search isn't supported by this model/provider — continuing without it.");
          continue;
        }
        if (err.isBadRequest && !textTools && err.mentionsTools) {
          textTools = true;
          sys = system();
          p.onNotice("info", "This model rejected native tool calls — switched to text-tag tool mode.");
          continue;
        }
        if (err.retryable && attempt < 2) {
          attempt++;
          meter.label = `Retrying (${attempt}/2)…`;
          p.onNotice("info", `Connection dropped — retrying (${attempt}/2)…`);
          await sleep(1200 * attempt);
          continue;
        }
        p.onStepUsage(meter.endStep());
        // a dropped connection / overloaded provider isn't the user's fault: keep the
        // history as-is and pause so the run can be resumed from the same point
        if (err.retryable) return { status: "paused", error: `${err.message}: ${err.friendly}`, steps };
        const why = isRestricted(p.model) && err.status != null && err.status >= 400 && err.status < 405 ? " Mythos only works for organizations that Anthropic has verified, so your account probably has no access to it." : "";
        return { status: "error", error: `${err.message}: ${err.friendly}${why}`, steps };
      }
    }

    handleTagEvents(tagStream.end());
    p.onStepUsage(meter.endStep());

    /* ---- record assistant turn ---- */
    history.push({
      role: "assistant",
      content: result.text,
      toolCalls: result.toolCalls.length ? result.toolCalls : undefined,
      ...(result.raw?.length ? { raw: result.raw } : {}),
      ...(result.reasoningDetails?.length ? { reasoningDetails: result.reasoningDetails } : {}),
    });

    /* ---- native tool calls ---- */
    for (const [idx, info] of nativeFileBlocks) {
      const call = result.toolCalls[idx];
      if (call) fileBlocks.set(call.id, info.id);
    }
    for (const call of result.toolCalls) {
      // every call needs a result, or the provider rejects the next message
      if (p.signal.aborted) {
        history.push({ role: "tool", toolCallId: call.id, name: call.name, content: "Interrupted by the user before it ran.", isError: true });
        continue;
      }
      meter.label = FILE_TOOLS.has(call.name) ? `Saving ${String(call.args.path ?? "")}…` : `Running ${call.name}…`;
      const r = await run(call, fileBlocks);
      if (r.attachments?.length) toolImages.push(...r.attachments);
      if (r.pause) {
        paused = call.id;
        continue;
      }
      history.push({ role: "tool", toolCallId: call.id, name: call.name, content: r.content || "(ok)", isError: r.isError });
    }

    /* ---- text-tag calls (already executing while streaming) ---- */
    await execChain;
    if (tagResults.length || tagErrors.length) {
      const body = [
        ...tagResults.map((r) => `<tool_result name="${r.call.name}"${r.isError ? ' error="true"' : ""}>\n${r.content}\n</tool_result>`),
        ...tagErrors.map((e) => `<tool_result error="true">\n${e}\n</tool_result>`),
      ].join("\n");
      history.push({ role: "user", content: body });
    }
    // images returned by tools (inspect_image_url, screenshots, MCP) go to the model as a user turn (works on every wire)
    if (toolImages.length) {
      history.push({ role: "user", content: `[${toolImages.length} image(s) attached by your tool calls (${toolImages.map((i) => i.name).join(", ")}) — analyze them to continue]`, attachments: toolImages });
    }
    p.onHistory(history);

    if (p.signal.aborted) return { status: "stopped", steps };
    if (paused) return { status: "awaiting", steps, pendingAsk: paused };

    const acted = result.toolCalls.length > 0 || tagCalls.length > 0 || tagErrors.length > 0;
    if (!acted) {
      if (result.stopReason === "max_tokens" || result.stopReason === "length") {
        p.onNotice("warn", "The model hit its output limit. Send “continue” to resume.");
      }
      if (!result.text.trim() && steps === 1) p.onNotice("warn", "The model returned an empty response.");
      if (p.verify && verified < MAX_VERIFY) {
        meter.label = "Checking the result…";
        const report = await p.verify().catch(() => null);
        if (p.signal.aborted) return { status: "stopped", steps };
        // the same problems again: more rounds won't help
        if (report && report !== lastReport) {
          verified++;
          lastReport = report;
          history.push({
            role: "user",
            content: `[Automatic check — not written by the user] Spark compiled and ran your work in the sandbox and found problems:\n\n${report}\n\nFix them in the source now. Don't ask the user; when you finish, the check runs again.`,
          });
          p.onHistory(history);
          continue;
        }
        if (report) p.onNotice("warn", "Some problems are still there after several attempts. They're listed in the check above.");
      }
      return { status: "done", steps };
    }
    meter.label = "Continuing…";
  }

  p.onNotice("warn", `Stopped after ${maxSteps} agent steps. Send “continue” to keep going.`);
  return { status: "done", steps };
}
