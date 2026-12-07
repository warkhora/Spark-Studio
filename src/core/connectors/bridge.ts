/* Local Bridge client. In the desktop app the bridge engine is built in and is
   reached over Electron IPC. In a browser it's the optional `spark-bridge` CLI on
   http://127.0.0.1:4311: every request carries the pairing token the CLI printed,
   and the bridge also checks the page origin. */

import { desktop } from "../platform";
import { mcpContent, type McpContent } from "./mcp";
import type { BridgeConfig, BridgeStatus, LocalMcpConfig, McpToolInfo } from "./types";

export class BridgeError extends Error {}

function baseUrl(cfg: BridgeConfig): string {
  const u = (cfg.url || "").trim().replace(/\/+$/, "");
  if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{2,5}$/.test(u)) throw new BridgeError("The Local Bridge URL must be http://127.0.0.1:<port> (it only ever listens on this machine).");
  return u;
}

function callDesktop<T>(path: string, body: unknown, signal: AbortSignal | undefined, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = (why: string) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (why) reject(new BridgeError(why));
    };
    const onAbort = () => stop("Cancelled.");
    const timer = setTimeout(() => stop("The Local Bridge didn't answer in time."), ms);
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort);
    desktop!.bridge(`${body === undefined ? "GET" : "POST"} ${path}`, body).then(
      (v) => {
        stop("");
        resolve(v as T);
      },
      (e) => stop((e as Error).message || "The Local Bridge failed.")
    );
  });
}

async function call<T>(cfg: BridgeConfig, path: string, body?: unknown, signal?: AbortSignal, ms = 20_000): Promise<T> {
  if (desktop) return callDesktop<T>(path, body, signal, ms);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  signal?.addEventListener("abort", () => ac.abort());
  try {
    const res = await fetch(`${baseUrl(cfg)}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${cfg.token.trim()}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ac.signal,
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (res.status === 401) throw new BridgeError("The Local Bridge rejected the pairing token — copy the token the CLI printed into Settings → Connectors → Local Bridge.");
    if (!res.ok) throw new BridgeError(data.error ?? `Local Bridge returned ${res.status}`);
    return data;
  } catch (e) {
    if (e instanceof BridgeError) throw e;
    if ((e as Error).name === "AbortError") throw new BridgeError(signal?.aborted ? "Cancelled." : "The Local Bridge didn't answer in time.");
    throw new BridgeError("The Local Bridge is offline — start it with `node packages/spark-bridge/index.js`.");
  } finally {
    clearTimeout(timer);
  }
}

export async function bridgeStatus(cfg: BridgeConfig): Promise<BridgeStatus> {
  if (!cfg.enabled) return { state: "off" };
  try {
    const info = await call<{ version: string; platform: string; cwd: string }>(cfg, "/info", undefined, undefined, 3000);
    return { state: "online", version: info.version, platform: info.platform, cwd: info.cwd };
  } catch (e) {
    const msg = (e as Error).message;
    return { state: /pairing token/.test(msg) ? "unauthorized" : "offline", error: msg };
  }
}

export interface ExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

/** pressing Stop also stops the command itself */
export async function bridgeExec(cfg: BridgeConfig, command: string, cwd: string | undefined, timeoutMs: number, signal?: AbortSignal, onStart?: (id: string) => void): Promise<ExecResult> {
  const id = crypto.randomUUID?.() ?? Math.random().toString(36).slice(2);
  onStart?.(id);
  const cancel = () => void call(cfg, "/exec/cancel", { id }, undefined, 8000).catch(() => {});
  signal?.addEventListener("abort", cancel);
  try {
    return await call<ExecResult>(cfg, "/exec", { command, cwd, timeoutMs, id }, signal, timeoutMs + 5000);
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

export const bridgeRead = (cfg: BridgeConfig, path: string, signal?: AbortSignal) => call<{ path: string; content: string; size: number; truncated: boolean }>(cfg, "/fs/read", { path }, signal);
export const bridgeWrite = (cfg: BridgeConfig, path: string, content: string, signal?: AbortSignal) => call<{ path: string; bytes: number }>(cfg, "/fs/write", { path, content }, signal);
export const bridgeList = (cfg: BridgeConfig, path: string, signal?: AbortSignal) =>
  call<{ path: string; entries: { name: string; type: "file" | "dir"; size: number }[] }>(cfg, "/fs/list", { path }, signal);

/* ---------------- dev servers and other long-running processes ---------------- */

export interface ProcInfo {
  id: string;
  name: string;
  command: string;
  cwd: string;
  status: "running" | "exited" | "failed" | "stopped";
  /** the address it printed, e.g. http://localhost:5173 */
  url: string | null;
  exitCode: number | null;
  startedAt: number;
  endedAt: number | null;
  /** log lines that look like errors */
  errors: number;
  /** log lines so far */
  lines: number;
}

export interface ProcLine {
  n: number;
  s: "out" | "err";
  /** looks like an error */
  e: boolean;
  t: string;
}

export const procList = (cfg: BridgeConfig) => call<{ processes: ProcInfo[] }>(cfg, "/proc/list", undefined, undefined, 5000).then((r) => r.processes ?? []);
export const procStart = (cfg: BridgeConfig, p: { command: string; cwd?: string; name?: string }) => call<ProcInfo>(cfg, "/proc/start", p, undefined, 10_000);
export const procLogs = (cfg: BridgeConfig, id: string, since = 0) => call<{ process: ProcInfo; lines: ProcLine[]; next: number }>(cfg, "/proc/logs", { id, since }, undefined, 8000);
export const procStop = (cfg: BridgeConfig, id: string) => call<{ ok: boolean }>(cfg, "/proc/stop", { id }, undefined, 8000);
export const procRemove = (cfg: BridgeConfig, id: string) => call<{ ok: boolean }>(cfg, "/proc/remove", { id }, undefined, 8000);

/* ---------------- terminal ---------------- */

export interface TermShells {
  shells: { id: string; name: string }[];
  home: string;
  cwd: string;
}
export interface TermOutput {
  text: string;
  /** where the next read begins */
  next: number;
  status: "running" | "done" | "failed" | "stopped";
  exitCode: number | null;
  endedAt: number | null;
  /** the folder it ended in */
  cwd: string;
  url: string | null;
}

export const termShells = (cfg: BridgeConfig) => call<TermShells>(cfg, "/term/shells", undefined, undefined, 5000);
/** no id: the command only changed the folder */
export const termStart = (cfg: BridgeConfig, p: { command: string; cwd?: string; shell?: string }) => call<{ id: string | null; cwd: string }>(cfg, "/term/start", p, undefined, 10_000);
/** waits a moment when there is nothing new */
export const termRead = (cfg: BridgeConfig, id: string, since: number) => call<TermOutput>(cfg, "/term/read", { id, since }, undefined, 10_000);
export const termInput = (cfg: BridgeConfig, id: string, text: string) => call<{ ok: boolean }>(cfg, "/term/input", { id, text }, undefined, 5000);
export const termStop = (cfg: BridgeConfig, id: string) => call<{ ok: boolean }>(cfg, "/term/stop", { id }, undefined, 8000);

const serverSpec = (s: LocalMcpConfig) => ({ id: s.id, command: s.command, args: s.args });

export async function bridgeMcpTools(cfg: BridgeConfig, server: LocalMcpConfig, signal?: AbortSignal): Promise<McpToolInfo[]> {
  const r = await call<{ tools: McpToolInfo[] }>(cfg, "/mcp/tools", { server: serverSpec(server) }, signal, 45_000);
  return (r.tools ?? []).filter((t) => t && typeof t.name === "string");
}

export async function bridgeMcpCall(cfg: BridgeConfig, server: LocalMcpConfig, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpContent> {
  const r = await call<{ result: unknown }>(cfg, "/mcp/call", { server: serverSpec(server), tool, arguments: args }, signal, 120_000);
  return mcpContent(r.result);
}

/* ---------------- SparkBuddy daemon + Telegram remote control ---------------- */

export interface RemoteConfig {
  /** relay status + approvals through the bridge's Telegram bot */
  enabled: boolean;
  telegramToken: string;
  /** the only chat the bot listens to and writes to */
  telegramChatId: string;
}

export const DEFAULT_REMOTE: RemoteConfig = { enabled: false, telegramToken: "", telegramChatId: "" };

export interface BuddySnapshot {
  id: string;
  name: string;
  icon: string;
  status: string;
  intervalMs: number;
  nextRunAt?: number;
  lastRunAt?: number;
  paused: boolean;
}

export interface InboxItem {
  id: string;
  buddyId: string;
  text: string;
  source: "schedule" | "telegram";
  at: number;
}

/** push buddy schedules + remote settings to the daemon (it persists them on disk) */
export const bridgeSyncBuddies = (cfg: BridgeConfig, buddies: BuddySnapshot[], remote: RemoteConfig) =>
  call<{ ok: boolean; telegram?: { state: string; bot?: string; error?: string } }>(cfg, "/buddies/sync", { buddies, remote }, undefined, 8000);

/** queued work (Telegram tasks, schedules that came due while Spark was closed); taken = removed */
export const bridgeTakeInbox = (cfg: BridgeConfig) => call<{ items: InboxItem[] }>(cfg, "/buddies/inbox", {}, undefined, 8000);

export const bridgeTelegramNotify = (cfg: BridgeConfig, text: string) => call<{ ok: boolean }>(cfg, "/telegram/notify", { text }, undefined, 15_000);

export const bridgeTelegramTest = (cfg: BridgeConfig, remote: RemoteConfig) => call<{ ok: boolean; bot?: string; error?: string }>(cfg, "/telegram/test", { remote }, undefined, 20_000);

/** post an Allow once / Deny request to Telegram */
export const bridgeTelegramAsk = (cfg: BridgeConfig, id: string, title: string, detail: string) =>
  call<{ ok: boolean }>(cfg, "/telegram/approval", { id, title, detail }, undefined, 15_000);

/** the phone's answer, once tapped (null while waiting) */
export const bridgeTelegramDecision = (cfg: BridgeConfig, id: string) => call<{ decision: "once" | "deny" | null }>(cfg, "/telegram/decision", { id }, undefined, 8000);

/** tell the phone a request was answered in the app (removes the buttons) */
export const bridgeTelegramResolve = (cfg: BridgeConfig, id: string, decision: string) => call<{ ok: boolean }>(cfg, "/telegram/resolve", { id, decision }, undefined, 8000);
