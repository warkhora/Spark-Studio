/* A tiny sandboxed shell over the workspace. Paths can never escape the root.
   Real build tools can't run in a browser — `test`/`npm test` maps to the
   static verification loop instead, and anything else fails honestly. */

import { formatChecks, runChecks } from "./checks";
import { normPath, searchFiles, treeString, type Files } from "./vfs";

export interface ShellResult {
  ok: boolean;
  output: string;
  /** set when the command mutated files */
  files?: Files;
  /** paths written / deleted by the command */
  writes?: string[];
  deletes?: string[];
}

function tokenize(s: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q: string | null = null;
  for (const ch of s) {
    if (q) {
      if (ch === q) q = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") q = ch;
    else if (/\s/.test(ch)) {
      if (cur) out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

export const SHELL_COMMANDS = "ls, tree, cat, head, tail, wc, grep, find, touch, mkdir, rm, mv, cp, echo (> / >>), pwd, test";

const DESTRUCTIVE = /^\s*(rm|mv)\b/;
export const isDestructiveCommand = (cmd: string) => DESTRUCTIVE.test(cmd);

export function runShell(raw: string, files: Files): ShellResult {
  const cmdLine = raw.trim();
  if (!cmdLine) return { ok: true, output: "" };
  // support `a && b` chains
  if (cmdLine.includes("&&")) {
    let cur = files;
    const outs: string[] = [];
    const writes: string[] = [];
    const deletes: string[] = [];
    for (const part of cmdLine.split("&&")) {
      const r = runShell(part, cur);
      outs.push(r.output);
      if (r.files) cur = r.files;
      writes.push(...(r.writes ?? []));
      deletes.push(...(r.deletes ?? []));
      if (!r.ok) return { ok: false, output: outs.filter(Boolean).join("\n"), files: cur !== files ? cur : undefined, writes, deletes };
    }
    return { ok: true, output: outs.filter(Boolean).join("\n"), files: cur !== files ? cur : undefined, writes, deletes };
  }

  // echo redirect
  const redirect = cmdLine.match(/^echo\s+([\s\S]*?)\s*(>>?)\s*(\S+)$/);
  if (redirect) {
    const p = normPath(redirect[3]);
    if (!p) return { ok: false, output: "echo: invalid path" };
    const text = tokenize(redirect[1]).join(" ") + "\n";
    const prev = files[p]?.content ?? "";
    const next = { ...files, [p]: { content: redirect[2] === ">>" ? prev + text : text, updatedAt: Date.now() } };
    return { ok: true, output: "", files: next, writes: [p] };
  }

  const [cmd, ...args] = tokenize(cmdLine);
  const flags = args.filter((a) => a.startsWith("-"));
  const operands = args.filter((a) => !a.startsWith("-"));
  const need = (p: string | undefined) => (p ? normPath(p) : null);

  switch (cmd) {
    case "pwd":
      return { ok: true, output: "/workspace" };
    case "ls": {
      const dir = operands[0] ? normPath(operands[0]) ?? "" : "";
      const prefix = dir ? `${dir}/` : "";
      const names = new Set<string>();
      for (const p of Object.keys(files)) {
        if (!p.startsWith(prefix)) continue;
        const [head, ...rest] = p.slice(prefix.length).split("/");
        names.add(rest.length ? `${head}/` : head);
      }
      if (!names.size && dir && !files[dir]) return { ok: false, output: `ls: ${operands[0]}: no such directory` };
      return { ok: true, output: [...names].sort().join(flags.includes("-l") ? "\n" : "  ") };
    }
    case "tree":
      return { ok: true, output: treeString(files) };
    case "cat":
    case "head":
    case "tail": {
      const p = need(operands[0]);
      if (!p || !files[p]) return { ok: false, output: `${cmd}: ${operands[0] ?? ""}: no such file` };
      const lines = files[p].content.split("\n");
      const nFlag = args.find((a) => /^-n?\d+$/.test(a));
      const n = nFlag ? parseInt(nFlag.replace(/\D/g, ""), 10) : 10;
      return { ok: true, output: cmd === "cat" ? files[p].content : cmd === "head" ? lines.slice(0, n).join("\n") : lines.slice(-n).join("\n") };
    }
    case "wc": {
      const p = need(operands[0]);
      if (!p || !files[p]) return { ok: false, output: `wc: ${operands[0] ?? ""}: no such file` };
      const c = files[p].content;
      return { ok: true, output: `${c.split("\n").length} ${c.split(/\s+/).filter(Boolean).length} ${c.length} ${p}` };
    }
    case "grep": {
      const q = operands[0];
      if (!q) return { ok: false, output: "usage: grep PATTERN" };
      const hits = searchFiles(files, q, { regex: true });
      return { ok: true, output: hits.map((h) => `${h.path}:${h.line}: ${h.text}`).join("\n") || "(no matches)" };
    }
    case "find": {
      const nameIdx = args.indexOf("-name");
      const pat = (nameIdx >= 0 ? args[nameIdx + 1] : operands[0]) ?? "";
      const re = new RegExp("^" + pat.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
      const out = Object.keys(files).filter((p) => !pat || pat === "." || re.test(p.split("/").pop()!));
      return { ok: true, output: out.sort().join("\n") };
    }
    case "touch": {
      const p = need(operands[0]);
      if (!p) return { ok: false, output: "touch: missing path" };
      if (files[p]) return { ok: true, output: "" };
      return { ok: true, output: "", files: { ...files, [p]: { content: "", updatedAt: Date.now() } }, writes: [p] };
    }
    case "mkdir":
      return { ok: true, output: "(directories are created implicitly when files are written)" };
    case "rm": {
      const next = { ...files };
      const deleted: string[] = [];
      for (const o of operands) {
        const p = normPath(o);
        if (!p) continue;
        for (const k of Object.keys(next)) {
          if (k === p || (flags.some((f) => f.includes("r")) && k.startsWith(`${p}/`))) {
            delete next[k];
            deleted.push(k);
          }
        }
      }
      if (!deleted.length) return { ok: false, output: `rm: no such file: ${operands.join(" ")}` };
      return { ok: true, output: `removed ${deleted.length} file(s)`, files: next, deletes: deleted };
    }
    case "mv":
    case "cp": {
      const from = need(operands[0]);
      const to = need(operands[1]);
      if (!from || !to || !files[from]) return { ok: false, output: `${cmd}: invalid source or destination` };
      const next = { ...files, [to]: { content: files[from].content, updatedAt: Date.now() } };
      if (cmd === "mv") delete next[from];
      return { ok: true, output: "", files: next, writes: [to], deletes: cmd === "mv" ? [from] : [] };
    }
    case "echo":
      return { ok: true, output: args.join(" ") };
    case "test":
      return checkResult(files);
    case "npm":
    case "pnpm":
    case "yarn":
    case "bun":
      if (args[0] === "test" || (args[0] === "run" && args[1] === "test")) return checkResult(files);
      return { ok: false, output: `${cmd}: package managers cannot run inside the browser sandbox. Use \`test\` for static verification.` };
    case "help":
      return { ok: true, output: `Available: ${SHELL_COMMANDS}` };
    default:
      return { ok: false, output: `${cmd}: command not available in the browser sandbox. Available: ${SHELL_COMMANDS}` };
  }
}

function checkResult(files: Files): ShellResult {
  const r = runChecks(files);
  return { ok: !r.issues.some((i) => i.severity === "error"), output: formatChecks(r) };
}
