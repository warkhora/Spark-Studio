/* ============================================================
   spark-bridge engine — terminal, files, stdio MCP servers and the
   SparkBuddy daemon (schedules + Telegram), without any transport.

   Two hosts use it:
   • index.js        the CLI: serves it on 127.0.0.1 with a pairing token
   • electron/main   the desktop app: calls handle() over IPC, so nothing
                     listens on a port at all
   ============================================================ */

import { spawn, execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { follow, runningChildren, terminalRoutes } from "./terminal.js";

export const VERSION = "1.3.0";
export const MAX_BODY = 10 * 1024 * 1024;
const MAX_OUTPUT = 200_000;
const MAX_READ = 1_000_000;

let ROOT = process.cwd();
let HOST = "cli";
let STATE_DIR = path.join(os.homedir(), ".spark-bridge");
let STATE_FILE = path.join(STATE_DIR, "state.json");

/** set the default working directory, where state is kept, and who is hosting the engine */
export function configure({ root, stateDir, host } = {}) {
  if (root) ROOT = path.resolve(root);
  if (stateDir) {
    STATE_DIR = stateDir;
    STATE_FILE = path.join(stateDir, "state.json");
  }
  if (host) HOST = host;
  return { root: ROOT, stateFile: STATE_FILE };
}

/* ---------------- helpers ---------------- */

const resolvePath = (p, base = ROOT) => {
  if (typeof p !== "string" || !p.trim()) throw Object.assign(new Error("path is required"), { status: 400 });
  const expanded = p.trim().replace(/^~(?=$|[\\/])/, os.homedir());
  return path.resolve(base, expanded);
};

function killTree(child) {
  if (!child.pid) return;
  if (process.platform === "win32") execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], () => {});
  else {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }
}

function capped() {
  let text = "";
  let dropped = 0;
  return {
    add(chunk) {
      const s = chunk.toString("utf8");
      if (text.length < MAX_OUTPUT) text += s.slice(0, MAX_OUTPUT - text.length);
      dropped += Math.max(0, s.length - Math.max(0, MAX_OUTPUT - text.length));
    },
    get value() {
      return dropped ? `${text}\n… [${dropped} more characters truncated]` : text;
    },
  };
}

/* ---------------- terminal ---------------- */

const commands = new Map(); // id → child (so Stop in Spark Studio also stops the command)

function runCommand({ command, cwd, timeoutMs, id }) {
  if (typeof command !== "string" || !command.trim()) throw Object.assign(new Error("command is required"), { status: 400 });
  const dir = cwd ? resolvePath(cwd) : ROOT;
  const limit = Math.min(600_000, Math.max(1000, Number(timeoutMs) || 120_000));
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(command, { cwd: dir, shell: true, env: process.env, detached: process.platform !== "win32", windowsHide: true });
    const key = typeof id === "string" && id ? id : rid();
    commands.set(key, child);
    const out = capped();
    const err = capped();
    const live = follow(key, dir);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, limit);
    child.stdout.on("data", (c) => (out.add(c), live.add(c, "out")));
    child.stderr.on("data", (c) => (err.add(c), live.add(c, "err")));
    child.on("error", (e) => (err.add(Buffer.from(String(e.message))), live.add(`${e.message}\n`)));
    child.on("close", (code) => {
      clearTimeout(timer);
      live.stopping = child.cancelled;
      live.end(code);
      commands.delete(key);
      resolve({ exitCode: code, stdout: out.value, stderr: err.value, timedOut, durationMs: Date.now() - started, cwd: dir });
    });
  });
}

/* ---------------- long-running processes (dev servers, watchers) ---------------- */

const MAX_PROCS = 12;
const MAX_LINES = 1500;
const procs = new Map(); // id → process record

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g;
const SERVER_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):\d{2,5}/i;

const procInfo = (p) => ({ id: p.id, name: p.name, command: p.command, cwd: p.cwd, status: p.status, url: p.url, exitCode: p.exitCode, startedAt: p.startedAt, endedAt: p.endedAt, errors: p.errors, lines: p.next });

function startProcess({ command, cwd, name }) {
  if (typeof command !== "string" || !command.trim()) throw Object.assign(new Error("command is required"), { status: 400 });
  // finished ones make room first
  for (const p of procs.values()) if (procs.size >= MAX_PROCS && p.status !== "running") procs.delete(p.id);
  if (procs.size >= MAX_PROCS) throw Object.assign(new Error(`${MAX_PROCS} processes are already running. Stop one first.`), { status: 400 });
  const dir = cwd ? resolvePath(cwd) : ROOT;
  const child = spawn(command, { cwd: dir, shell: true, env: { ...process.env, BROWSER: "none", FORCE_COLOR: "0", NO_COLOR: "1" }, detached: process.platform !== "win32", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const p = { id: rid(), name: String(name || command).slice(0, 80), command, cwd: dir, status: "running", url: null, exitCode: null, startedAt: Date.now(), endedAt: null, errors: 0, log: [], next: 0, child };
  procs.set(p.id, p);
  const line = (stream, text) => {
    const t = text.replace(ANSI, "").replace(/\r/g, "").slice(0, 2000);
    if (!t.trim()) return;
    if (!p.url) {
      const m = SERVER_URL.exec(t);
      if (m) p.url = m[0].replace(/0\.0\.0\.0|\[::\]/, "localhost");
    }
    const error = /\b(error|exception|failed|EADDRINUSE)\b/i.test(t) && !/\b0 errors?\b/i.test(t);
    if (error) p.errors++;
    p.log.push({ n: p.next++, s: stream, e: error, t });
    if (p.log.length > MAX_LINES) p.log.splice(0, p.log.length - MAX_LINES);
  };
  const reader = (stream) => {
    let buf = "";
    return (chunk) => {
      buf += chunk.toString("utf8");
      const parts = buf.split("\n");
      buf = parts.pop().slice(-4000);
      for (const x of parts) line(stream, x);
      // prompts and banners without a newline still show up
      clearTimeout(p.tail);
      if (buf) p.tail = setTimeout(() => ((x) => ((buf = ""), line(stream, x)))(buf), 400);
    };
  };
  child.stdout.on("data", reader("out"));
  child.stderr.on("data", reader("err"));
  const end = (code) => {
    if (p.status !== "running") return;
    p.status = p.stopping ? "stopped" : code === 0 ? "exited" : "failed";
    p.exitCode = code;
    p.endedAt = Date.now();
  };
  child.on("error", (e) => {
    line("err", e.message);
    end(-1);
  });
  child.on("close", end);
  return procInfo(p);
}

const getProc = (id) => {
  const p = procs.get(String(id ?? ""));
  if (!p) throw Object.assign(new Error("no such process"), { status: 404 });
  return p;
};

const procRoutes = {
  "GET /proc/list": async () => ({ processes: [...procs.values()].map(procInfo).reverse() }),
  "POST /proc/start": async (b) => startProcess(b),
  "POST /proc/logs": async (b) => {
    const p = getProc(b.id);
    const since = Number(b.since) || 0;
    return { process: procInfo(p), lines: p.log.filter((l) => l.n >= since).slice(-600), next: p.next };
  },
  "POST /proc/stop": async (b) => {
    const p = getProc(b.id);
    if (p.status === "running") {
      p.stopping = true;
      killTree(p.child);
    }
    return { ok: true };
  },
  "POST /proc/remove": async (b) => {
    const p = getProc(b.id);
    if (p.status === "running") throw Object.assign(new Error("stop it first"), { status: 400 });
    procs.delete(p.id);
    return { ok: true };
  },
};

/* ---------------- local stdio MCP servers ---------------- */

const mcpServers = new Map(); // id → { key, child, pending, seq, buf, ready }

function startMcp(spec) {
  const key = `${spec.command} ${spec.args ?? ""}`.trim();
  const existing = mcpServers.get(spec.id);
  if (existing && existing.key === key && !existing.dead) return existing;
  if (existing) killTree(existing.child);

  const child = spawn(key, { cwd: ROOT, shell: true, env: process.env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  const s = { key, child, pending: new Map(), seq: 1, buf: "", dead: false, stderr: capped() };
  child.stdout.on("data", (chunk) => {
    s.buf += chunk.toString("utf8");
    let nl;
    while ((nl = s.buf.indexOf("\n")) >= 0) {
      const line = s.buf.slice(0, nl).trim();
      s.buf = s.buf.slice(nl + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        const p = msg.id !== undefined && s.pending.get(msg.id);
        if (p) {
          s.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(`MCP error ${msg.error.code}: ${msg.error.message}`));
          else p.resolve(msg.result);
        }
      } catch {
        /* non-JSON log line on stdout — ignore */
      }
    }
  });
  child.stderr.on("data", (c) => s.stderr.add(c));
  const fail = (why) => {
    s.dead = true;
    for (const p of s.pending.values()) p.reject(new Error(`${why}${s.stderr.value ? `\n${s.stderr.value.slice(-1500)}` : ""}`));
    s.pending.clear();
  };
  child.on("error", (e) => fail(`could not start "${key}": ${e.message}`));
  child.on("exit", (code) => fail(`MCP server "${key}" exited (code ${code})`));
  s.request = (method, params, ms = 60_000) =>
    new Promise((resolve, reject) => {
      if (s.dead) return reject(new Error(`MCP server "${key}" is not running`));
      const id = s.seq++;
      const timer = setTimeout(() => {
        s.pending.delete(id);
        reject(new Error(`MCP server "${key}" timed out on ${method}`));
      }, ms);
      s.pending.set(id, {
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) })}\n`);
    });
  s.ready = s
    .request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "spark-bridge", version: VERSION } }, 45_000)
    .then(() => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`));
  mcpServers.set(spec.id, s);
  return s;
}

function checkSpec(spec) {
  if (!spec || typeof spec.id !== "string" || typeof spec.command !== "string" || !spec.command.trim())
    throw Object.assign(new Error("server {id, command, args} is required"), { status: 400 });
  return spec;
}


/* ---------------- SparkBuddy daemon: schedules, inbox, Telegram ---------------- */

const TG_API = "https://api.telegram.org";

/** persisted: { buddies: [...], remote: {...}, inbox: [...], lastBuddyId, tgOffset } */
let state = { buddies: [], remote: { enabled: false, telegramToken: "", telegramChatId: "" }, inbox: [], lastBuddyId: null, tgOffset: 0 };
let lastBrowserSync = 0;
let saveTimer = null;
const approvals = new Map(); // id → { messageId, decision, title }
const tg = { state: "off", bot: "", error: "", running: false, abort: null, token: "" };

async function loadState() {
  try {
    const raw = JSON.parse(await readFile(STATE_FILE, "utf8"));
    state = { ...state, ...raw, inbox: Array.isArray(raw.inbox) ? raw.inbox : [], buddies: Array.isArray(raw.buddies) ? raw.buddies : [] };
  } catch {
    /* first start */
  }
}
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await mkdir(STATE_DIR, { recursive: true });
      const tmp = `${STATE_FILE}.tmp`;
      await writeFile(tmp, JSON.stringify(state, null, 2), { encoding: "utf8", mode: 0o600 });
      await rename(tmp, STATE_FILE);
    } catch (e) {
      console.error(`[spark-bridge] couldn't save state: ${e.message}`);
    }
  }, 250);
}

const rid = () => randomBytes(6).toString("hex");
const browserAlive = () => Date.now() - lastBrowserSync < 90_000;

function enqueue(buddyId, text, source) {
  // one pending scheduled run per buddy is enough
  if (source === "schedule" && state.inbox.some((i) => i.buddyId === buddyId && i.source === "schedule")) return null;
  const item = { id: rid(), buddyId, text: String(text ?? "").slice(0, 4000), source, at: Date.now() };
  state.inbox.push(item);
  state.inbox = state.inbox.slice(-200);
  saveState();
  return item;
}

/** schedules keep ticking while Spark Studio is closed: due runs wait in the inbox */
function scheduleTick() {
  if (browserAlive()) return; // an open Spark tab runs its own schedules
  const now = Date.now();
  let changed = false;
  for (const b of state.buddies) {
    if (!b.intervalMs || b.paused) continue;
    if (!b.nextRunAt) {
      b.nextRunAt = now + b.intervalMs;
      changed = true;
      continue;
    }
    if (b.nextRunAt <= now) {
      const queued = enqueue(b.id, "", "schedule");
      b.nextRunAt = now + b.intervalMs;
      changed = true;
      if (queued) {
        console.log(`[spark-bridge] queued scheduled run for ${b.name}`);
        void tgSend(`⏰ ${b.icon ?? "🤖"} ${b.name}: a scheduled run is due. It will run as soon as Spark Studio is open.`);
      }
    }
  }
  if (changed) saveState();
}

/* ---- Telegram ---- */

async function tgCall(method, body, token = state.remote.telegramToken, signal) {
  if (!token) throw new Error("no Telegram bot token");
  const res = await fetch(`${TG_API}/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
    signal,
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(data.description || `Telegram ${method} failed (${res.status})`);
  return data.result;
}

const tgReady = () => state.remote.enabled && state.remote.telegramToken && state.remote.telegramChatId;

async function tgSend(text, extra = {}) {
  if (!tgReady()) return null;
  try {
    return await tgCall("sendMessage", { chat_id: state.remote.telegramChatId, text: String(text).slice(0, 4000), disable_web_page_preview: true, ...extra });
  } catch (e) {
    console.error(`[spark-bridge] Telegram: ${e.message}`);
    return null;
  }
}

const STATUS_TEXT = { running: "running", waiting: "waiting for approval", scheduled: "scheduled", paused: "paused", idle: "idle" };

function findBuddy(q) {
  const n = q.trim().toLowerCase();
  if (!n) return null;
  return state.buddies.find((b) => b.name.toLowerCase() === n) ?? state.buddies.find((b) => n.startsWith(b.name.toLowerCase())) ?? null;
}

async function handleTelegramText(text) {
  const t = text.trim();
  if (/^\/(start|help)\b/i.test(t)) {
    return tgSend(
      "⚡ Spark Studio remote control\n\n/list — your SparkBuddies\n/run <buddy name> <task> — give a buddy a task\nAny other text goes to the buddy you used last.\n\nPermission requests arrive here with Allow once / Deny buttons."
    );
  }
  if (/^\/(list|status)\b/i.test(t)) {
    if (!state.buddies.length) return tgSend("No SparkBuddies yet — create one in Spark Studio.");
    return tgSend(
      `${browserAlive() ? "🟢 Spark Studio is open" : "⚪ Spark Studio is closed — tasks will wait on your PC"}\n\n${state.buddies
        .map((b) => `${b.icon ?? "🤖"} ${b.name} — ${b.paused ? "paused" : STATUS_TEXT[b.status] ?? b.status ?? "idle"}`)
        .join("\n")}`
    );
  }
  let buddy = null;
  let task = t;
  const run = /^\/run\s+([\s\S]+)$/i.exec(t);
  if (run) {
    buddy = findBuddy(run[1]);
    if (!buddy) return tgSend(`I don't know which buddy you mean. Try /list.`);
    task = run[1].slice(buddy.name.length).replace(/^[\s:—-]+/, "");
  } else {
    buddy = state.buddies.find((b) => b.id === state.lastBuddyId) ?? state.buddies[0] ?? null;
  }
  if (!buddy) return tgSend("No SparkBuddies yet — create one in Spark Studio first.");
  if (buddy.paused) return tgSend(`${buddy.icon ?? "🤖"} ${buddy.name} is paused. Resume it in Spark Studio first.`);
  if (!task.trim()) return tgSend(`What should ${buddy.name} do? e.g. /run ${buddy.name} check my unread mail`);
  enqueue(buddy.id, task, "telegram");
  state.lastBuddyId = buddy.id;
  saveState();
  return tgSend(`📥 Queued for ${buddy.icon ?? "🤖"} ${buddy.name}.${browserAlive() ? " Starting shortly." : " It will start when Spark Studio is open."}`);
}

async function handleCallback(cb) {
  const m = /^perm:([\w-]+):(once|deny)$/.exec(cb.data ?? "");
  const a = m && approvals.get(m[1]);
  if (!a) {
    await tgCall("answerCallbackQuery", { callback_query_id: cb.id, text: "This request is no longer pending." }).catch(() => {});
    return;
  }
  if (!a.decision) a.decision = m[2];
  await tgCall("answerCallbackQuery", { callback_query_id: cb.id, text: a.decision === "once" ? "Allowed once" : "Denied" }).catch(() => {});
  await tgCall("editMessageText", {
    chat_id: state.remote.telegramChatId,
    message_id: a.messageId,
    text: `${a.text}\n\n${a.decision === "once" ? "✅ Allowed once" : "⛔ Denied"} (from your phone)`,
  }).catch(() => {});
}

async function pollTelegram() {
  if (tg.running) return;
  tg.running = true;
  while (tgReady()) {
    const token = state.remote.telegramToken;
    try {
      if (tg.token !== token) {
        const me = await tgCall("getMe", {}, token);
        tg.bot = me.username;
        tg.token = token;
        tg.state = "online";
        tg.error = "";
        console.log(`[spark-bridge] Telegram remote control on as @${me.username}`);
      }
      tg.abort = new AbortController();
      const updates = await tgCall("getUpdates", { offset: state.tgOffset, timeout: 25, allowed_updates: ["message", "callback_query"] }, token, tg.abort.signal);
      for (const u of updates) {
        state.tgOffset = u.update_id + 1;
        const chat = String(u.message?.chat?.id ?? u.callback_query?.message?.chat?.id ?? "");
        // only the configured chat may control this machine
        if (chat !== String(state.remote.telegramChatId)) continue;
        if (u.callback_query) await handleCallback(u.callback_query);
        else if (typeof u.message?.text === "string") await handleTelegramText(u.message.text);
      }
      if (updates.length) saveState();
    } catch (e) {
      if (!tgReady()) break;
      tg.state = "error";
      tg.error = e.message;
      if (tg.token !== token) tg.token = "";
      await new Promise((r) => setTimeout(r, 8000));
    }
  }
  tg.state = "off";
  tg.token = "";
  tg.running = false;
}

function applyRemote(remote) {
  if (!remote || typeof remote !== "object") return;
  const next = {
    enabled: !!remote.enabled,
    telegramToken: String(remote.telegramToken ?? "").trim(),
    telegramChatId: String(remote.telegramChatId ?? "").trim(),
  };
  const changed = JSON.stringify(next) !== JSON.stringify(state.remote);
  state.remote = next;
  if (changed) {
    tg.abort?.abort();
    tg.token = "";
    saveState();
  }
  if (tgReady()) void pollTelegram();
}

const buddyRoutes = {
  "POST /buddies/sync": async (b) => {
    lastBrowserSync = Date.now();
    if (Array.isArray(b.buddies)) {
      state.buddies = b.buddies.slice(0, 100).map((x) => ({
        id: String(x.id),
        name: String(x.name ?? "SparkBuddy").slice(0, 60),
        icon: String(x.icon ?? "🤖").slice(0, 8),
        status: String(x.status ?? "idle"),
        intervalMs: Math.max(0, Number(x.intervalMs) || 0),
        nextRunAt: Number(x.nextRunAt) || undefined,
        lastRunAt: Number(x.lastRunAt) || undefined,
        paused: !!x.paused,
      }));
      const ids = new Set(state.buddies.map((x) => x.id));
      state.inbox = state.inbox.filter((i) => ids.has(i.buddyId));
      saveState();
    }
    applyRemote(b.remote);
    return { ok: true, queued: state.inbox.length, telegram: { state: tg.state, bot: tg.bot, error: tg.error } };
  },
  "POST /buddies/inbox": async () => {
    lastBrowserSync = Date.now();
    const items = state.inbox;
    state.inbox = [];
    if (items.length) saveState();
    return { items };
  },
  "POST /telegram/notify": async (b) => {
    const r = await tgSend(String(b.text ?? ""));
    return { ok: !!r };
  },
  "POST /telegram/test": async (b) => {
    // a test uses the token/chat as typed, without changing what's saved
    const token = String(b.remote?.telegramToken ?? state.remote.telegramToken).trim();
    const chat = String(b.remote?.telegramChatId ?? state.remote.telegramChatId).trim();
    try {
      const me = await tgCall("getMe", {}, token);
      await tgCall("sendMessage", { chat_id: chat, text: "⚡ Spark Studio remote control is connected. Send /list to see your SparkBuddies." }, token);
      return { ok: true, bot: me.username };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },
  "POST /telegram/approval": async (b) => {
    const id = String(b.id ?? "");
    if (!/^[\w-]{4,64}$/.test(id)) throw Object.assign(new Error("bad id"), { status: 400 });
    const text = `🔐 Permission needed\n${String(b.title ?? "").slice(0, 300)}\n\n${String(b.detail ?? "").slice(0, 1500)}`;
    const msg = await tgSend(text, {
      reply_markup: { inline_keyboard: [[{ text: "✅ Allow once", callback_data: `perm:${id}:once` }, { text: "⛔ Deny", callback_data: `perm:${id}:deny` }]] },
    });
    if (msg) approvals.set(id, { messageId: msg.message_id, decision: null, text });
    return { ok: !!msg };
  },
  "POST /telegram/decision": async (b) => {
    const a = approvals.get(String(b.id ?? ""));
    const decision = a?.decision ?? null;
    if (decision) approvals.delete(String(b.id));
    return { decision };
  },
  "POST /telegram/resolve": async (b) => {
    const id = String(b.id ?? "");
    const a = approvals.get(id);
    if (a && !a.decision) {
      approvals.delete(id);
      const label = b.decision === "deny" ? "⛔ Denied" : "✅ Allowed";
      await tgCall("editMessageText", { chat_id: state.remote.telegramChatId, message_id: a.messageId, text: `${a.text}\n\n${label} (in Spark Studio)` }).catch(() => {});
    }
    return { ok: true };
  },
};

/* ---------------- routes ---------------- */

export const routes = {
  "GET /info": async () => ({ name: "spark-bridge", version: VERSION, platform: `${os.platform()} ${os.arch()}`, cwd: ROOT, node: process.version, host: HOST }),
  "POST /exec": (b) => runCommand(b),
  "POST /exec/cancel": async (b) => {
    const child = commands.get(String(b.id ?? ""));
    if (child) {
      child.cancelled = true;
      killTree(child);
    }
    return { ok: !!child };
  },
  "POST /fs/read": async (b) => {
    const p = resolvePath(b.path);
    const st = await stat(p);
    if (st.isDirectory()) throw Object.assign(new Error(`${p} is a directory — use list`), { status: 400 });
    const buf = await readFile(p);
    const truncated = buf.length > MAX_READ;
    return { path: p, size: st.size, truncated, content: buf.subarray(0, MAX_READ).toString("utf8") };
  },
  "POST /fs/write": async (b) => {
    const p = resolvePath(b.path);
    if (typeof b.content !== "string") throw Object.assign(new Error("content must be a string"), { status: 400 });
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, b.content, "utf8");
    return { path: p, bytes: Buffer.byteLength(b.content) };
  },
  "POST /fs/list": async (b) => {
    const p = resolvePath(b.path || ".");
    const items = await readdir(p, { withFileTypes: true });
    const entries = await Promise.all(
      items.slice(0, 2000).map(async (d) => {
        let size = 0;
        if (d.isFile()) size = (await stat(path.join(p, d.name)).catch(() => ({ size: 0 }))).size;
        return { name: d.name, type: d.isDirectory() ? "dir" : "file", size };
      })
    );
    return { path: p, entries: entries.sort((a, b2) => (a.type === b2.type ? a.name.localeCompare(b2.name) : a.type === "dir" ? -1 : 1)) };
  },
  "POST /mcp/tools": async (b) => {
    const s = startMcp(checkSpec(b.server));
    await s.ready;
    const tools = [];
    let cursor;
    for (let page = 0; page < 10; page++) {
      const r = await s.request("tools/list", cursor ? { cursor } : {});
      tools.push(...(r?.tools ?? []));
      cursor = r?.nextCursor;
      if (!cursor) break;
    }
    return { tools };
  },
  "POST /mcp/call": async (b) => {
    const s = startMcp(checkSpec(b.server));
    await s.ready;
    return { result: await s.request("tools/call", { name: String(b.tool ?? ""), arguments: b.arguments ?? {} }, 120_000) };
  },
  ...procRoutes,
  ...terminalRoutes({ root: () => ROOT, resolvePath, killTree }),
  ...buddyRoutes,
};

/* ---------------- lifecycle ---------------- */

let ticker = null;

export async function start() {
  await loadState();
  ticker ??= setInterval(scheduleTick, 30_000);
  ticker.unref?.();
  if (tgReady()) void pollTelegram();
}

export function stop() {
  clearInterval(ticker);
  ticker = null;
  state.remote = { ...state.remote, enabled: false }; // in memory only: ends the Telegram loop
  clearTimeout(saveTimer);
  tg.abort?.abort();
  for (const s of mcpServers.values()) killTree(s.child);
  for (const c of commands.values()) killTree(c);
  for (const c of runningChildren()) killTree(c);
  for (const p of procs.values()) if (p.status === "running") killTree(p.child);
}

/** run one route, e.g. handle("POST /fs/read", { path }) */
export async function handle(route, body = {}) {
  const fn = Object.hasOwn(routes, route) ? routes[route] : null;
  if (!fn) throw Object.assign(new Error(`unknown route ${route}`), { status: 404 });
  return fn(body ?? {});
}

export const errorText = (e) => (e.code === "ENOENT" ? `not found: ${e.path ?? ""}` : e.message);
