/* spark: Spark Studio in the terminal.

     spark "build a landing page for a coffee shop"     do one thing
     spark                                              talk */

import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { EFFORT_LABEL, effortSupport, type Effort } from "@/core/effort";
import { formatUsd } from "@/core/pricing";
import { kindOf, formatModelDisplayName } from "@/core/providers";
import type { Mode } from "@/core/types";
import { countChanges, diffLines, diffText } from "@/core/workspace/diff";
import { suggest } from "@/core/workspace/mentions";
import { Config, loadHistory, NO_PROVIDER, saveHistory } from "./config";
import { openFolder, Session } from "./session";
import { update, updateNotice } from "./update";
import * as shared from "../../spark-bridge/sessions.js";
import { askKey, askLine, atKeyboard, bold, clean, cyan, diff, dim, green, interactive, interject, line, readAll, red, yellow } from "./term";

declare const __VERSION__: string;

const MODES: Record<Mode, string> = {
  code: "writes and edits files, runs commands",
  chat: "answers questions, changes nothing",
  cowork: "plans big tasks with you, then carries them out",
};
const isMode = (s: string): s is Mode => Object.hasOwn(MODES, s);
const isEffort = (s: string): s is Effort => Object.hasOwn(EFFORT_LABEL, s);

const HELP = `${bold("spark")}  Spark Studio in the terminal

  spark                              start a conversation in this folder
  spark "build a landing page"       do one thing, then exit
  git diff | spark "review this"     use what another program prints
  spark update                       get the newest version

  -m, --model <name>      model for this run, for example opus or anthropic:claude-opus-5-5
      --mode <mode>       code, chat or cowork
      --effort <level>    auto, low, medium, high…
  -C, --cwd <folder>      work in another folder
  -c, --continue          carry on with the last conversation in this folder
  -r, --resume            choose an earlier conversation, also one from the Spark Studio app
  -y, --yes               accept file edits without asking
      --allow-commands    run commands without asking (only where you trust the project)
      --worktrees         split big tasks between subagents, each in its own copy of the project
      --models            list the models you can use
      --status            show the current setup
  -v, --version
  -h, --help

In a conversation:
  @src/app.ts             send a file or folder along (Tab completes it)
  !npm test               run a command yourself; Spark sees what came out
  /btw <question>         ask something on the side
  /diff                   what Spark changed, file by file; put any of it back
  /undo  /redo            back to before your last message, files included, and forward again
  /rewind                 back to before any message
  /mode  /model  /effort  how Spark works
  /subagents  /worktrees  several agents at once, each in its own copy of the project
  /resume  /clear  /status  /help  /exit

Your own commands: what's in .spark/commands/review.md (or ~/.spark/commands) is sent when you type
/review. $ARGUMENTS in it stands for what you type after the name.
Ctrl+C stops what Spark is doing.`;

const COMMANDS = ["/diff", "/undo", "/redo", "/rewind", "/btw", "/resume", "/mode", "/model", "/effort", "/subagents", "/worktrees", "/status", "/clear", "/help", "/exit"];

const short = (p: string) => (p === os.homedir() || p.startsWith(os.homedir() + path.sep) ? `~${p.slice(os.homedir().length)}` : p);

function listModels(config: Config): void {
  if (!config.ready.length) return line(yellow(NO_PROVIDER));
  const all = config.models();
  let last = "";
  all.forEach((m, i) => {
    if (m.provider !== last) line(`\n${bold(clean(m.label))} ${dim(m.provider)}`);
    last = m.provider;
    const current = m.provider === config.provider && m.id === config.model;
    line(`  ${dim(String(i + 1).padStart(3))} ${current ? cyan(clean(m.id)) : clean(m.id)}${current ? dim("  (now)") : ""}`);
  });
}

async function showStatus(config: Config, session: Session): Promise<void> {
  const row = (k: string, v: string) => line(`  ${dim(k.padEnd(10))} ${v}`);
  line();
  row("Version", __VERSION__);
  row("Folder", short(session.folder.root));
  row("Provider", config.provider ? `${clean(config.label)} ${dim(config.ready.length > 1 ? `(${config.ready.length} set up)` : "")}` : yellow("none set up"));
  row("Model", clean(config.model) || "none");
  row("Mode", `${session.mode} ${dim(MODES[session.mode])}`);
  row("Effort", EFFORT_LABEL[session.effort]);
  row("Settings", `from ${config.where}`);
  if (session.usage.input) row("Used", `${session.usage.input.toLocaleString("en")} tokens in, ${session.usage.output.toLocaleString("en")} out${session.usage.cost ? `, ${formatUsd(session.usage.cost)}` : ""}`);
  for (const p of (await session.processes()).filter((x) => x.status === "running")) row("Running", `${clean(p.command)} ${p.url ? cyan(p.url) : ""}`);
  line();
}

function setModel(config: Config, wanted: string, keep: boolean): boolean {
  if (wanted === "default") {
    config.choose({ provider: undefined, model: undefined }, keep);
    line(`Using the model chosen in Spark Studio: ${bold(clean(config.model))}`);
    return true;
  }
  const m = config.find(wanted);
  if (typeof m === "string") {
    line(red(clean(m)));
    return false;
  }
  config.choose({ provider: m.provider, model: m.id }, keep);
  return true;
}

/* ---------------- conversations ---------------- */

const same = (a: string | null, b: string) => !!a && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

/** the end of a conversation, to remember where it was */
function recap(session: Session, messages = session.messages.slice(-4)): string {
  return messages
    .map((m) => {
      if (m.role === "user") return `${cyan("›")} ${clean(m.text ?? "").slice(0, 400)}`;
      const said = (m.blocks ?? []).flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();
      const files = (m.blocks ?? []).filter((b) => b.type === "file" && b.status === "synced").length;
      return [files ? dim(`  ${files} file${files === 1 ? "" : "s"} changed`) : "", clean(said).slice(-1200)].filter(Boolean).join("\n");
    })
    .filter(Boolean)
    .join("\n\n");
}

/** let the user pick one; false when they don't */
async function resume(session: Session): Promise<boolean> {
  const all = shared.list().filter((m) => m.id !== session.id).slice(0, 15);
  if (!all.length) return line(dim("There are no earlier conversations.")), false;
  all.forEach((m, i) => line(`  ${cyan(String(i + 1).padStart(2))} ${clean(m.title || "Untitled").slice(0, 60)}  ${dim([ago(m.updatedAt), m.source === "app" ? "Spark Studio" : "", m.cwd && !same(m.cwd, session.folder.root) ? short(m.cwd) : "", shared.working(m) ? "running now" : ""].filter(Boolean).join(", "))}`));
  const a = (await askLine(dim("\nNumber (Enter for none): ")))?.trim();
  const picked = a ? all[Number(a) - 1] : undefined;
  if (!picked) return false;
  return open(session, picked);
}

function open(session: Session, meta: shared.SharedMeta): boolean {
  if (shared.working(meta)) return line(yellow(`That conversation is running ${meta.by === "app" ? "in Spark Studio" : "in another terminal"} right now.`)), false;
  const s = shared.read(meta.id);
  if (!s) return line(red("That conversation can't be read.")), false;
  session.adopt(s);
  line(`\n${bold(clean(s.title || "Untitled"))} ${dim(short(session.folder.root))}\n`);
  const r = recap(session);
  if (r) line(r);
  return true;
}

/* ---------------- changes ---------------- */

const counts = (c: { before: string | null; after: string | null }) => {
  const n = countChanges(diffLines(c.before, c.after));
  return [n.added ? green(`+${n.added}`) : "", n.removed ? red(`-${n.removed}`) : "", c.before === null ? dim("new") : c.after === null ? dim("deleted") : ""].filter(Boolean).join(" ");
};

async function review(session: Session, arg: string): Promise<void> {
  for (;;) {
    const all = (await session.changes()).filter((c) => c.path.toLowerCase().includes(arg.toLowerCase()));
    if (!all.length) return line(dim(arg ? `Spark hasn't changed ${clean(arg)}.` : "Spark hasn't changed any files in this conversation."));
    const show = (c: (typeof all)[number]) => {
      line(`\n${bold(clean(c.path))} ${counts(c)}`);
      diff(diffText(c.before, c.after), 200);
    };
    const one = all.length === 1 ? all[0] : null;
    if (one) show(one);
    else all.forEach((c, i) => line(`  ${cyan(String(i + 1).padStart(2))} ${clean(c.path)} ${counts(c)}`));
    for (;;) {
      const a = (await askLine(dim(one ? "\nu puts it back, Enter leaves: " : "\nA number shows that file, u and a number puts it back, Enter leaves: ")))?.trim().toLowerCase();
      if (!a) return;
      const undo = a.startsWith("u");
      const picked = one ?? all[Number(a.replace(/\D/g, "")) - 1];
      if (!picked || (one && !undo)) line(dim("There's no such file."));
      else if (!undo) show(picked);
      else {
        line((await session.revert(picked.path)) ? `${green("✓")} ${clean(picked.path)} is back to how it was.` : red(`${clean(picked.path)} couldn't be put back.`));
        if (one) return;
        break;
      }
    }
  }
}

/** back to before a message; what it said is there to be changed */
async function back(session: Session, id: string, what: "both" | "files" | "chat"): Promise<string> {
  const r = await session.rewind(id, what);
  const n = r.done.length;
  if (n) line(`${green("✓")} ${n} file${n === 1 ? "" : "s"} put back: ${clean(r.done.slice(0, 6).join(", "))}${n > 6 ? "…" : ""}`);
  else if (what === "files") line(dim("No files to put back."));
  if (r.skipped.length) line(yellow(`! Left alone, changed since: ${clean(r.skipped.join(", "))}`));
  if (r.failed.length) line(red(`✗ Couldn't write ${clean(r.failed.join(", "))}`));
  if (what !== "files" && r.text === null) line(dim("That part of the conversation was compacted, so it stays."));
  line(dim("/redo takes this back."));
  return r.text ?? "";
}

async function rewind(session: Session): Promise<string> {
  const points = session.points().slice(0, 15);
  if (!points.length) return line(dim("There's nothing to go back to.")), "";
  points.forEach((p, i) => line(`  ${cyan(String(i + 1).padStart(2))} ${clean(p.text).replace(/\s+/g, " ").slice(0, 70)}${p.files ? dim(`  ${p.files} file${p.files === 1 ? "" : "s"}`) : ""}`));
  const a = (await askLine(dim("\nBack to before which one? (Enter for none): ")))?.trim();
  const p = a ? points[Number(a) - 1] : undefined;
  if (!p) return "";
  if (!p.files) return back(session, p.id, "chat");
  const k = await askKey(dim("  b both   c only the conversation   f only the files  "), "bcf");
  return k ? back(session, p.id, k === "b" ? "both" : k === "c" ? "chat" : "files") : "";
}

/** a /command typed in a conversation; "exit" ends it, false = not a command, an object = what
    the next prompt starts with */
async function command(input: string, config: Config, session: Session): Promise<boolean | "exit" | { type: string }> {
  if (/^!\s*\S/.test(input)) {
    await session.shell(input.trim().slice(1).trim());
    return true;
  }
  const [name, ...rest] = input.trim().split(/\s+/);
  const arg = rest.join(" ");
  switch (name) {
    case "/diff":
      await review(session, arg);
      return true;
    case "/undo": {
      const last = session.points()[0];
      if (!last) return line(dim("There's nothing to undo.")), true;
      return { type: await back(session, last.id, "both") };
    }
    case "/rewind":
      return { type: await rewind(session) };
    case "/redo": {
      const left = await session.redo();
      line(!left ? dim("There's nothing to redo.") : left.length ? yellow(`! Not redone, changed since: ${clean(left.join(", "))}`) : `${green("✓")} Redone.`);
      return true;
    }
    case "/btw":
      if (arg) await session.aside(arg);
      else line(dim("Ask something after it: /btw what does this function do?"));
      return true;
    case "/worktrees": {
      if (arg && arg !== "on" && arg !== "off") return line(red("Use /worktrees on or /worktrees off.")), true;
      session.worktrees = arg ? arg === "on" : !session.worktrees;
      config.choose({ worktrees: session.worktrees });
      line(session.worktrees ? `Worktrees on: every subagent works in its own copy of the project, merged when it's done.${session.subagents ? "" : dim(" Subagents are off: /subagents on")}` : "Worktrees off: subagents share your folder.");
      return true;
    }
    case "/exit":
    case "/quit":
      return "exit";
    case "/help":
      line(HELP);
      return true;
    case "/clear":
      session.clear();
      line(dim("New conversation."));
      return true;
    case "/resume":
      await resume(session);
      return true;
    case "/status":
      config.load();
      await showStatus(config, session);
      return true;
    case "/subagents": {
      if (arg && arg !== "on" && arg !== "off") return line(red("Use /subagents on or /subagents off.")), true;
      session.subagents = arg ? arg === "on" : !session.subagents;
      config.choose({ subagents: session.subagents });
      line(session.subagents ? "Subagents on: big tasks are split between several agents." : "Subagents off.");
      return true;
    }
    case "/mode": {
      if (!arg) for (const [m, what] of Object.entries(MODES)) line(`  ${m === session.mode ? cyan(m.padEnd(7)) : m.padEnd(7)} ${dim(what)}`);
      else if (!isMode(arg)) line(red(`Modes: ${Object.keys(MODES).join(", ")}`));
      else {
        session.mode = arg;
        config.choose({ mode: arg });
        line(`Mode: ${bold(arg)} ${dim(MODES[arg])}`);
      }
      return true;
    }
    case "/effort": {
      const support = effortSupport(kindOf(config.provider), config.model, config.cfg);
      const levels: Effort[] = ["auto", ...(support?.levels ?? [])];
      if (!arg) line(support ? `  ${levels.map((l) => (l === session.effort ? cyan(l) : l)).join("  ")}` : dim("This model has no effort setting."));
      else if (!isEffort(arg) || !levels.includes(arg)) line(red(`For this model: ${levels.join(", ")}`));
      else {
        session.effort = arg;
        config.choose({ effort: arg });
        line(`Effort: ${bold(EFFORT_LABEL[arg])}`);
      }
      return true;
    }
    case "/model": {
      config.load();
      let wanted = arg;
      if (!wanted) {
        listModels(config);
        if (!config.ready.length) return true;
        const a = (await askLine(dim("\nNumber or name (Enter keeps the current one): ")))?.trim();
        if (!a) return true;
        const n = /^\d+$/.test(a) ? config.models()[Number(a) - 1] : undefined;
        wanted = n ? `${n.provider}:${n.id}` : a;
      }
      if (setModel(config, wanted, true)) line(`Model: ${bold(clean(config.model))} ${dim(clean(config.label))}`);
      return true;
    }
  }
  if (!name.startsWith("/")) return false;
  // /skill-name
  if ((await session.skills()).some((s) => s.name === name.slice(1).toLowerCase())) return false;
  // a path such as /usr/local is something to talk about
  if (name.slice(1).includes("/")) return false;
  line(red(`Unknown command ${clean(name)}. ${COMMANDS.join("  ")}`));
  return true;
}

async function talk(config: Config, session: Session): Promise<void> {
  // a conversation picked up again already has its heading
  const fresh = !session.messages.length;
  if (fresh) line(`${bold("Spark")} ${dim(__VERSION__)}`);
  else line();
  line(dim(`${config.provider ? `${clean(config.label)}, ${formatModelDisplayName(config.model)}` : "No provider"}  ${session.mode} mode  ${short(session.folder.root)}`));
  if (!config.provider) line(`\n${yellow(NO_PROVIDER)}`);
  if (fresh) line(dim("Type what you want, or /help."));
  void updateNotice(__VERSION__).then((n) => n && interject(n));
  const skills = (await session.skills()).map((s) => `/${s.name}`);
  const complete = (l: string) => (l.startsWith("/") ? (l.startsWith("/mode ") ? Object.keys(MODES).map((m) => `/mode ${m}`) : [...COMMANDS, ...skills]).filter((c) => c.startsWith(l)) : []);
  let paths: string[] = [];
  const files = (q: string) => suggest(q, paths, 8);
  let initial = "";
  let history = loadHistory();
  let leaving = false;
  // the same conversation, continued in the app
  const unwatch = shared.watch("cli", (changed) => {
    if (session.running || !changed.some((m) => m.id === session.id)) return;
    const said = session.catchUp();
    if (said?.length) interject(`\n${dim("In Spark Studio:")}\n${recap(session, said)}`);
  });
  process.on("exit", unwatch);
  for (;;) {
    line();
    void session.folder.files(true).then((f) => (paths = Object.keys(f)));
    const typed = await askLine(`${cyan("›")} `, { history, complete, files, initial });
    initial = "";
    if (typed === null) {
      if (leaving) break;
      leaving = true;
      line(dim("Press Ctrl+C again to leave."));
      continue;
    }
    leaving = false;
    let input = typed;
    // a trailing backslash continues on the next line
    while (input.endsWith("\\")) input = `${input.slice(0, -1)}\n${(await askLine(dim("… "))) ?? ""}`;
    if (!input.trim()) continue;
    const one = input.replace(/\n/g, " ");
    history = [one, ...history.filter((h) => h !== one)].slice(0, 200);
    saveHistory(history);
    const done = await command(input, config, session);
    if (done === "exit") break;
    if (typeof done === "object") initial = done.type;
    else if (!done) await session.send(input);
  }
}

async function main(): Promise<number> {
  // set when the app stands in for Node.js; the programs started from here must not inherit it
  delete process.env.ELECTRON_RUN_AS_NODE;
  const [major] = process.versions.node.split(".").map(Number);
  if (major < 20) {
    console.error(`spark needs Node.js 20 or newer (this is ${process.version}): https://nodejs.org`);
    return 1;
  }
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        model: { type: "string", short: "m" },
        mode: { type: "string" },
        effort: { type: "string" },
        cwd: { type: "string", short: "C" },
        continue: { type: "boolean", short: "c" },
        resume: { type: "boolean", short: "r" },
        worktrees: { type: "boolean" },
        yes: { type: "boolean", short: "y" },
        "allow-commands": { type: "boolean" },
        models: { type: "boolean" },
        status: { type: "boolean" },
        version: { type: "boolean", short: "v" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (e) {
    console.error(`${(e as Error).message}\nTry spark --help`);
    return 2;
  }
  const { values: o, positionals } = parsed;
  if (o.help) return line(HELP), 0;
  if (o.version) return line(__VERSION__), 0;
  if (positionals.length === 1 && positionals[0] === "update") return update(__VERSION__);

  const config = new Config();
  if (o.models) return listModels(config), 0;
  if (o.model && !setModel(config, o.model, false)) return 2;
  const session = new Session(config, openFolder(o.cwd ?? process.cwd()), { yes: !!o.yes, commands: !!o["allow-commands"] });
  if (o.mode) {
    if (!isMode(o.mode)) return console.error(`Modes: ${Object.keys(MODES).join(", ")}`), 2;
    session.mode = o.mode;
  }
  if (o.effort) {
    if (!isEffort(o.effort)) return console.error(`Effort: ${Object.keys(EFFORT_LABEL).join(", ")}`), 2;
    session.effort = o.effort;
  }
  if (o.worktrees) session.worktrees = session.subagents = true;
  if (o.status) return await showStatus(config, session), 0;

  process.on("exit", () => session.close());
  process.on("SIGTERM", () => process.exit(143));
  let pressed = 0;
  process.on("SIGINT", () => {
    // once stops the work; twice in a row leaves, whatever is going on
    if (!session.running || Date.now() - pressed < 1500) process.exit(130);
    pressed = Date.now();
    session.interrupt();
  });
  // `spark … | head` closes the pipe early
  process.stdout.on("error", (e: NodeJS.ErrnoException) => process.exit(e.code === "EPIPE" ? 0 : 1));

  let prompt = positionals.join(" ").trim();
  if (!atKeyboard && !(prompt && process.env.CI)) {
    const piped = (await readAll(prompt ? 1500 : 0)).trim();
    if (piped) prompt = prompt ? `${prompt}\n\n<input>\n${piped}\n</input>` : piped;
  }
  if (o.continue) {
    const last = shared.list().find((m) => same(m.cwd, session.folder.root));
    if (!last) line(dim("There is no earlier conversation in this folder. Starting a new one."));
    else if (!open(session, last)) return 1;
  } else if (o.resume) {
    if (!interactive) return console.error("--resume needs a terminal. Use --continue for the last conversation in this folder."), 2;
    await resume(session);
  }
  if (!prompt) {
    if (!interactive) return console.error("Nothing to do. Try spark --help"), 2;
    await talk(config, session);
    return 0;
  }
  let notice: string | null = null;
  if (interactive) void updateNotice(__VERSION__).then((n) => (notice = n));
  const ok = await session.send(prompt);
  if (notice) line(`\n${notice}`);
  // a dev server it started is part of the result
  const servers = (await session.processes()).filter((p) => p.status === "running");
  if (ok && servers.length && interactive) {
    for (const p of servers) line(`${clean(p.command)} is running${p.url ? ` at ${cyan(p.url)}` : ""}.`);
    line(dim("Press Ctrl+C to stop it."));
    await new Promise(() => setInterval(() => {}, 60_000));
  }
  return ok ? 0 : 1;
}

main().then(
  // what's still on its way to a pipe has to arrive first
  (code) => process.stdout.write("", () => process.exit(code)),
  (e: Error) => {
    console.error(red(e.message));
    process.exit(1);
  }
);
