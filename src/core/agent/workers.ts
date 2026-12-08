/* ============================================================
   Several agents on one task: subagents (the main agent hands out parts of
   its work) and Agent Teams (a SparkBuddy made of specialists).

   Each worker is a full agent run with its own conversation. Workers share
   the session's files and permissions, report into one "agents" block in the
   thread, and can't ask the user questions.
   ============================================================ */

import type { ConnectorTool } from "../connectors/registry";
import type { ProviderConfig } from "../providers";
import { costOf, type Price } from "../pricing";
import { clearTick, tickTimeout } from "../runtime/clock";
import { LiveMeter } from "../runtime/meter";
import type { AgentLogItem, AgentRun, AgentsFlow, Block, ProviderId, Usage } from "../types";
import { runAgent, type RunParams } from "./engine";
import type { AgentHost } from "./executor";

export interface WorkerModel {
  provider: ProviderId;
  providerName: string;
  config: ProviderConfig;
  model: string;
  price: Price | null;
  effort: RunParams["effort"];
  textTools: boolean;
  vision: boolean;
}

export interface WorkerSpec {
  name: string;
  icon?: string;
  /** what makes this worker different: its instructions */
  role?: string;
  task: string;
  /** its own model; otherwise the main agent's */
  model?: WorkerModel;
  /** tools only this worker gets */
  tools?: ConnectorTool[];
  /** it works on files of its own (a copy of the project) */
  host?: Partial<AgentHost>;
  /** …so it needn't ask before it changes them */
  ownFiles?: boolean;
  /** when it has finished, one worker at a time; what it says is added to the report */
  finish?(status: AgentRun["status"]): Promise<string>;
  maxSteps?: number;
}

export interface WorkerContext {
  host: AgentHost;
  base: Omit<RunParams, "host" | "history" | "signal" | "onText" | "onReasoning" | "onSources" | "onNotice" | "onHistory" | "onStepUsage" | "verify" | "drainSteering" | "meter">;
  model: WorkerModel;
  title: string;
  flow: AgentsFlow;
  signal: AbortSignal;
  onSources?: RunParams["onSources"];
  onUsage(u: Usage, cost: number | null, model: string): void;
}

export const MAX_WORKERS = 8;
const AT_ONCE = 4;
const REPORT_CHARS = 6000;
/** what a worker leaves to whoever sent it */
const NOT_FOR_WORKERS = ["ask_user_question", "ask_user", "spawn_subagents", "delegate_task", "update_plan", "propose_plan", "estimate_cost", "create_plan", "update_task_status", "request_approval", "remember", "save_skill", "set_sandbox_players", "hand_off", "browser_search", "browser_open", "browser_read", "browser_act", "browser_screenshot"];

const uid = () => Math.random().toString(36).slice(2, 10);

function workerPrompt(w: WorkerSpec, others: string[]): string {
  return [
    `You are “${w.name}”, one of several agents working on parts of the same task in the same workspace.${others.length ? ` The others: ${others.join(", ")}.` : ""}`,
    w.role?.trim() ? `Your role:\n${w.role.trim()}` : "",
    "Do only your part, completely. You can't ask questions: decide, and say what you assumed. Leave files that belong to another agent alone. Finish with a short report: what you did, which files you changed, and anything the others need to know.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** one change at a time: permission prompts, and who may touch which file */
function shared() {
  let last: Promise<unknown> = Promise.resolve();
  const owner = new Map<string, string>();
  return {
    inTurn<T>(fn: () => Promise<T>): Promise<T> {
      const next = last.then(fn, fn);
      last = next.catch(() => undefined);
      return next;
    },
    claim(path: string, id: string, name: string): string | null {
      const held = owner.get(path);
      if (held && !held.startsWith(`${id}|`)) return held.slice(held.indexOf("|") + 1);
      owner.set(path, `${id}|${name}`);
      return null;
    },
    release(id: string) {
      for (const [p, o] of owner) if (o.startsWith(`${id}|`)) owner.delete(p);
    },
  };
}

/** Runs the workers; resolves when all are finished. Never throws. */
export async function runWorkers(specs: WorkerSpec[], ctx: WorkerContext): Promise<AgentRun[]> {
  const runs: AgentRun[] = specs.map((w) => ({ id: uid(), name: w.name, icon: w.icon, task: w.task, status: "queued", activity: "Waiting", log: [] }));
  const blockId = uid();
  ctx.host.addBlock({ id: blockId, type: "agents", title: ctx.title, flow: ctx.flow, agents: runs.map((r) => ({ ...r })) });

  // many small updates become a few renders a second
  let timer: number | null = null;
  const draw = () => {
    if (timer != null) clearTick(timer);
    timer = null;
    ctx.host.updateBlock(blockId, { agents: runs.map((r) => ({ ...r, log: [...r.log] })) } as Partial<Block>);
  };
  const soon = () => {
    timer ??= tickTimeout(draw, 160);
  };

  const locks = shared();
  const one = async (i: number, note = "") => {
    const w = specs[i];
    const r = runs[i];
    if (ctx.signal.aborted) {
      r.status = "stopped";
      return;
    }
    r.status = "running";
    r.activity = "Thinking";
    r.startedAt = Date.now();
    soon();
    await runWorker(w, r, ctx, locks, specs.filter((_, j) => j !== i).map((x) => x.name), note, soon);
    r.endedAt = Date.now();
    locks.release(r.id);
    draw();
  };

  if (ctx.flow === "sequence") {
    for (let i = 0; i < specs.length; i++) {
      const before = runs.slice(0, i).filter((r) => r.report);
      await one(i, before.length ? `\n\nWhat the agents before you reported:\n\n${before.map((r) => `### ${r.name}\n${r.report}`).join("\n\n")}` : "");
    }
  } else {
    let next = 0;
    const lane = async () => {
      while (next < specs.length) await one(next++);
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, specs.length) }, lane));
  }
  draw();
  return runs;
}

async function runWorker(w: WorkerSpec, r: AgentRun, ctx: WorkerContext, locks: ReturnType<typeof shared>, others: string[], note: string, changed: () => void): Promise<void> {
  const m = w.model ?? ctx.model;
  const parent = ctx.host;
  const log = new Map<string, AgentLogItem>();
  const files = new Set<string>();
  const record = (id: string, kind: AgentLogItem["kind"], text: string, status: AgentLogItem["status"]) => {
    const item = { id, kind, text: text.slice(0, 160), status };
    if (!log.has(id)) {
      r.log.push(item);
      if (r.log.length > 60) r.log.shift();
    } else {
      const i = r.log.findIndex((x) => x.id === id);
      if (i >= 0) r.log[i] = item;
    }
    log.set(id, item);
    if (status === "running") r.activity = item.text;
    changed();
  };
  const blocks = new Map<string, Block>();
  const show = (b: Block) => {
    blocks.set(b.id, b);
    if (b.type === "tool") record(b.id, "tool", b.summary, b.status);
    else if (b.type === "file") {
      const verb = { create: ["Writing", "Created"], update: ["Editing", "Updated"], delete: ["Deleting", "Deleted"] }[b.op][b.status === "writing" ? 0 : 1];
      record(b.id, "file", `${b.status === "failed" ? "Failed:" : verb} ${b.path}`, b.status === "writing" ? "running" : b.status === "failed" ? "failed" : "done");
      if (b.status === "synced") files.add(b.path);
    } else if (b.type === "notice") record(b.id, "note", b.text, b.tone === "error" ? "failed" : "done");
    else if (b.type === "artifact" || b.type === "approval" || b.type === "permission") parent.addBlock(b);
  };

  const held = async (path: string, fn: () => Promise<{ ok: boolean; error?: string; bytes?: number }>) => {
    const other = ctx.flow === "sequence" ? null : locks.claim(path, r.id, r.name);
    return other ? { ok: false, error: `${other} is working on ${path}. Leave it alone and mention in your report what it needs.` } : fn();
  };
  const own = new Map((w.tools ?? []).map((t) => [t.spec.name, t]));
  const host: AgentHost = {
    ...parent,
    addBlock: show,
    updateBlock: (id, patch) => {
      const b = blocks.get(id);
      if (b) show({ ...b, ...patch } as Block);
    },
    setPlan: () => {},
    getPlan: () => [],
    proposePlan: () => {},
    writeFile: (p, c) => held(p, () => parent.writeFile(p, c)),
    deleteFile: (p) => held(p, () => parent.deleteFile(p)),
    permit: (cap, action, target, perCall) => (w.ownFiles && (cap === "overwrite" || cap === "delete") ? Promise.resolve(true) : locks.inTurn(() => (ctx.signal.aborted ? Promise.resolve(false) : parent.permit(cap, `${r.name}: ${action}`, target, perCall)))),
    requestApproval: (action, detail) => locks.inTurn(() => (ctx.signal.aborted ? Promise.resolve(false) : parent.requestApproval(`${r.name}: ${action}`, detail))),
    connectorTools: new Map([...[...parent.connectorTools].filter(([n]) => !NOT_FOR_WORKERS.includes(n)), ...own]),
    vision: m.vision,
    price: m.price,
    ...w.host,
  };

  let usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let cost: number | null = 0;
  let text = "";
  let line = "";
  try {
    const out = await runAgent({
      ...ctx.base,
      provider: m.provider,
      providerName: m.providerName,
      config: m.config,
      model: m.model,
      effort: m.effort,
      textTools: m.textTools,
      vision: m.vision,
      host,
      meter: new LiveMeter(),
      history: [{ role: "user", content: w.task + note }],
      skillsPrompt: [workerPrompt(w, others), ctx.base.skillsPrompt].filter(Boolean).join("\n\n"),
      saveSkill: false,
      planning: false,
      maxSteps: w.maxSteps ?? 32,
      excludeTools: [...(ctx.base.excludeTools ?? []), ...NOT_FOR_WORKERS],
      signal: ctx.signal,
      onText: (d) => {
        line += d;
        const l = line.split("\n").filter((x) => x.trim()).pop()?.replace(/[#*`>]+/g, "").trim();
        line = line.slice(-400);
        if (l) r.activity = l.slice(-120);
        changed();
      },
      onReasoning: () => {
        r.activity = "Thinking";
        changed();
      },
      onSources: ctx.onSources ?? (() => {}),
      onNotice: (tone, t) => record(uid(), "note", t, tone === "error" ? "failed" : "done"),
      onHistory: (h) => {
        const last = h[h.length - 1];
        if (last?.role === "assistant" && last.content.trim()) text = last.content;
      },
      onStepUsage: (u) => {
        const c = costOf(m.price, u);
        usage = { input: usage.input + u.input, output: usage.output + u.output, cacheRead: usage.cacheRead + u.cacheRead, cacheWrite: usage.cacheWrite + u.cacheWrite };
        cost = cost == null || c == null ? null : cost + c;
        r.tokens = usage.input + usage.cacheRead + usage.cacheWrite + usage.output;
        r.cost = cost;
        line = "";
        ctx.onUsage(u, c, m.model);
        changed();
      },
    });
    r.report = text.trim().slice(0, REPORT_CHARS);
    r.status = out.status === "stopped" || ctx.signal.aborted ? "stopped" : out.status === "done" || out.status === "awaiting" ? "done" : "failed";
    if (out.error) r.error = out.error.slice(0, 400);
  } catch (e) {
    r.status = ctx.signal.aborted ? "stopped" : "failed";
    r.error = ((e as Error)?.message ?? "It stopped unexpectedly.").slice(0, 400);
  }
  if (w.finish) {
    r.activity = "Merging";
    changed();
    const said = await locks.inTurn(() => w.finish!(r.status)).catch((e: Error) => `Its changes couldn't be merged: ${e.message}`);
    if (said) r.report = [r.report, said].filter(Boolean).join("\n\n");
  }
  // nothing keeps spinning once the worker is gone
  r.log = r.log.map((x) => (x.status === "running" ? { ...x, status: "failed" as const } : x));
  r.files = [...files].slice(0, 40);
  r.activity = r.status === "done" ? "Done" : r.status === "stopped" ? "Stopped" : r.error || "Failed";
}

/** what the workers found, for the agent that sent them */
export const reportOf = (runs: AgentRun[]): string =>
  runs
    .map((r) => `### ${r.name}: ${r.status}${r.error ? ` (${r.error})` : ""}\n${r.report || "(no report)"}${r.files?.length ? `\nFiles changed: ${r.files.join(", ")}` : ""}`)
    .join("\n\n");

export const ORCHESTRATOR_PROMPT = `SUBAGENTS ARE ON: you are the orchestrator. spawn_subagents runs several agents like you at the same time, in this workspace, each with the file and research tools.
- When a request has two or more parts that don't depend on each other (separate files or features, several things to research, tests next to code, reviewing while building), split it and hand the parts out in ONE spawn_subagents call.
- First settle what the parts share (file names, data shapes, function signatures, style) and repeat it in every task: subagents can't see this conversation or each other. Each task must be complete on its own and name the files it owns. Two subagents never edit the same file.
- What comes back are reports. Check the result yourself, connect the parts, fix what's missing, then answer as one.
- Don't split small or strictly step-by-step work: do it yourself.`;

/** the tool that hands out work; `start` runs it */
export function subagentTool(start: (specs: WorkerSpec[], title: string, signal: AbortSignal) => Promise<AgentRun[]>): ConnectorTool {
  return {
    source: "spark",
    capability: null,
    silent: true,
    untimed: true,
    spec: {
      name: "spawn_subagents",
      description: "Run 2-8 subagents at the same time, each on one independent part of the work. Returns when all have finished, with their reports.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["title", "tasks"],
        properties: {
          title: { type: "string", description: "What they do together, in a few words." },
          tasks: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["name", "task"],
              properties: {
                name: { type: "string", description: "Two or three words, e.g. “Search page” or “API tests”." },
                task: { type: "string", description: "Complete instructions: goal, shared decisions, files it owns, and what to report." },
              },
            },
          },
        },
      },
    },
    summary: (a) => `Subagents: ${String(a.title ?? "")}`,
    run: async (a, signal) => {
      const specs: WorkerSpec[] = (Array.isArray(a.tasks) ? a.tasks : [])
        .map((t: any, i: number) => ({ name: String(t?.name ?? "").trim().slice(0, 40) || `Subagent ${i + 1}`, task: String(t?.task ?? "").trim() }))
        .filter((t) => t.task)
        .slice(0, MAX_WORKERS);
      if (!specs.length) return { content: "spawn_subagents needs tasks.", isError: true };
      const runs = await start(specs, String(a.title ?? "").slice(0, 80) || "Subagents", signal);
      return { content: `All subagents have finished.\n\n${reportOf(runs)}`, isError: runs.every((r) => r.status === "failed") };
    },
  };
}

/* ---------------- Agent Teams ---------------- */

/** the last member checks the others' work and can send it back */
export const REVIEW_PROMPT = "You have the last word. If the work is good enough to hand over, end your report with the line APPROVED. If not, list exactly what has to change and who should do it, and end with the line CHANGES NEEDED.";
export const approved = (report: string | undefined) => !/changes needed\W*$/i.test((report ?? "").trim());

export const TEAM_REPORTS = "[Your team's reports]";
