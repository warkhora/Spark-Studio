/* ============================================================
   Streaming text-tag fallback parser.
   Lets models WITHOUT native function calling drive the agent:
     <run>ls</run>   <read>src/app.ts</read>
     <write path="src/app.ts">…full file…</write>
     <edit path="a.ts"><old>…</old><new>…</new></edit>
     <plan>- [x] done\n- [~] doing\n- [ ] todo</plan>
   The parser is incremental: it emits visible prose as it streams,
   reports open tags immediately (so the UI can show "Writing x…"),
   streams tag bodies, and only yields a call once the tag CLOSES.
   ============================================================ */

import type { ToolCall } from "../types";

const TAGS = [
  "run", "read", "write", "edit", "diff", "delete", "ls", "plan", "ask", "question", "artifact", "remember", "checks", "search", "fetch", "mkdir", "move", "js",
  "console", "screenshot", "skill", "tool",
] as const;
type Tag = (typeof TAGS)[number];

const OPEN_RE = new RegExp(`<(${TAGS.join("|")})((?:\\s+[\\w-]+\\s*=\\s*(?:"[^"]*"|'[^']*'))*)\\s*(/?)>`, "i");

export type TagEvent =
  | { type: "text"; text: string }
  | { type: "open"; tag: Tag; attrs: Record<string, string> }
  | { type: "progress"; tag: Tag; attrs: Record<string, string>; body: string }
  | { type: "close"; tag: Tag; attrs: Record<string, string>; body: string; truncated?: boolean };

function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? "";
  return out;
}

function couldBeOpenPrefix(s: string): boolean {
  // s starts with "<"
  const m = s.match(/^<([a-z]*)(.*)$/is);
  if (!m) return false;
  const [, name, rest] = m;
  if (!rest) return name === "" || TAGS.some((t) => t.startsWith(name.toLowerCase()));
  return (TAGS as readonly string[]).includes(name.toLowerCase()) && /^\s[^<>]*$/.test(rest);
}

export class TagStream {
  private buf = "";
  private inside: { tag: Tag; attrs: Record<string, string>; body: string } | null = null;

  feed(chunk: string): TagEvent[] {
    this.buf += chunk;
    return this.pump(false);
  }

  end(): TagEvent[] {
    return this.pump(true);
  }

  private pump(final: boolean): TagEvent[] {
    const ev: TagEvent[] = [];
    for (;;) {
      if (!this.inside) {
        const m = OPEN_RE.exec(this.buf);
        if (m) {
          if (m.index > 0) ev.push({ type: "text", text: this.buf.slice(0, m.index) });
          const tag = m[1].toLowerCase() as Tag;
          const attrs = parseAttrs(m[2] ?? "");
          this.buf = this.buf.slice(m.index + m[0].length);
          if (m[3] === "/") {
            ev.push({ type: "close", tag, attrs, body: "" });
          } else {
            this.inside = { tag, attrs, body: "" };
            ev.push({ type: "open", tag, attrs });
          }
          continue;
        }
        const lt = this.buf.lastIndexOf("<");
        if (!final && lt >= 0 && couldBeOpenPrefix(this.buf.slice(lt))) {
          if (lt > 0) ev.push({ type: "text", text: this.buf.slice(0, lt) });
          this.buf = this.buf.slice(lt);
        } else {
          if (this.buf) ev.push({ type: "text", text: this.buf });
          this.buf = "";
        }
        break;
      }

      const close = `</${this.inside.tag}>`;
      const ci = this.buf.toLowerCase().indexOf(close);
      if (ci >= 0) {
        this.inside.body += this.buf.slice(0, ci);
        ev.push({ type: "close", tag: this.inside.tag, attrs: this.inside.attrs, body: this.inside.body });
        this.buf = this.buf.slice(ci + close.length);
        this.inside = null;
        continue;
      }
      // hold back a possible partial closing tag
      let keep = 0;
      for (let k = Math.min(close.length - 1, this.buf.length); k > 0; k--) {
        if (close.startsWith(this.buf.slice(-k).toLowerCase())) {
          keep = k;
          break;
        }
      }
      if (final) keep = 0;
      this.inside.body += this.buf.slice(0, this.buf.length - keep);
      this.buf = this.buf.slice(this.buf.length - keep);
      if (final) {
        ev.push({ type: "close", tag: this.inside.tag, attrs: this.inside.attrs, body: this.inside.body, truncated: true });
        this.inside = null;
        this.buf = "";
        break;
      }
      ev.push({ type: "progress", tag: this.inside.tag, attrs: this.inside.attrs, body: this.inside.body });
      break;
    }
    return ev;
  }
}

/** strip a single wrapping ``` fence that weak models like to add around file bodies */
function unfence(body: string): string {
  const t = body.replace(/^\s*\n/, "").replace(/\s+$/, "");
  const m = t.match(/^```[^\n]*\n([\s\S]*?)\n?```$/);
  return (m ? m[1] : t) + "\n";
}

const inner = (body: string, tag: string) => body.match(new RegExp(`<${tag}>\\n?([\\s\\S]*?)\\n?</${tag}>`, "i"))?.[1];

/** map a closed tag onto a canonical tool call (null = not executable) */
export function tagToCall(e: Extract<TagEvent, { type: "close" }>, seq: number): ToolCall | { error: string } | null {
  const id = `tag_${seq}`;
  const body = e.body;
  const path = e.attrs.path ?? e.attrs.file ?? "";
  if (e.truncated && (e.tag === "write" || e.tag === "edit" || e.tag === "diff")) return { error: `<${e.tag}> for ${path || "file"} was cut off before its closing tag — nothing was written.` };
  switch (e.tag) {
    case "run":
      return { id, name: "run_command", args: { command: (e.attrs.command ?? body).trim() } };
    case "read":
      return { id, name: "read_file", args: { path: (path || body).trim() } };
    case "ls":
      return { id, name: "list_files", args: { path: (path || body).trim() } };
    case "delete":
      return { id, name: "delete_file", args: { path: (path || body).trim() } };
    case "checks":
      return { id, name: "run_checks", args: {} };
    case "remember":
      return { id, name: "remember", args: { text: body.trim() } };
    case "search":
      return body.trim() || e.attrs.query ? { id, name: "web_search", args: { query: (e.attrs.query ?? body).trim() } } : null;
    case "fetch":
      return body.trim() || e.attrs.url ? { id, name: "fetch_webpage", args: { url: (e.attrs.url ?? body).trim() } } : null;
    case "mkdir":
      return (path || body).trim() ? { id, name: "create_folder", args: { path: (path || body).trim() } } : null;
    case "move":
      return e.attrs.from && e.attrs.to ? { id, name: "move_file", args: { from: e.attrs.from, to: e.attrs.to } } : { error: '<move> needs from="…" and to="…" attributes.' };
    case "js":
      return body.trim() ? { id, name: "run_javascript", args: { code: body.trim() } } : null;
    case "write": {
      let p = path;
      let content = body;
      if (!p) {
        const first = body.replace(/^\s*\n/, "").split("\n")[0]?.trim() ?? "";
        if (/^[\w./-]+\.[\w]{1,8}$/.test(first)) {
          p = first;
          content = body.replace(/^\s*\n/, "").split("\n").slice(1).join("\n");
        }
      }
      if (!p) return { error: "<write> needs a path attribute: <write path=\"file.ext\">…</write>" };
      return { id, name: "write_file", args: { path: p, content: unfence(content) } };
    }
    case "edit": {
      const oldS = inner(body, "old");
      const newS = inner(body, "new");
      if (!path || oldS == null || newS == null) return { error: "<edit> needs path, <old>…</old> and <new>…</new>." };
      return { id, name: "edit_file", args: { path, old_string: oldS, new_string: newS } };
    }
    case "plan": {
      const steps = body
        .split("\n")
        .map((l) => l.match(/^\s*(?:[-*]|\d+[.)])\s*(?:\[([ xX~!>-])\]\s*)?(.+)$/))
        .filter((m): m is RegExpMatchArray => !!m)
        .map((m) => ({
          title: m[2].trim(),
          status: !m[1] || m[1] === " " ? "pending" : /x/i.test(m[1]) ? "completed" : m[1] === "!" ? "failed" : "in_progress",
        }));
      return steps.length ? { id, name: "update_plan", args: { steps } } : null;
    }
    case "ask":
    case "question": {
      const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
      const title = e.attrs.title ?? lines.find((l) => !/^[-*]/.test(l)) ?? "";
      const options = lines.filter((l) => /^[-*]/.test(l)).map((l, i) => ({ id: `opt${i + 1}`, label: l.replace(/^[-*]\s*/, "") }));
      const mode = ["single_choice", "multi_choice", "text_input", "permission_gate"].includes(e.attrs.mode ?? "") ? e.attrs.mode : options.length ? "single_choice" : "text_input";
      return title ? { id, name: "ask_user_question", args: { title, mode, options: options.slice(0, 8), allowCustomText: true } } : null;
    }
    case "diff": {
      const edits = [...body.matchAll(/<search>\n?([\s\S]*?)\n?<\/search>\s*<replace>\n?([\s\S]*?)\n?<\/replace>/gi)].map((m) => ({ search: m[1], replace: m[2] }));
      if (!path || !edits.length) return { error: "<diff> needs path and one or more <search>…</search><replace>…</replace> pairs." };
      return { id, name: "diff_edit_file", args: { path, edits } };
    }
    case "console":
      return { id, name: "read_preview_console", args: {} };
    case "screenshot":
      return { id, name: "capture_preview_screenshot", args: {} };
    case "skill":
      return (e.attrs.name ?? body).trim() ? { id, name: "load_skill", args: { name: (e.attrs.name ?? body).trim() } } : null;
    case "tool": {
      const name = (e.attrs.name ?? "").trim();
      if (!name) return { error: '<tool> needs a name attribute: <tool name="github_read_file">{"path":"README.md"}</tool>' };
      let args: Record<string, unknown> = {};
      try {
        const raw = unfence(body).trim();
        args = raw ? JSON.parse(raw) : {};
      } catch {
        return { error: `<tool name="${name}"> body must be a JSON object of arguments.` };
      }
      return { id, name, args };
    }
    case "artifact":
      return {
        id,
        name: "create_artifact",
        args: { kind: e.attrs.kind ?? "html", title: e.attrs.title ?? "Artifact", content: unfence(body).trimEnd(), language: e.attrs.language },
      };
    default:
      return null;
  }
}

export const TEXT_TAG_GUIDE = `You do not have native function calling. Act by writing XML-style tags on their own lines — they are executed for you and results come back in a <tool_result> message:
<plan>
- [x] finished step
- [~] step in progress
- [ ] pending step
</plan>
<ls>src</ls>
<read>path/to/file</read>
<write path="path/to/file">
…COMPLETE file contents…
</write>
<diff path="path/to/file"><search>exact existing text</search><replace>replacement</replace><search>another exact snippet</search><replace>its replacement</replace></diff>
<edit path="path/to/file"><old>exact existing text</old><new>replacement</new></edit>
<run>tree</run>
<checks/>
<mkdir>path/to/folder</mkdir>
<move from="old/path.js" to="new/path.js"/>
<js>console.log(1 + 1)</js>
<search>query to look up on the web</search>
<fetch>https://example.com/docs/page</fetch>
<console/>   (boot the preview and read its console/errors)
<screenshot/>   (capture the rendered preview)
<question mode="single_choice" title="Which database?">
- Postgres
- SQLite
</question>
<skill>skill-name</skill>   (load a skill's instructions)
<tool name="connector_tool_name">{"json": "arguments"}</tool>   (any other listed tool, e.g. GitHub / Supabase / MCP)
Rules: always close tags; one file per <write>; never wrap tags in code fences; after emitting tags, STOP and wait for the results.`;
