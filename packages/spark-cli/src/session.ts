/* One conversation in the terminal: runs Spark Studio's agent engine on the project folder,
   prints what it does, and asks before anything that needs permission. */

import { spawn, spawnSync, execFile, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CAPABILITY_LABEL, type AgentHost, type Capability, type PageResult } from "@/core/agent/executor";
import { ASIDE_SYSTEM, asidePrompt } from "@/core/agent/aside";
import { runAgent, toolAccess } from "@/core/agent/engine";
import { SUBAGENT_SYSTEM } from "@/core/agent/prompts";
import { ORCHESTRATOR_PROMPT, runWorkers, subagentTool, type WorkerSpec } from "@/core/agent/workers";
import { browserTools } from "@/core/browser/tools";
import type { ConnectorTool } from "@/core/connectors/registry";
import { effortSupport, resolveEffort, type Effort } from "@/core/effort";
import { completeOnce, streamTurn } from "@/core/llm/client";
import { prefersTextTools, supportsVision } from "@/core/models";
import { costOf, formatUsd, priceFor } from "@/core/pricing";
import { kindOf, formatModelDisplayName } from "@/core/providers";
import { meter } from "@/core/runtime/meter";
import { discoverProject, expandMacro, matchSkills, skillsPrompt, skillSlug, slashSkill, type Skill } from "@/core/skills/skills";
import { asMode, emptyUsage, type Block, type ChatMsg, type Mode, type PlanStep, type TurnStatus, type UiMessage } from "@/core/types";
import { changesSince, changesSinceAny, recordChange, restore, without, type Checkpoint, type FileAccess, type FileChange } from "@/core/workspace/checkpoints";
import { diffText } from "@/core/workspace/diff";
import { withMentions } from "@/core/workspace/mentions";
import { treeString } from "@/core/workspace/vfs";
import pageReader from "../../../api/fetch-page";
import { configure, handle, stop as stopProcesses } from "../../spark-bridge/core.js";
import * as shared from "../../spark-bridge/sessions.js";
import { browserProgram, TerminalBrowser } from "./browser";
import { loadCheckpoints, NO_PROVIDER, ownMacros, saveCheckpoints, type Config } from "./config";
import { Folder, isSecret } from "./folder";
import { askKey, askLine, bold, clean, cyan, diff, dim, green, interactive, line, Markdown, red, startStatus, watchKeys, yellow } from "./term";
import { merge, snapshot, Worktree } from "./worktrees";

const WEB = "https://sparkstudioai.vercel.app";

/** there's no panel, browser sandbox or clipboard in a terminal */
const NOT_HERE = ["read_preview_console", "capture_preview_screenshot", "create_artifact", "run_javascript", "download_file", "copy_to_clipboard", "inspect_image_url", "request_permission", "remember"];

export interface Options {
  /** accept file edits without asking */
  yes: boolean;
  /** run commands without asking */
  commands: boolean;
}

interface Proc {
  id: string;
  name: string;
  command: string;
  status: string;
  url: string | null;
  exitCode: number | null;
}

const str = (description: string) => ({ type: "string", description });
const text = (v: unknown) => (typeof v === "string" ? v : "");
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

async function webSearch(q: string, max: number, freshness: string, signal?: AbortSignal) {
  const res = await fetch(`${WEB}/api/search?q=${encodeURIComponent(q)}&n=${max}&freshness=${encodeURIComponent(freshness)}`, { signal });
  const data = (await res.json().catch(() => ({}))) as { engine?: string; results?: { title: string; url: string; snippet: string }[]; error?: string };
  if (!res.ok && !data.results?.length) throw new Error(data.error ?? `Search failed (${res.status})`);
  return { results: data.results ?? [], engine: data.engine ?? "web" };
}

function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === "win32") execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], () => {});
  else
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
}

export class Session {
  history: ChatMsg[] = [];
  /** what Spark Studio shows of this conversation */
  messages: UiMessage[] = [];
  id = uid();
  title = "";
  private createdAt = Date.now();
  /** when the shared copy was last written or read */
  private stamp = 0;
  private turn: UiMessage | null = null;
  private saving: NodeJS.Timeout | null = null;
  mode: Mode;
  effort: Effort;
  /** big tasks may be split between several agents */
  subagents: boolean;
  /** several agents at once each get a copy of the project */
  worktrees: boolean;
  /** what files were before Spark changed them, message by message */
  private checkpoints: Checkpoint[] = [];
  /** the last undo, to take it back */
  private undone: { files: Record<string, FileChange>; checkpoints: Checkpoint[]; chat?: { messages: UiMessage[]; history: ChatMsg[] } } | null = null;
  private browser = new TerminalBrowser();
  /** websites Spark may click and type on */
  private allowedSites = new Set<string>();
  /** the tools the model has loaded in this conversation */
  private access = toolAccess();
  private abort: AbortController | null = null;
  private allowedCommands = new Set<string>();
  private allowed = new Set<Capability>();
  private allowedSecrets = new Set<string>();
  /** files whose change was shown while asking for permission */
  private shown = new Set<string>();
  private spent: { input: number; output: number; cost: number | null } = { input: 0, output: 0, cost: 0 };

  constructor(
    readonly config: Config,
    public folder: Folder,
    readonly opts: Options
  ) {
    this.mode = asMode(config.choices.mode);
    this.effort = config.choices.effort ?? config.shared.effort;
    this.subagents = config.choices.subagents === true;
    this.worktrees = config.choices.worktrees === true;
    configure({ root: folder.root, stateDir: path.join(os.homedir(), ".spark", "bridge") });
  }

  get running(): boolean {
    return !!this.abort;
  }
  interrupt(): void {
    this.abort?.abort();
  }
  clear(): void {
    this.history = [];
    this.messages = [];
    this.checkpoints = [];
    this.undone = null;
    this.access = toolAccess();
    this.id = uid();
    this.title = "";
    this.createdAt = Date.now();
    this.stamp = 0;
  }

  /* ---------------- the same conversation in Spark Studio ---------------- */

  private save(): void {
    if (this.saving) clearTimeout(this.saving);
    this.saving = null;
    if (!this.messages.length) return;
    try {
      this.stamp = Date.now();
      shared.write({ id: this.id, title: this.title, mode: this.mode, cwd: this.folder.root, status: this.running ? "running" : "idle", pid: process.pid, createdAt: this.createdAt, updatedAt: this.stamp, messages: this.messages, history: this.history }, "cli");
    } catch {
      /* the conversation goes on without it */
    }
  }
  private saveSoon(): void {
    this.saving ??= setTimeout(() => this.save(), 300);
  }

  /** carry on with a conversation from Spark Studio or an earlier terminal */
  adopt(s: shared.SharedSession): void {
    if (this.id !== s.id) {
      this.checkpoints = loadCheckpoints(s.id);
      this.undone = null;
    }
    this.id = s.id;
    this.title = s.title;
    this.mode = asMode(s.mode);
    this.createdAt = s.createdAt;
    this.messages = s.messages;
    this.history = s.history;
    this.stamp = s.updatedAt;
    const folder = s.cwd && fs.existsSync(s.cwd) ? path.resolve(s.cwd) : this.folder.root;
    if (folder === this.folder.root) return;
    this.folder = openFolder(folder);
    configure({ root: folder });
  }
  /** what was said in Spark Studio since; null when nothing was */
  catchUp(): UiMessage[] | null {
    const meta = shared.list().find((m) => m.id === this.id);
    if (!meta || meta.by !== "app" || meta.updatedAt <= this.stamp || shared.working(meta)) return null;
    const s = shared.read(this.id);
    if (!s) return null;
    const known = new Set(this.messages.map((m) => m.id));
    this.adopt(s);
    return s.messages.filter((m) => !known.has(m.id));
  }
  get busyInApp(): boolean {
    const meta = shared.list().find((m) => m.id === this.id);
    return meta?.by === "app" && shared.working(meta);
  }
  private note(b: Block): void {
    this.turn?.blocks!.push(b);
    this.saveSoon();
  }
  get usage() {
    return this.spent;
  }

  async processes(): Promise<Proc[]> {
    return ((await handle("GET /proc/list")) as { processes: Proc[] }).processes;
  }
  close(): void {
    this.browser.close();
    stopProcesses();
  }

  /* ---------------- undo ---------------- */

  private io(): FileAccess {
    const { folder } = this;
    const attempt = (p: Promise<void>) => p.then(() => ({ ok: true })).catch((e: Error) => ({ ok: false, error: e.message }));
    return {
      read: async (p) => {
        const r = await folder.read(p).catch(() => "none" as const);
        return typeof r === "string" ? null : r.text;
      },
      write: (p, c) => attempt(folder.write(p, c)),
      remove: (p) => attempt(folder.remove(p)),
    };
  }

  private record(message: UiMessage, rel: string, before: string | null, after: string | null): void {
    // passwords aren't copied anywhere
    if (isSecret(rel)) return;
    this.checkpoints = recordChange(this.checkpoints, message.id, message.text ?? "", rel, before, after);
    this.undone = null;
  }

  /** what Spark changed in this conversation, as the files are now */
  async changes(): Promise<(FileChange & { path: string })[]> {
    const { read } = this.io();
    const out: (FileChange & { path: string })[] = [];
    for (const [p, c] of Object.entries(changesSince(this.checkpoints))) {
      const now = await read(p);
      if (now !== c.before) out.push({ path: p, before: c.before, after: now });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  /** the user's messages, newest first, with how many files each one (and what came after) changed */
  points(): { id: string; text: string; files: number }[] {
    const own = this.messages.filter((m) => m.role === "user");
    return own.map((m, i) => ({ id: m.id, text: m.text ?? "", files: Object.keys(changesSinceAny(this.checkpoints, new Set(own.slice(i).map((x) => x.id)))).length })).reverse();
  }

  /** back to before a message; its text, when it's gone from the conversation */
  async rewind(id: string, what: "both" | "files" | "chat"): Promise<{ text: string | null; done: string[]; skipped: string[]; failed: string[] }> {
    const at = this.messages.findIndex((m) => m.id === id);
    const ids = new Set(this.messages.slice(at).filter((m) => m.role === "user").map((m) => m.id));
    const before = this.checkpoints;
    const r = await restore(what === "chat" ? {} : changesSinceAny(before, ids), this.io());
    if (what !== "chat") {
      this.checkpoints = without(before, ids);
      saveCheckpoints(this.id, this.checkpoints);
    }
    const h = this.history.findIndex((m) => m.role === "user" && m.mid === id);
    // what has been compacted stays
    const chat = what !== "files" && (h >= 0 || at === 0);
    this.undone = { files: r.done, checkpoints: before, chat: chat ? { messages: this.messages, history: this.history } : undefined };
    const done = Object.keys(r.done);
    let text: string | null = null;
    if (chat) {
      text = this.messages[at].text ?? "";
      this.messages = this.messages.slice(0, at);
      this.history = h >= 0 ? this.history.slice(0, h) : [];
    } else if (done.length) this.tell(`[The user undid your changes to: ${done.slice(0, 40).join(", ")}. Read a file again before you edit it.]`);
    this.save();
    return { text, done, skipped: r.skipped, failed: r.failed };
  }

  /** what couldn't be redone; null: there's nothing to redo */
  async redo(): Promise<string[] | null> {
    const u = this.undone;
    if (!u) return null;
    const r = await restore(u.files, this.io());
    this.checkpoints = u.checkpoints;
    saveCheckpoints(this.id, this.checkpoints);
    this.undone = null;
    if (u.chat) ({ messages: this.messages, history: this.history } = u.chat);
    this.save();
    return [...r.skipped, ...r.failed];
  }

  /** one file back to how it was before the conversation */
  async revert(rel: string): Promise<boolean> {
    const c = changesSince(this.checkpoints)[rel];
    if (!c) return false;
    const { done } = await restore({ [rel]: c }, this.io(), true);
    if (!done[rel]) return false;
    const last = this.messages.filter((m) => m.role === "user").at(-1);
    if (last) this.record(last, rel, done[rel].before, done[rel].after);
    saveCheckpoints(this.id, this.checkpoints);
    this.tell(`[The user undid your changes to: ${rel}. Read it again before you edit it.]`);
    this.save();
    return true;
  }

  /** something the model should know with the next message */
  private tell(content: string): void {
    if (this.history.length) this.history = [...this.history, { role: "user", content }];
  }

  /* ---------------- on the side ---------------- */

  /** !command: the user's own. Spark gets to see what came out. */
  async shell(command: string): Promise<void> {
    this.abort = new AbortController();
    const stopWatching = watchKeys(() => process.emit("SIGINT"));
    const r = await this.exec(command, 30 * 60_000, this.abort.signal, { own: true });
    stopWatching();
    this.abort = null;
    const said = r.content.length > 8000 ? `${r.content.slice(0, 2000)}\n…\n${r.content.slice(-6000)}` : r.content;
    this.history = [...this.history, { role: "user", content: `[The user ran a command: ${command}]\n${said}` }];
  }

  /** /btw: an answer that isn't part of the conversation */
  async aside(question: string): Promise<void> {
    const { provider, model, cfg } = this.config;
    if (!provider || !model) return line(yellow(NO_PROVIDER));
    const abort = new AbortController();
    this.abort = abort;
    const md = new Markdown();
    const stopWatching = watchKeys(() => process.emit("SIGINT"));
    const stopStatus = startStatus(() => "Thinking…");
    try {
      line();
      const r = await streamTurn(
        { provider: kindOf(provider), providerName: this.config.label, config: cfg, model, system: ASIDE_SYSTEM, history: [{ role: "user", content: asidePrompt(this.history, question) }], tools: [], webSearch: false, effort: "auto", vision: false, signal: abort.signal },
        { onText: (d) => md.feed(d) }
      );
      const cost = costOf(priceFor(model, cfg.livePrices), r.usage);
      this.spent = { input: this.spent.input + r.usage.input, output: this.spent.output + r.usage.output, cost: this.spent.cost === null || cost === null ? null : this.spent.cost + cost };
      md.end();
      line();
    } catch (e) {
      md.end();
      line(abort.signal.aborted ? yellow("Stopped.") : red(clean((e as Error).message)));
    } finally {
      stopStatus();
      stopWatching();
      this.abort = null;
    }
  }

  /* ---------------- permission ---------------- */

  private async confirm(question: string, always: string | null, change = ""): Promise<"yes" | "always" | "no"> {
    line(`${yellow("?")} ${question}`);
    if (change) diff(change, 30);
    const k = await askKey(dim(`  y yes   ${always ? `a ${always}   ` : ""}n no  `), always ? "yan" : "yn");
    if (k === null) this.interrupt();
    return k === "y" ? "yes" : k === "a" ? "always" : "no";
  }

  private async permit(cap: Capability, action: string, target: string): Promise<boolean> {
    if (cap === "local_system") return this.permitCommand(action.replace(/^\$ /, ""));
    if (this.config.shared.permissions[cap] === "allow" || this.allowed.has(cap)) return true;
    if (this.opts.yes && (cap === "overwrite" || cap === "web")) return true;
    if (!interactive) {
      line(yellow(`! Not allowed without asking: ${clean(action)}${cap === "overwrite" ? " (use --yes to accept file edits)" : ""}`));
      return false;
    }
    const [head, ...rest] = clean(target).split("\n");
    const r = await this.confirm(`${clean(action)}: ${bold(head)}`, cap === "delete" ? null : `always (${CAPABILITY_LABEL[cap].toLowerCase()})`, rest.join("\n"));
    if (r === "always") this.allowed.add(cap);
    if (rest.length && r !== "no") this.shown.add(head);
    return r !== "no";
  }

  private async permitCommand(command: string): Promise<boolean> {
    if (this.opts.commands || this.allowedCommands.has(command)) return true;
    if (!interactive) {
      line(yellow(`! Not run: ${clean(command)} (use --allow-commands to run commands without asking)`));
      return false;
    }
    const r = await this.confirm(`Run ${bold(clean(command))}`, "always this command");
    if (r === "always") this.allowedCommands.add(command);
    return r !== "no";
  }

  /* ---------------- tools only the terminal has ---------------- */

  private exec(command: string, timeoutMs: number, signal: AbortSignal, o: { cwd?: string; own?: boolean } = {}): Promise<{ content: string; isError: boolean }> {
    if (!o.own) line(`${cyan("$")} ${clean(command)}`);
    const started = Date.now();
    return new Promise((resolve) => {
      const child = spawn(command, { cwd: o.cwd ?? this.folder.root, shell: true, env: process.env, detached: process.platform !== "win32", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let output = "";
      let buf = "";
      let shown = 0;
      let hidden = 0;
      let why = "";
      const show = (l: string) => {
        if (shown < (o.own ? 2000 : 30)) {
          shown++;
          line(o.own ? clean(l) : dim(`  ${clean(l).slice(0, 400)}`));
        } else hidden++;
      };
      const onData = (c: Buffer) => {
        const s = c.toString("utf8");
        if (output.length < 200_000) output += s;
        buf += s;
        const parts = buf.split("\n");
        buf = parts.pop()!.slice(-4000);
        parts.forEach(show);
      };
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.on("error", (e) => (output += e.message));
      const end = (reason: string) => {
        why ||= reason;
        killTree(child);
      };
      const timer = setTimeout(() => end("timed out"), o.own ? timeoutMs : Math.min(140_000, timeoutMs));
      const onAbort = () => end("interrupted");
      signal.addEventListener("abort", onAbort);
      this.abort?.signal.addEventListener("abort", onAbort);
      child.on("close", (code) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        this.abort?.signal.removeEventListener("abort", onAbort);
        if (buf.trim()) show(buf);
        if (hidden) line(dim(`  … ${hidden} more lines`));
        const bad = !!why || code !== 0;
        const summary = `${why || `exit code ${code}`}, ${((Date.now() - started) / 1000).toFixed(1)}s`;
        if (bad) line(red(`  ${summary}`));
        resolve({ content: `${summary}\n${clean(output) || "(no output)"}`, isError: bad });
      });
    });
  }

  private runCommand(cwd?: string): ConnectorTool {
    return {
      source: "bridge",
      capability: "local_system",
      perCall: true,
      spec: {
        name: "run_command",
        description: `Run a shell command in the project folder (${process.platform === "win32" ? "Windows cmd.exe" : "sh"}): builds, tests, git, package managers. It must finish by itself within two minutes; use start_dev_server for servers and watchers. The user is asked first.`,
        parameters: { type: "object", properties: { command: str("The command line."), timeout_ms: { type: "integer", description: "1000-140000, default 120000." } }, required: ["command"], additionalProperties: false },
        writes: true,
      },
      summary: (a) => `$ ${text(a.command)}`,
      run: (a, signal) => this.exec(text(a.command), Math.max(1000, Number(a.timeout_ms) || 120_000), signal, { cwd }),
    };
  }

  private tools(): Map<string, ConnectorTool> {
    const object = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
    const list: ConnectorTool[] = [
      this.runCommand(),
      {
        source: "bridge",
        capability: "local_system",
        perCall: true,
        spec: {
          name: "start_dev_server",
          description: 'Start a command that keeps running (dev server, watcher), such as "npm run dev". Returns once it prints its address, exits, or after 25 seconds. The user is asked first.',
          parameters: object({ command: str("The command line.") }, ["command"]),
          writes: true,
        },
        summary: (a) => `$ ${text(a.command)}`,
        run: async (a, signal) => {
          let p = (await handle("POST /proc/start", { command: text(a.command), cwd: this.folder.root })) as Proc;
          let log = "";
          for (let i = 0; i < 50 && !signal.aborted && !this.abort?.signal.aborted; i++) {
            await new Promise((r) => setTimeout(r, 500));
            const r = (await handle("POST /proc/logs", { id: p.id })) as { process: Proc; lines: { t: string }[] };
            p = r.process;
            log = r.lines.slice(-60).map((l) => l.t).join("\n");
            if (p.url || p.status !== "running") break;
          }
          return { content: `[${p.id}] ${p.status}${p.url ? ` at ${p.url}` : ""}\n${log || "(no output yet)"}`, isError: p.status === "failed" };
        },
      },
      {
        source: "bridge",
        capability: null,
        spec: { name: "read_process_logs", description: "Programs started with start_dev_server and their recent output. Without an id: lists them.", parameters: object({ id: str("Process id (optional).") }) },
        summary: (a) => (text(a.id) ? "Read process output" : "List running processes"),
        run: async (a) => {
          if (!text(a.id)) return { content: (await this.processes()).map((p) => `[${p.id}] ${p.status} ${p.url ?? ""} ${p.command}`).join("\n") || "No processes." };
          const r = (await handle("POST /proc/logs", { id: text(a.id) })) as { process: Proc; lines: { t: string }[] };
          return { content: `${r.process.status} ${r.process.url ?? ""}\n${r.lines.slice(-200).map((l) => l.t).join("\n")}` };
        },
      },
      {
        source: "bridge",
        capability: null,
        spec: { name: "stop_process", description: "Stop a program started with start_dev_server.", parameters: object({ id: str("Process id.") }, ["id"]), writes: true },
        summary: () => "Stop process",
        run: async (a) => {
          await handle("POST /proc/stop", { id: text(a.id) });
          return { content: "Stopped." };
        },
      },
    ];
    if (this.config.shared.web && browserProgram())
      list.push(
        ...browserTools({
          get: () => this.browser.get(),
          search: async (q) => {
            const r = await webSearch(q, 8, "noLimit", this.abort?.signal);
            return { engine: r.engine, hits: r.results };
          },
          allow: async (what, site, detail) => {
            if (this.allowedSites.has(site)) return true;
            if (!interactive) return line(yellow(`! Not allowed without asking: ${clean(`${what} (${site})`)}`)), false;
            const ok = (await this.confirm(`${clean(what)}: ${bold(clean(site))} ${dim(clean(detail).slice(0, 100))}`, null)) === "yes";
            if (ok) this.allowedSites.add(site);
            return ok;
          },
        })
      );
    return new Map(list.map((t) => [t.spec.name, t]));
  }

  /* ---------------- checking the result ---------------- */

  /** do the files that were changed at least parse? */
  private async verify(changed: Set<string>): Promise<string | null> {
    const problems: string[] = [];
    for (const rel of [...changed].slice(0, 40)) {
      const r = await this.folder.read(rel).catch(() => "none" as const);
      if (typeof r === "string") continue;
      if (/\.json$/i.test(rel) && !/(^|\/)(tsconfig[^/]*|jsconfig|\.vscode\/.*)\.json$/i.test(rel)) {
        try {
          JSON.parse(r.text);
        } catch (e) {
          problems.push(`${rel}: ${(e as Error).message}`);
        }
      } else if (/\.(mjs|cjs|js)$/i.test(rel) && (!/\.js$/i.test(rel) || !/^\s*(import|export)\b/m.test(r.text)) && !/<[A-Za-z][\w.]*[\s/>]/.test(r.text)) {
        const c = spawnSync(process.execPath, ["--check", await this.folder.resolve(rel)], { encoding: "utf8", timeout: 10_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
        if (c.status !== 0 && /SyntaxError/.test(c.stderr)) problems.push(`${rel}: ${c.stderr.split("\n").slice(0, 5).join("\n").trim()}\n${/SyntaxError.*/.exec(c.stderr)![0]}`);
      }
    }
    changed.clear();
    if (problems.length) line(yellow(`! ${problems.length === 1 ? "A file has" : `${problems.length} files have`} a syntax error. Fixing it.`));
    return problems.length ? problems.join("\n\n") : null;
  }

  /* ---------------- running ---------------- */

  async skills(): Promise<Skill[]> {
    const out: Skill[] = [];
    for (const s of [...discoverProject(await this.folder.files()).skills, ...ownMacros(), ...this.config.shared.skills.filter((x) => x.enabled)]) if (!out.some((x) => x.name === s.name)) out.push(s);
    return out;
  }

  /** send a message; true when the agent finished */
  async send(prompt: string): Promise<boolean> {
    if (!this.config.provider) {
      line(yellow(NO_PROVIDER));
      return false;
    }
    if (!this.config.model) {
      line(yellow(`${this.config.label} has no model chosen. Pick one with /model.`));
      return false;
    }
    if (this.busyInApp) {
      line(yellow("Spark Studio is working on this conversation. Send your message when it's done, or stop it there."));
      return false;
    }
    this.catchUp();
    const files = await this.folder.files(true);
    const skills = await this.skills();
    const slash = slashSkill(skills, prompt);
    const macro = slash?.skill.macro ? expandMacro(slash.skill, slash.rest) : null;
    const active = slash && macro === null ? [slash.skill] : matchSkills(skills, macro ?? prompt);
    const asking: UiMessage = { id: uid(), role: "user", mode: this.mode, createdAt: Date.now(), text: prompt };
    const said = macro ?? (slash ? slash.rest || `Run the ${slash.skill.name} skill.` : prompt);
    this.history = [...this.history, { role: "user", mid: asking.id, content: await withMentions(said, Object.keys(files), this.io().read, this.mode !== "chat") }];
    this.undone = null;

    const { provider, model, cfg, shared } = this.config;
    const kind = kindOf(provider);
    const price = priceFor(model, cfg.livePrices);
    this.abort = new AbortController();
    const signal = this.abort.signal;
    this.title ||= prompt.replace(/\s+/g, " ").trim().slice(0, 60);
    const turn: UiMessage = { id: uid(), role: "assistant", mode: this.mode, createdAt: Date.now(), blocks: [], status: "streaming", model, provider };
    this.turn = turn;
    this.messages = [...this.messages, asking, turn];
    this.save();
    const changed = new Set<string>();
    const md = new Markdown();
    let open = false; // Markdown is being printed
    const closeText = () => {
      if (!open) return;
      md.end();
      line();
      open = false;
    };
    let asked: Extract<Block, { type: "ask" | "question" }> | null = null;
    const rules = discoverProject(files).rules;
    const tools = this.tools();
    const host = this.host({ asking, skills, changed, tools, closeText, onQuestion: (b) => (asked = b), signal });

    meter.startRun(price);
    const started = Date.now();
    line();
    let outcome;
    for (;;) {
      asked = null;
      const stopStatus = startStatus(() => meter.label || "Thinking…");
      const stopWatching = watchKeys(() => process.emit("SIGINT"));
      try {
        const split = this.subagents && this.mode !== "chat";
        const base = {
          provider: kind,
          providerName: this.config.label,
          config: cfg,
          model,
          mode: this.mode,
          memory: [],
          memoryEnabled: false,
          webTools: shared.web,
          webSearch: false,
          effort: resolveEffort(this.effort, effortSupport(kind, model, cfg)),
          textTools: shared.toolMode === "text" || (shared.toolMode === "auto" && prefersTextTools(model)),
          vision: supportsVision(model, cfg),
          workspaceSummary: this.mode === "chat" ? "" : treeString(files, 60),
          diskName: path.basename(this.folder.root) || this.folder.root,
          connectorPrompt: "",
          skillsPrompt: [shared.memory.length ? `User profile (preferences):\n${shared.memory.map((m) => `- ${m}`).join("\n")}` : "", skillsPrompt(skills, rules, active)].filter(Boolean).join("\n\n"),
          skillsAvailable: skills.some((x) => !x.macro),
          saveSkill: false,
          historyLevel: shared.historyLevel,
          excludeTools: split ? [...NOT_HERE, "delegate_task"] : NOT_HERE,
          terminal: [
            `You're running as the spark command line in the user's terminal, in ${this.folder.root} on ${os.type()}. File tools work on that folder directly.`,
            this.mode === "chat" ? "" : "run_command runs real commands there (npm, git, tests…); the user approves each one.",
            "What you write is printed in the terminal: keep it short, avoid tables and wide lines, and don't repeat file contents you have just written.",
          ]
            .filter(Boolean)
            .join(" "),
        };
        if (split) {
          const t = subagentTool(async (specs, title) => {
            meter.label = `${specs.length} subagents working…`;
            closeText();
            if (this.worktrees) await this.isolate(specs, host);
            return runWorkers(specs, {
              host,
              base,
              model: { ...base, price },
              title,
              flow: "parallel",
              signal,
              onUsage: (u, cost) => meter.extra(u, cost),
            });
          });
          tools.set(t.spec.name, t);
        }
        outcome = await runAgent({
          ...base,
          host,
          access: this.access,
          history: this.history,
          skillsPrompt: [split ? ORCHESTRATOR_PROMPT : "", base.skillsPrompt].filter(Boolean).join("\n\n"),
          verify: shared.autoVerify && (this.mode === "code" || this.mode === "cowork") ? () => this.verify(changed) : undefined,
          signal,
          onText: (d) => {
            if (!open && !d.trim()) return;
            open = true;
            md.feed(d);
            const last = turn.blocks!.at(-1);
            if (last?.type === "text") last.text += d;
            else turn.blocks!.push({ id: uid(), type: "text", text: d });
            this.saveSoon();
          },
          onReasoning: () => {},
          onSources: () => {},
          onNotice: (tone, t) => {
            closeText();
            line((tone === "info" ? dim : yellow)(`! ${clean(t)}`));
            this.note({ id: uid(), type: "notice", tone, text: t });
          },
          onHistory: (h) => (this.history = [...h]),
          onStepUsage: () => closeText(),
        });
      } catch (e) {
        outcome = { status: "error" as const, steps: 0, error: (e as Error).message };
      } finally {
        stopWatching();
        stopStatus();
        closeText();
      }
      if (outcome.status !== "awaiting" || !asked) break;
      const answer = await this.answer(asked);
      this.turn?.blocks!.push({ id: uid(), type: "notice", tone: "info", text: answer ?? "The question was dismissed." });
      if (answer === null) {
        // leave the conversation in a state the provider accepts
        this.reply(asked, "The user dismissed the question without answering.");
        outcome = { ...outcome, status: "stopped" as const };
        break;
      }
      this.reply(asked, answer);
    }
    this.abort = null;
    meter.endRun();
    const snap = meter.snapshot();
    this.spent = { input: this.spent.input + snap.input, output: this.spent.output + snap.output, cost: this.spent.cost === null || snap.cost === null ? null : this.spent.cost + snap.cost };

    const ended: Partial<Record<typeof outcome.status, TurnStatus>> = { done: "done", stopped: "stopped", error: "error", paused: "paused" };
    turn.status = ended[outcome.status] ?? "done";
    turn.usage = { ...emptyUsage(), input: snap.input, output: snap.output };
    turn.cost = snap.cost;
    turn.durationMs = Date.now() - started;
    for (const b of turn.blocks!) {
      if (b.type === "tool" && b.status === "running") b.status = "failed";
      if (b.type === "file" && b.status === "writing") b.status = "failed";
    }
    if (outcome.error && outcome.status !== "stopped") turn.blocks!.push({ id: uid(), type: "notice", tone: "error", text: outcome.error });
    this.turn = null;
    this.save();
    if (this.checkpoints.some((x) => x.id === asking.id)) saveCheckpoints(this.id, this.checkpoints);

    if (outcome.status === "stopped") line(yellow("Stopped."));
    else if (outcome.error) line(red(`${outcome.status === "paused" ? "Connection lost. Send a message to carry on. " : ""}${clean(outcome.error)}`));
    const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
    line(dim(`${formatModelDisplayName(model)}  ${k(snap.input)} in  ${k(snap.output)} out${snap.cost ? `  ${formatUsd(snap.cost)}` : ""}  ${((Date.now() - started) / 1000).toFixed(1)}s`));
    return outcome.status === "done";
  }

  private reply(b: Extract<Block, { type: "ask" | "question" }>, content: string): void {
    const name = b.type === "ask" ? "ask_user" : "ask_user_question";
    this.history = [...this.history, b.toolCallId.startsWith("tag_") ? { role: "user", content: `<tool_result name="${name}">\n${content}\n</tool_result>` } : { role: "tool", toolCallId: b.toolCallId, name, content }];
  }

  /** put the agent's question to the user; null = they stopped */
  private async answer(b: Extract<Block, { type: "ask" | "question" }>): Promise<string | null> {
    if (!interactive) return "The user can't answer: this is not an interactive terminal. Decide yourself, state the assumption you made, and carry on.";
    const questions = b.type === "ask" ? b.questions.map((q) => ({ title: q.question, options: q.options.map((label) => ({ label, description: "" })), many: false })) : [{ title: b.title, options: b.options.map((o) => ({ label: o.label, description: o.description ?? "" })), many: b.mode === "multi_choice" }];
    if (b.type === "question" && b.description) line(clean(b.description));
    const out: string[] = [];
    for (const q of questions) {
      line(`${yellow("?")} ${bold(clean(q.title))}`);
      q.options.forEach((o, i) => line(`  ${cyan(String(i + 1))} ${clean(o.label)}${o.description ? dim(`  ${clean(o.description)}`) : ""}`));
      const a = await askLine(dim(q.options.length ? (q.many ? "  Numbers, or your own answer: " : "  Number, or your own answer: ") : "  Answer: "));
      if (a === null) return null;
      const picked = /^[\d\s,]+$/.test(a.trim())
        ? a
            .split(/[\s,]+/)
            .map((n) => q.options[Number(n) - 1]?.label)
            .filter((x): x is string => !!x)
        : [];
      out.push(`Question: ${q.title}\n${picked.length ? `Chose: ${(q.many ? picked : picked.slice(0, 1)).join(", ")}` : a.trim() ? `User wrote: ${a.trim()}` : "The user dismissed the question without answering."}`);
    }
    return out.join("\n\n");
  }

  /* ---------------- subagents in copies of the project ---------------- */

  private async isolate(specs: WorkerSpec[], host: AgentHost): Promise<void> {
    let snap;
    try {
      snap = await snapshot(this.folder.root);
    } catch (e) {
      return line(yellow(`! The subagents share your folder: ${clean((e as Error).message)}.`));
    }
    for (const spec of specs) {
      let tree: Worktree;
      try {
        tree = await Worktree.create(snap, spec.name);
      } catch (e) {
        line(yellow(`! ${clean(spec.name)} works in your folder itself: ${clean((e as Error).message)}`));
        continue;
      }
      const copy = new Folder(tree.root);
      await copy.files();
      spec.role = [spec.role, `You work in your own copy of the project, a git worktree at ${tree.root}. It's merged into the project when you finish, so don't commit. What git ignores (node_modules, build output) isn't in it: leave installing, building and testing to the agent that sent you.`].filter(Boolean).join("\n\n");
      spec.host = {
        ...this.fileAccess(copy, async (rel) => !isSecret(rel)),
        onFileChange: () => {},
        // the copy is its own to change; the user is asked when it's merged
        autoApproveEdits: true,
      };
      spec.ownFiles = true;
      spec.tools = [this.runCommand(tree.root)];
      spec.finish = (status) => this.bringBack(spec.name, tree, host, status === "stopped");
    }
  }

  /** what a subagent did in its copy becomes part of the project */
  private async bringBack(name: string, tree: Worktree, host: AgentHost, drop: boolean): Promise<string> {
    const changes = drop ? [] : await tree.changes();
    const merged: { path: string; text: string | null; current: string | null }[] = [];
    const left: string[] = [];
    for (const c of changes) {
      const r = c.binary ? ("other" as const) : await this.folder.read(c.path).catch(() => "other" as const);
      const current = typeof r === "string" ? null : r.text;
      const m = r === "other" ? null : await merge(current, c.before, c.after);
      if (!m) left.push(c.path);
      else if (m.text !== current) merged.push({ path: c.path, text: m.text, current });
    }
    const gone = merged.filter((m) => m.text === null);
    const kept = merged.filter((m) => m.text !== null);
    const refuse = (list: typeof merged) => left.push(...list.splice(0).map((m) => m.path));
    if (gone.length && !(await host.permit("delete", `${name} wants to delete`, gone.map((m) => m.path).join(", ")))) refuse(gone);
    if (kept.length) {
      const what = `${kept.map((m) => m.path).join(", ")}\n${kept.map((m) => `${m.path}\n${diffText(m.current, m.text)}`).join("\n")}`;
      const ok = kept.some((m) => m.current !== null) ? await host.permit("overwrite", `Merge from ${name}`, what) : host.autoApproveEdits || (await host.requestApproval("Create file", what));
      if (!ok) refuse(kept);
    }
    for (const m of [...kept, ...gone]) {
      const r = m.text === null ? await host.deleteFile(m.path) : await host.writeFile(m.path, m.text);
      if (r.ok) host.onFileChange?.(m.path);
      else left.push(m.path);
    }
    if (!left.length) {
      await tree.remove().catch(() => undefined);
      return "";
    }
    line(yellow(`! Not merged from ${clean(name)}: ${clean(left.join(", "))}. Its version is in ${tree.root}`));
    return `Not merged into the project, because it was changed there too, the user said no, or it isn't text: ${left.join(", ")}. ${name}'s version is in ${tree.root}.`;
  }

  /* ---------------- what the engine can do here ---------------- */

  private fileAccess(folder: Folder, maySee: (rel: string) => Promise<boolean>, changed?: (rel: string, before: string | null, after: string | null) => void): Pick<AgentHost, "getFiles" | "setFiles" | "diskConnected" | "refreshFromDisk" | "readFile" | "writeFile" | "deleteFile" | "makeDir"> {
    const attempt = async (fn: () => Promise<void>): Promise<{ ok: boolean; error?: string }> => {
      try {
        await fn();
        return { ok: true };
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    };
    return {
      getFiles: () => folder.known(),
      setFiles: () => {},
      diskConnected: () => true,
      refreshFromDisk: async () => void (await folder.files(true)),
      readFile: async (rel) => {
        try {
          const r = await folder.read(rel);
          return typeof r === "string" || !(await maySee(rel)) ? null : r.text;
        } catch {
          return null;
        }
      },
      writeFile: async (rel, content) => {
        const r = await attempt(async () => {
          const now = await folder.read(rel);
          // something is there that the model was never shown, so it can't have meant to replace it
          if (now === "other") throw new Error(`${rel} already exists and isn't a text file.`);
          if (now !== "none" && isSecret(rel) && !this.allowedSecrets.has(rel)) throw new Error(`The user didn't allow access to ${rel}.`);
          await folder.write(rel, content);
          changed?.(rel, now === "none" ? null : now.text, content);
        });
        return r.ok ? { ok: true, bytes: Buffer.byteLength(content) } : r;
      },
      deleteFile: (rel) =>
        attempt(async () => {
          const now = await folder.read(rel);
          await folder.remove(rel);
          if (typeof now !== "string") changed?.(rel, now.text, null);
        }),
      makeDir: (rel) => attempt(() => folder.mkdir(rel)),
    };
  }

  private host(c: {
    asking: UiMessage;
    skills: Skill[];
    changed: Set<string>;
    tools: Map<string, ConnectorTool>;
    closeText: () => void;
    onQuestion: (b: Extract<Block, { type: "ask" | "question" }>) => void;
    signal: AbortSignal;
  }): AgentHost {
    const { folder, config } = this;
    const blocks = new Map<string, Block>();
    let plan: PlanStep[] = [];
    const told = new Set<string>();

    const printBlock = (b: Block) => {
      if (b.type === "file" && b.status !== "writing") {
        c.closeText();
        const verb = b.op === "create" ? "Created" : b.op === "delete" ? "Deleted" : "Edited";
        if (b.status === "failed") line(`${red("✗")} ${clean(b.path)} ${dim(clean(b.error ?? "").split("\n")[0])}`);
        else {
          line(`${green("✓")} ${verb} ${bold(clean(b.path))}`);
          // the question whether it may be changed has shown it already
          if (!this.shown.delete(clean(b.path)) && b.diff) diff(b.diff);
        }
        blocks.delete(b.id);
      } else if (b.type === "agents") {
        // said once when they start, and once when each one is done
        for (const a of b.agents) {
          const key = `${b.id}:${a.id}:${a.status}`;
          if (told.has(key) || a.status === "queued") continue;
          told.add(key);
          c.closeText();
          const secs = a.startedAt && a.endedAt ? `${((a.endedAt - a.startedAt) / 1000).toFixed(0)}s` : "";
          if (a.status === "running") line(`${cyan("▸")} ${bold(clean(a.name))} ${dim(clean(a.task).split("\n")[0].slice(0, 90))}`);
          else line(`${a.status === "done" ? green("✓") : red("✗")} ${bold(clean(a.name))} ${dim([secs, a.error ? clean(a.error) : a.files?.length ? clean(a.files.join(", ")) : ""].filter(Boolean).join("  ").slice(0, 120))}`);
        }
      } else if (b.type === "tool" && b.status !== "running") {
        c.closeText();
        blocks.delete(b.id);
        // commands have printed themselves already
        if (b.name === "run_command") return;
        const detail = b.status === "failed" ? clean(b.output ?? "").split("\n")[0].slice(0, 160) : "";
        line(`${b.status === "failed" ? red("✗") : green("✓")} ${clean(b.summary).split("\n")[0].slice(0, 160)}${detail ? ` ${dim(detail)}` : ""}`);
      }
    };

    const page = async <T>(query: string): Promise<T> => {
      const res = await pageReader.fetch(new Request(`http://spark.invalid/api/fetch-page?${query}`));
      const data = (await res.json().catch(() => ({}))) as T & { error?: string };
      if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
      return data;
    };
    const unavailable = () => Promise.reject(new Error("Not available in the terminal."));

    /** .env and friends: only after the user says so */
    const maySee = async (rel: string): Promise<boolean> => {
      if (!isSecret(rel) || this.allowedSecrets.has(rel)) return true;
      if (!interactive) return false;
      const ok = (await this.confirm(`Let Spark read ${bold(clean(rel))}? It may contain passwords or keys, and they would be sent to ${config.label}`, null)) === "yes";
      if (ok) this.allowedSecrets.add(rel);
      return ok;
    };

    return {
      ...this.fileAccess(folder, maySee, (rel, before, after) => this.record(c.asking, rel, before, after)),
      onFileChange: (p) => c.changed.add(p),
      addBlock: (b) => {
        blocks.set(b.id, b);
        // questions and permissions are answered here, in the terminal
        if (b.type !== "ask" && b.type !== "question" && b.type !== "permission" && b.type !== "approval") this.note({ ...b });
        if (b.type === "ask" || b.type === "question") c.onQuestion(b);
        else printBlock(b);
      },
      updateBlock: (id, patch) => {
        const at = this.turn?.blocks!.findIndex((x) => x.id === id) ?? -1;
        if (at >= 0) {
          this.turn!.blocks![at] = { ...this.turn!.blocks![at], ...patch } as Block;
          this.saveSoon();
        }
        const b = blocks.get(id);
        if (!b) return;
        const next = { ...b, ...patch } as Block;
        // the diff arrives just before the file is marked as written
        blocks.set(id, next);
        printBlock(next);
      },
      setPlan: (steps) => {
        c.closeText();
        const before = new Map(plan.map((s) => [s.title, s.status]));
        const fresh = !plan.length || steps.filter((s) => before.has(s.title)).length < steps.length / 2;
        plan = steps;
        if (this.turn) this.turn.plan = steps;
        this.saveSoon();
        for (const s of steps) {
          if (!fresh && before.get(s.title) === s.status) continue;
          if (!fresh && s.status === "pending") continue;
          line(s.status === "completed" ? `${green("☑")} ${dim(clean(s.title))}` : s.status === "in_progress" ? `${cyan("▸")} ${clean(s.title)}` : s.status === "failed" ? `${red("✗")} ${clean(s.title)}` : dim(`☐ ${clean(s.title)}`));
        }
      },
      getPlan: () => plan,
      addArtifact: () => {},
      remember: () => ({ ok: false, message: "Not available in the terminal." }),
      proposePlan: (title, steps) => {
        c.closeText();
        line(bold(clean(title)));
        steps.forEach((s, i) => line(`  ${i + 1}. ${clean(s.title)}${s.after?.length ? dim(`  after ${s.after.join(", ")}`) : ""}`));
        line(dim("  Say go ahead to start, or what to change."));
      },
      requestApproval: async (action, detail) => {
        if (this.opts.yes && /^(Create|Edit) file$/.test(action)) return true;
        if (!interactive) return false;
        const [head, ...rest] = clean(detail).split("\n");
        const ok = (await this.confirm(`${clean(action)}: ${bold(head)}`, null, rest.join("\n"))) === "yes";
        if (ok && rest.length) this.shown.add(head);
        return ok;
      },
      permit: (cap, action, target) => {
        c.closeText();
        return this.permit(cap, action, target);
      },
      connectorTools: c.tools,
      previewProbe: unavailable,
      loadSkill: (name) => {
        const s = c.skills.find((x) => x.name === skillSlug(name));
        return s ? `Skill “${s.name}”\n${s.description}\n\n${s.body}` : null;
      },
      saveSkill: () => ({ ok: false, message: "Save skills in Spark Studio." }),
      autoApproveEdits: this.opts.yes || config.shared.autoApproveEdits,
      runSubagent: async (task) => {
        meter.label = "Sub-agent working…";
        const model = config.shared.subagentModel.trim() || config.model;
        const r = await completeOnce({ provider: kindOf(config.provider), providerName: config.label, config: config.cfg, model, system: SUBAGENT_SYSTEM, history: [{ role: "user", content: task }], vision: false, signal: c.signal });
        meter.extra(r.usage, costOf(priceFor(model, config.cfg.livePrices), r.usage));
        return r;
      },
      webSearch: (q, max, freshness) => webSearch(q, max, freshness, c.signal),
      fetchPage: (url) => page<PageResult>(`url=${encodeURIComponent(url)}`),
      inspectDesign: (url) => page<Record<string, unknown>>(`mode=design&url=${encodeURIComponent(url)}`),
      fetchImage: unavailable,
      runJavaScript: unavailable,
      download: () => {},
      copyToClipboard: async () => ({ ok: false, error: "Not available in the terminal." }),
      signal: c.signal,
      vision: supportsVision(config.model, config.cfg),
      price: priceFor(config.model, config.cfg.livePrices),
      modelLabel: formatModelDisplayName(config.model),
    };
  }
}

/** the folder to work in; a typo must not start a project somewhere unexpected */
export function openFolder(dir: string): Folder {
  const root = path.resolve(dir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`There is no folder at ${root}`);
  return new Folder(root);
}
