/* In-memory project workspace (the agent's source of truth).
   Pure helpers over a plain record so it can live in the store. */

export interface WFile {
  content: string;
  updatedAt: number;
}

export type Files = Record<string, WFile>;

/** normalise a user/model supplied path; returns null when it escapes the root */
export function normPath(p: string): string | null {
  const parts: string[] = [];
  for (const seg of String(p ?? "").replace(/\\/g, "/").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (!parts.length) return null;
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  const out = parts.join("/");
  return out || null;
}

export function listDir(files: Files, dir = ""): { name: string; path: string; kind: "file" | "dir"; size?: number }[] {
  const prefix = dir ? `${dir.replace(/\/+$/, "")}/` : "";
  const seen = new Map<string, { name: string; path: string; kind: "file" | "dir"; size?: number }>();
  for (const [p, f] of Object.entries(files)) {
    if (!p.startsWith(prefix)) continue;
    const rest = p.slice(prefix.length);
    const [head, ...tail] = rest.split("/");
    if (!head) continue;
    if (tail.length) seen.set(head, { name: head, path: prefix + head, kind: "dir" });
    else if (!seen.has(head)) seen.set(head, { name: head, path: p, kind: "file", size: f.content.length });
  }
  return [...seen.values()].sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "dir" ? -1 : 1));
}

export function treeString(files: Files, maxLines = 300): string {
  const paths = Object.keys(files).sort();
  if (!paths.length) return "(empty workspace)";
  const lines: string[] = [];
  const printed = new Set<string>();
  for (const p of paths) {
    const segs = p.split("/");
    for (let i = 0; i < segs.length; i++) {
      const key = segs.slice(0, i + 1).join("/");
      if (printed.has(key)) continue;
      printed.add(key);
      lines.push(`${"  ".repeat(i)}${segs[i]}${i < segs.length - 1 ? "/" : ""}`);
    }
    if (lines.length >= maxLines) {
      lines.push(`… ${paths.length} files total`);
      break;
    }
  }
  return lines.join("\n");
}

export function searchFiles(files: Files, query: string, opts: { regex?: boolean; max?: number } = {}) {
  const max = opts.max ?? 60;
  let re: RegExp;
  try {
    re = opts.regex ? new RegExp(query, "i") : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  } catch {
    re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  }
  const hits: { path: string; line: number; text: string }[] = [];
  for (const [path, f] of Object.entries(files)) {
    const lines = f.content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i])) {
        hits.push({ path, line: i + 1, text: lines[i].trim().slice(0, 200) });
        if (hits.length >= max) return hits;
      }
    }
  }
  return hits;
}

const SYMBOL_RES: { re: RegExp; kind: string }[] = [
  { re: /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/, kind: "function" },
  { re: /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, kind: "class" },
  { re: /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/, kind: "function" },
  { re: /^\s*(?:export\s+)?(?:interface|type)\s+([A-Za-z_$][\w$]*)/, kind: "type" },
  { re: /^\s*def\s+([A-Za-z_]\w*)/, kind: "function" },
  { re: /^\s*class\s+([A-Za-z_]\w*)\s*[:(]/, kind: "class" },
];

export function findSymbols(files: Files, query: string) {
  const q = query.toLowerCase();
  const out: { name: string; kind: string; path: string; line: number }[] = [];
  for (const [path, f] of Object.entries(files)) {
    f.content.split("\n").forEach((ln, i) => {
      for (const { re, kind } of SYMBOL_RES) {
        const m = ln.match(re);
        if (m && m[1].toLowerCase().includes(q)) out.push({ name: m[1], kind, path, line: i + 1 });
      }
    });
  }
  return out.slice(0, 80);
}

/** exact-match single replacement (Claude Code style edit). */
export function applyEdit(content: string, oldStr: string, newStr: string, replaceAll = false): { ok: true; content: string; count: number } | { ok: false; error: string } {
  if (!oldStr) return { ok: false, error: "old_string must not be empty (use write_file to create files)." };
  // a file with Windows line endings keeps them; models write plain ones
  if (content.includes("\r\n") && !/(^|[^\r])\n/.test(content)) {
    oldStr = oldStr.replace(/\r?\n/g, "\r\n");
    newStr = newStr.replace(/\r?\n/g, "\r\n");
  }
  const count = content.split(oldStr).length - 1;
  if (count === 0) return { ok: false, error: "old_string not found in file. Read the file and copy the exact text, including whitespace." };
  if (count > 1 && !replaceAll) return { ok: false, error: `old_string matches ${count} places. Add surrounding context to make it unique, or set replace_all.` };
  return { ok: true, content: replaceAll ? content.split(oldStr).join(newStr) : content.replace(oldStr, () => newStr), count };
}

/** compact unified-ish diff for tool output / UI */
export function lineDiff(before: string, after: string, context = 2, maxLines = 80): string {
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }
  const out: string[] = [`@@ line ${start + 1} @@`];
  for (let i = Math.max(0, start - context); i < start; i++) out.push(`  ${a[i]}`);
  for (let i = start; i <= endA; i++) out.push(`- ${a[i]}`);
  for (let i = start; i <= endB; i++) out.push(`+ ${b[i]}`);
  for (let i = endA + 1; i <= Math.min(a.length - 1, endA + context); i++) out.push(`  ${a[i]}`);
  return out.length > maxLines ? [...out.slice(0, maxLines), `… (${out.length - maxLines} more lines)`].join("\n") : out.join("\n");
}

export const languageOf = (path: string): string => {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    ts: "typescript", tsx: "tsx", js: "javascript", jsx: "jsx", mjs: "javascript", json: "json", html: "html",
    css: "css", md: "markdown", py: "python", rs: "rust", go: "go", sh: "bash", yml: "yaml", yaml: "yaml", svg: "svg",
  };
  return map[ext] ?? ext;
};
