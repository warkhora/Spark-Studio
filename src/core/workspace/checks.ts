/* Static verification loop — the in-browser stand-in for a test run. */

import type { Files } from "./vfs";

export interface Issue {
  path: string;
  severity: "error" | "warn";
  message: string;
}

function balance(src: string, open: string, close: string): number {
  let depth = 0;
  let str: string | null = null;
  let lineComment = false;
  let blockComment = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const n = src[i + 1];
    if (lineComment) {
      if (c === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (c === "*" && n === "/") {
        blockComment = false;
        i++;
      }
      continue;
    }
    if (str) {
      if (c === "\\") i++;
      else if (c === str) str = null;
      continue;
    }
    if (c === "/" && n === "/") lineComment = true;
    else if (c === "/" && n === "*") blockComment = true;
    else if (c === '"' || c === "'" || c === "`") str = c;
    else if (c === open) depth++;
    else if (c === close) depth--;
    if (depth < 0) return -1;
  }
  return depth;
}

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr", "path", "circle", "rect", "line", "polyline", "polygon", "ellipse", "use", "stop"]);

export function runChecks(files: Files): { issues: Issue[]; checked: number } {
  const issues: Issue[] = [];
  let checked = 0;
  for (const [path, f] of Object.entries(files)) {
    const src = f.content;
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    if (ext === "json") {
      checked++;
      try {
        JSON.parse(src);
      } catch (e) {
        issues.push({ path, severity: "error", message: `Invalid JSON: ${(e as Error).message.slice(0, 90)}` });
      }
    } else if (ext === "css" || ext === "scss") {
      checked++;
      const b = balance(src, "{", "}");
      if (b !== 0) issues.push({ path, severity: "error", message: b > 0 ? `${b} unclosed "{"` : 'extra "}"' });
    } else if (["js", "mjs", "cjs", "jsx", "ts", "tsx"].includes(ext)) {
      checked++;
      const braces = balance(src, "{", "}");
      const parens = balance(src, "(", ")");
      if (braces !== 0) issues.push({ path, severity: "error", message: braces > 0 ? `${braces} unclosed "{"` : 'extra "}"' });
      if (parens !== 0) issues.push({ path, severity: "error", message: "unbalanced parentheses" });
      if ((ext === "js" || ext === "cjs") && !/^\s*(import|export)\b/m.test(src)) {
        try {
          // syntax-only parse; never executed
          new Function(src);
        } catch (e) {
          issues.push({ path, severity: "error", message: `Syntax: ${(e as Error).message.slice(0, 100)}` });
        }
      }
    } else if (ext === "html" || ext === "htm" || ext === "svg") {
      checked++;
      const stack: string[] = [];
      const body = src.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
      for (const m of body.matchAll(/<\/?([a-zA-Z][\w:-]*)[^>]*?>/g)) {
        const tag = m[1].toLowerCase();
        if (VOID.has(tag) || m[0].endsWith("/>") || tag === "!doctype") continue;
        if (m[0][1] === "/") {
          const at = stack.lastIndexOf(tag);
          if (at < 0) issues.push({ path, severity: "warn", message: `stray </${tag}>` });
          else stack.length = at;
        } else stack.push(tag);
      }
      if (stack.length) issues.push({ path, severity: "warn", message: `unclosed <${stack.slice(-4).join(">, <")}>` });
      for (const m of src.matchAll(/(?:src|href)="(?!https?:|data:|#|mailto:|\/\/)([^"]+)"/g)) {
        const ref = m[1].replace(/^\.\//, "").split(/[?#]/)[0];
        const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
        if (ref && !files[ref] && !files[dir + ref]) issues.push({ path, severity: "warn", message: `missing local reference: ${m[1]}` });
      }
    }
  }
  return { issues, checked };
}

export function formatChecks(r: { issues: Issue[]; checked: number }): string {
  const errors = r.issues.filter((i) => i.severity === "error").length;
  const head = `${r.checked} file(s) checked · ${errors} error(s) · ${r.issues.length - errors} warning(s)`;
  if (!r.issues.length) return `${head}\nAll checks passed.`;
  return `${head}\n${r.issues.map((i) => `${i.severity === "error" ? "✗" : "!"} ${i.path}: ${i.message}`).join("\n")}`;
}
