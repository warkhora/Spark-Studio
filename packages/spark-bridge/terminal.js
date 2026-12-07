/* The terminal: commands whose output is read while they run, typed answers, and a folder
   that stays where `cd` left it. Commands an agent runs (POST /exec) can be followed too. */

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";

const KEEP = 400_000; // characters of output per command
const MAX_RUNNING = 12;
const WIN = process.platform === "win32";
const SERVER_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):\d{2,5}/i;

const runs = new Map(); // id → run
const bad = (text) => Object.assign(new Error(text), { status: 400 });

/* ---------------- output being followed ---------------- */

/** a run whose output can be read with /term/read; returns what feeds it */
export function follow(id, cwd) {
  const r = { id, cwd, text: "", from: 0, status: "running", exitCode: null, endedAt: null, url: null, child: null, waiting: new Set() };
  // what was read to the end long ago makes room
  for (const old of runs.values()) if (runs.size > 60 && old.status !== "running") runs.delete(old.id);
  runs.set(id, r);
  const wake = () => {
    for (const w of r.waiting) w();
    r.waiting.clear();
  };
  const decoders = { out: new StringDecoder("utf8"), err: new StringDecoder("utf8") };
  r.add = (chunk, stream = "out") => {
    const t = typeof chunk === "string" ? chunk : decoders[stream].write(chunk);
    if (!t) return;
    if (!r.url) r.url = SERVER_URL.exec(t)?.[0].replace(/0\.0\.0\.0|\[::\]/, "localhost") ?? null;
    r.text += t;
    if (r.text.length > KEEP) {
      const cut = r.text.length - KEEP;
      r.text = r.text.slice(cut);
      r.from += cut;
    }
    wake();
  };
  r.end = (code) => {
    if (r.status !== "running") return;
    r.status = r.stopping ? "stopped" : code === 0 ? "done" : "failed";
    r.exitCode = code;
    r.endedAt = Date.now();
    wake();
  };
  return r;
}

const get = (id) => {
  const r = runs.get(String(id ?? ""));
  if (!r) throw Object.assign(new Error("that command is gone"), { status: 404 });
  return r;
};

/* ---------------- shells ---------------- */

const GIT_BASH = WIN ? [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs")].filter(Boolean).map((d) => path.join(d, "Git", "bin", "bash.exe")).find((p) => existsSync(p)) : null;
const PWSH = WIN && process.env.ProgramFiles ? [7, 8].map((v) => path.join(process.env.ProgramFiles, "PowerShell", String(v), "pwsh.exe")).find((p) => existsSync(p)) : null;

const shells = () =>
  WIN
    ? [{ id: "powershell", name: "PowerShell" }, { id: "cmd", name: "Command Prompt" }, ...(GIT_BASH ? [{ id: "bash", name: "Git Bash" }] : [])]
    : [{ id: "sh", name: path.basename(process.env.SHELL || "sh") }];

/** program and arguments that run one command and leave the folder it ended in at `note` */
function launch(shell, command) {
  // Windows' own PowerShell doesn't know && and ||
  if (WIN && (shell === "cmd" || (shell !== "bash" && !PWSH && /&&|[|][|]/.test(command)))) return { file: process.env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", `"${command}"`], verbatim: true };
  if (WIN && shell !== "bash")
    return {
      file: PWSH ?? "powershell.exe",
      args: [
        "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
        "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $ProgressPreference='SilentlyContinue'; . ([scriptblock]::Create($env:SPARK_TERM_RUN)); if(-not $?){$__ok=$false}; [IO.File]::WriteAllText($env:SPARK_TERM_CWD,(Get-Location).ProviderPath); if($__ok -eq $false){ if($LASTEXITCODE){exit $LASTEXITCODE} else {exit 1} }",
      ],
      // text of its own, so error messages quote only that
      run: `${command}
$__ok=$?`,
    };
  const name = path.basename(process.env.SHELL || "");
  const file = WIN ? GIT_BASH : /^(bash|zsh)$/.test(name) ? process.env.SHELL : "/bin/sh";
  return { file, args: [...(/sh$/.test(file) && file !== "/bin/sh" && !WIN ? ["-l"] : []), "-c", `${command}\n__c=$?\n${WIN ? "pwd -W" : "pwd"} > "$SPARK_TERM_CWD"\nexit $__c`] };
}

/* ---------------- routes ---------------- */

export function terminalRoutes({ root, resolvePath, killTree }) {
  const dirOf = (cwd) => {
    const dir = cwd ? resolvePath(cwd) : root();
    if (!existsSync(dir) || !statSync(dir).isDirectory()) throw bad(`There is no folder ${dir}`);
    return dir;
  };
  return {
    "GET /term/shells": async () => ({ shells: shells(), home: os.homedir(), cwd: root() }),

    "POST /term/start": async (b) => {
      if (typeof b.command !== "string" || !b.command.trim()) throw bad("command is required");
      const command = b.command.trim();
      const cwd = dirOf(b.cwd);
      // going somewhere needs no program
      const cd = /^(?:cd|chdir)(?:\s+\/d)?(?:\s+("[^"]*"|'[^']*'|[^"'&|;<>$`%]+))?$/i.exec(command);
      if (cd) {
        const to = resolvePath((cd[1] ?? "~").trim().replace(/^["']|["']$/g, ""), cwd);
        if (!existsSync(to) || !statSync(to).isDirectory()) throw bad(`There is no folder ${to}`);
        return { id: null, cwd: to };
      }
      if ([...runs.values()].filter((r) => r.child && r.status === "running").length >= MAX_RUNNING) throw bad(`${MAX_RUNNING} commands are already running. Stop one first.`);
      const id = randomBytes(6).toString("hex");
      const note = path.join(os.tmpdir(), `spark-term-${id}`);
      const { file, args, verbatim, run } = launch(b.shell, command);
      const child = spawn(file, args, {
        cwd,
        windowsVerbatimArguments: !!verbatim,
        windowsHide: true,
        detached: !WIN,
        stdio: ["pipe", "pipe", "pipe"],
        env: {
          ...process.env,
          SPARK_TERM_CWD: note,
          ...(run ? { SPARK_TERM_RUN: run } : {}),
          TERM: "xterm-256color",
          FORCE_COLOR: "1",
          CLICOLOR_FORCE: "1",
          npm_config_color: "always",
          PYTHONUNBUFFERED: "1",
          PAGER: "cat",
          GIT_PAGER: "cat",
          GIT_CONFIG_COUNT: "2",
          GIT_CONFIG_KEY_0: "color.status",
          GIT_CONFIG_VALUE_0: "always",
          GIT_CONFIG_KEY_1: "color.diff",
          GIT_CONFIG_VALUE_1: "always",
        },
      });
      const r = follow(id, cwd);
      r.child = child;
      child.stdin.on("error", () => {});
      child.stdout.on("data", (c) => r.add(c, "out"));
      child.stderr.on("data", (c) => r.add(c, "err"));
      child.on("error", (e) => {
        r.add(`${e.message}\n`);
        r.end(-1);
      });
      child.on("close", (code) => {
        try {
          const to = readFileSync(note, "utf8").replace(/^\uFEFF/, "").trim();
          if (to && existsSync(to)) r.cwd = path.resolve(to);
        } catch {
          /* it ended before saying where */
        }
        rmSync(note, { force: true });
        r.end(code);
      });
      return { id, cwd };
    },

    /** output from character `since` on; waits a moment when there is nothing new */
    "POST /term/read": async (b) => {
      const r = get(b.id);
      const since = Math.max(0, Number(b.since) || 0);
      if (r.status === "running" && since >= r.from + r.text.length)
        await new Promise((ok) => {
          const t = setTimeout(done, 1500);
          function done() {
            clearTimeout(t);
            r.waiting.delete(done);
            // a burst of output arrives together
            setTimeout(ok, 25);
          }
          r.waiting.add(done);
        });
      const at = Math.max(since, r.from);
      return { text: r.text.slice(at - r.from), next: r.from + r.text.length, lost: at - since, status: r.status, exitCode: r.exitCode, endedAt: r.endedAt, cwd: r.cwd, url: r.url };
    },

    "POST /term/input": async (b) => {
      const r = get(b.id);
      if (!r.child || r.status !== "running") throw bad("It isn't running any more.");
      if (b.end) r.child.stdin.end();
      else r.child.stdin.write(String(b.text ?? ""));
      return { ok: true };
    },

    "POST /term/stop": async (b) => {
      const r = get(b.id);
      if (r.child && r.status === "running") {
        r.stopping = true;
        killTree(r.child);
      }
      return { ok: true };
    },
  };
}

export const runningChildren = () => [...runs.values()].filter((r) => r.child && r.status === "running").map((r) => r.child);
