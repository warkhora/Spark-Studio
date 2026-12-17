/* ============================================================
   Tool executor — the single place tools touch the workspace.
   Enforces mode scoping and the permission system
   (Settings → Local & Sandbox Permissions) independently of what the
   model claims. When a local folder is connected, the real folder is the
   source of truth: reads come fresh from disk and writes land on disk
   first; the in-browser copy is only a cache for the UI and Preview.
   ============================================================ */

import { approxTokens, costOf, formatUsd, type Price } from "../pricing";
import type { ConnectorTool } from "../connectors/registry";
import type {
  Artifact,
  ArtifactKind,
  Attachment,
  Block,
  CapabilityId,
  Mode,
  PlanStep,
  QuestionMode,
  QuestionOption,
  StepStatus,
  ToolCall,
  Usage,
} from "../types";
import { formatChecks, runChecks } from "../workspace/checks";
import { isDestructiveCommand, runShell } from "../workspace/shell";
import { applyEdit, findSymbols, lineDiff, listDir, normPath, searchFiles, treeString, type Files } from "../workspace/vfs";
import { isStandIn } from "./context";
import { isAllowedInMode, summarizeCall } from "./tools";

/** capabilities the user controls in Settings → Permissions */
export type Capability = CapabilityId;

export const CAPABILITY_LABEL: Record<Capability, string> = {
  delete: "Delete local files or folders",
  overwrite: "Overwrite existing non-empty local files",
  run_code: "Run sandboxed JavaScript / code execution",
  web: "Fetch external URLs / web inspection",
  clipboard: "Access clipboard / download files",
  github_write: "GitHub: create branches, commit files, open pull requests",
  database_write: "Supabase: insert / update / delete rows, run SQL",
  mcp: "Call tools on remote MCP servers",
  local_system: "Local Bridge: run terminal commands & access files on this computer",
  email_send: "Gmail: send email from your account",
  drive_write: "Google Drive: create files",
  workspace_write: "Notion, Linear & Discord: create pages and issues, post messages",
  browser: "AI browser: click and type on websites",
  send_messages: "Ghosthand: send emails or messages from apps on this computer",
  system_settings: "Ghosthand: change system settings",
  payments: "Ghosthand: payments and purchases",
};

/** never "Allowed": always the user's call, every time */
export const ALWAYS_ASK: Capability[] = ["payments"];

/** capabilities that ask on EVERY call (never cached for the rest of the prompt) */
export const PER_CALL_CAPABILITIES: Capability[] = ["database_write", "local_system", "email_send", "send_messages", "system_settings", "payments"];

export interface PreviewProbe {
  ok: boolean;
  logs: { level: string; text: string; at: number }[];
  metrics?: string;
  dataUrl?: string;
  error?: string;
  loadMs?: number;
}

export interface PageResult {
  url: string;
  title: string;
  text: string;
  truncated: boolean;
  headings?: { level: number; text: string }[];
  links?: { text: string; url: string }[];
  meta?: Record<string, string | undefined>;
}

export interface AgentHost {
  getFiles(): Files;
  /** files written, moved or deleted so far (auto-verify) */
  onFileChange?(path: string): void;
  setFiles(next: Files): void;
  /** a real local folder is connected (Code-mode direct editing) */
  diskConnected(): boolean;
  /** re-read the connected folder's tree into the cache (no-op without a folder) */
  refreshFromDisk(): Promise<void>;
  /** read one file — fresh from disk when connected; null when it doesn't exist */
  readFile(path: string): Promise<string | null>;
  /** write — to disk first when connected, then the cache */
  writeFile(path: string, content: string): Promise<{ ok: boolean; error?: string; bytes?: number }>;
  deleteFile(path: string): Promise<{ ok: boolean; error?: string }>;
  makeDir(path: string): Promise<{ ok: boolean; error?: string }>;
  addBlock(b: Block): void;
  updateBlock(id: string, patch: Partial<Block>): void;
  setPlan(steps: PlanStep[]): void;
  /** the plan currently shown on this turn */
  getPlan?(): PlanStep[];
  addArtifact(a: Artifact): void;
  /** cross-session profile memory (opt-in); refuses code / file contents / transcripts */
  remember(text: string): { ok: boolean; message: string };
  /** a note to another conversation (to: "list" lists them) */
  messageSession?(to: string, text: string): { ok: boolean; message: string };
  proposePlan(title: string, steps: PlanStep[]): void;
  /** yes/no approval card (Cowork request_approval) */
  requestApproval(action: string, detail: string): Promise<boolean>;
  /** permission gate: true when the setting allows it or the user accepts the card (perCall: never reuse an earlier grant) */
  permit(cap: Capability, action: string, target: string, perCall?: boolean): Promise<boolean>;
  /** enabled connector tools (MCP, GitHub, Supabase, Local Bridge) by tool name */
  connectorTools: Map<string, ConnectorTool>;
  /** boot the workspace in a hidden preview sandbox: console output, optional screenshot */
  previewProbe(opts: { waitMs: number; screenshot: boolean; width?: number; height?: number }): Promise<PreviewProbe>;
  /** full instructions of an available skill (null = unknown) */
  loadSkill(name: string): string | null;
  /** add a skill to the global library (only offered on "Save workflow as Skill" runs) */
  saveSkill(s: { name: string; description: string; triggers: string[]; body: string }): { ok: boolean; message: string };
  /** ask before every file write (legacy "auto-accept edits" off) */
  autoApproveEdits: boolean;
  runSubagent(task: string): Promise<{ text: string; usage: Usage }>;
  webSearch(query: string, max: number, freshness: string): Promise<{ results: { title: string; url: string; snippet: string; summary?: string; datePublished?: string }[]; engine: string }>;
  fetchPage(url: string): Promise<PageResult>;
  inspectDesign(url: string): Promise<Record<string, unknown>>;
  fetchImage(url: string): Promise<{ url: string; mime: string; bytes: number; dataUrl: string }>;
  runJavaScript(code: string, timeoutMs: number): Promise<{ logs: string[]; result?: string; error?: string; timedOut?: boolean }>;
  download(filename: string, content: string, mime?: string): void;
  copyToClipboard(text: string): Promise<{ ok: boolean; error?: string }>;
  /** aborted when the user stops the run */
  signal?: AbortSignal;
  /** the active model accepts images */
  vision: boolean;
  price: Price | null;
  modelLabel: string;
}

export interface ExecResult {
  content: string;
  isError?: boolean;
  /** ask_user: stop the loop and wait for the user */
  pause?: boolean;
  /** images to show the model next turn (inspect_image_url) */
  attachments?: Attachment[];
}

const uid = () => Math.random().toString(36).slice(2, 10);
const STATUSES: StepStatus[] = ["pending", "in_progress", "completed", "failed"];
const MAX_READ_LINES = 400;
const FRESHNESS = ["noLimit", "oneDay", "oneWeek", "oneMonth", "oneYear"];

/** existing UI block for an in-flight file write (created while args streamed) */
export type FileBlockMap = Map<string, string>;

export async function executeTool(call: ToolCall, mode: Mode, host: AgentHost, fileBlocks: FileBlockMap): Promise<ExecResult> {
  const a = call.args;
  if ("__invalid_json" in a) {
    return { content: `Tool arguments were not valid JSON. Re-issue the ${call.name} call with valid JSON arguments.`, isError: true };
  }
  const connector = host.connectorTools.get(call.name);
  if (connector) return runConnector(call, connector, host);
  if (!isAllowedInMode(mode, call.name)) {
    return { content: `Tool "${call.name}" is not available in ${mode} mode.`, isError: true };
  }
  const s = (k: string) => (typeof a[k] === "string" ? (a[k] as string) : "");

  // ---- silent tools (render as their own UI, no tool row) ----
  if (call.name === "update_plan") {
    const raw = Array.isArray(a.steps) ? a.steps : [];
    const steps: PlanStep[] = raw
      .map((st: any) => ({ title: String(st?.title ?? "").trim(), status: STATUSES.includes(st?.status) ? st.status : "pending" }))
      .filter((st) => st.title);
    host.setPlan(steps);
    return { content: `Plan updated (${steps.filter((x) => x.status === "completed").length}/${steps.length} completed).` };
  }
  if (call.name === "create_plan") {
    const titles = (Array.isArray(a.steps) ? a.steps : []).map((x: unknown) => String(typeof x === "object" && x ? (x as { title?: unknown }).title ?? "" : x ?? "").trim()).filter(Boolean).slice(0, 12);
    if (!titles.length) return { content: "create_plan needs at least one step.", isError: true };
    host.setPlan(titles.map((title: string, i: number) => ({ title, status: i === 0 ? ("in_progress" as const) : ("pending" as const) })));
    return { content: `Plan “${s("title") || "Plan"}” created with ${titles.length} steps; step 1 is in progress. Report progress with update_task_status.` };
  }
  if (call.name === "update_task_status") {
    const plan = host.getPlan?.() ?? [];
    const i = Math.round(Number(a.step)) - 1;
    if (!plan.length) return { content: "There is no plan yet — call create_plan first.", isError: true };
    if (!(i >= 0 && i < plan.length)) return { content: `step must be 1–${plan.length}.`, isError: true };
    const status = STATUSES.includes(s("status") as PlanStep["status"]) ? (s("status") as PlanStep["status"]) : "in_progress";
    const note = s("note").trim();
    const next = plan.map((p, j) => (j === i ? { ...p, status, ...(note ? { title: p.title.replace(/ — .*$/, "") + ` — ${note.slice(0, 120)}` } : {}) } : p));
    host.setPlan(next);
    const done = next.filter((x) => x.status === "completed").length;
    return { content: `Step ${i + 1} → ${status} (${done}/${next.length} completed).` };
  }
  if (call.name === "ask_user") {
    const qs = (Array.isArray(a.questions) ? a.questions : [])
      .map((q: any) => ({ question: String(q?.question ?? ""), options: (Array.isArray(q?.options) ? q.options : []).map(String).slice(0, 4) }))
      .filter((q) => q.question)
      .slice(0, 4);
    if (!qs.length) return { content: "ask_user needs at least one question.", isError: true };
    host.addBlock({ id: uid(), type: "ask", toolCallId: call.id, questions: qs });
    return { content: "", pause: true };
  }
  if (call.name === "ask_user_question") {
    const QMODES: QuestionMode[] = ["single_choice", "multi_choice", "text_input", "permission_gate"];
    const qmode = QMODES.includes(s("mode") as QuestionMode) ? (s("mode") as QuestionMode) : "single_choice";
    const STYLES = ["primary", "secondary", "danger"];
    const ACTIONS = ["answer", "allow_once", "allow_forever", "deny"];
    let options: QuestionOption[] = (Array.isArray(a.options) ? a.options : [])
      .map((o: any, i: number) => ({
        id: String(o?.id ?? `opt${i + 1}`).slice(0, 60),
        label: String(o?.label ?? "").slice(0, 120),
        description: o?.description ? String(o.description).slice(0, 240) : undefined,
        style: STYLES.includes(o?.style) ? o.style : undefined,
        actionType: ACTIONS.includes(o?.actionType) ? o.actionType : undefined,
      }))
      .filter((o: QuestionOption) => o.label)
      .slice(0, 8);
    if (qmode === "permission_gate" && !options.length)
      options = [
        { id: "allow_once", label: "Allow once", style: "primary", actionType: "allow_once" },
        { id: "allow_forever", label: "Always allow", style: "secondary", actionType: "allow_forever" },
        { id: "deny", label: "Deny", style: "secondary", actionType: "deny" },
      ];
    if (!s("title").trim()) return { content: "ask_user_question needs a title.", isError: true };
    if ((qmode === "single_choice" || qmode === "multi_choice") && !options.length && a.allowCustomText !== true)
      return { content: `${qmode} needs options (or allowCustomText: true).`, isError: true };
    host.addBlock({
      id: uid(),
      type: "question",
      toolCallId: call.id,
      title: s("title").slice(0, 300),
      description: s("description").slice(0, 2000) || undefined,
      mode: qmode,
      options,
      allowCustomText: qmode === "text_input" ? true : a.allowCustomText === true,
    });
    return { content: "", pause: true };
  }
  if (call.name === "request_permission") {
    const cap = (Object.keys(CAPABILITY_LABEL) as Capability[]).includes(s("capability") as Capability) ? (s("capability") as Capability) : "run_code";
    const ok = await host.permit(cap, s("action") || "Requested action", [s("target"), s("reason")].filter(Boolean).join(" — "));
    return { content: ok ? "granted" : "denied — do not perform this action; tell the user it was declined", isError: !ok };
  }
  if (["write_file", "edit_file", "diff_edit_file", "delete_file", "move_file", "create_folder"].includes(call.name)) {
    return fileOp(call, host, fileBlocks);
  }

  // ---- visible tool row ----
  const blockId = uid();
  host.addBlock({ id: blockId, type: "tool", name: call.name, summary: summarizeCall(call.name, a), status: "running" });
  const done = (content: string, isError = false, output?: string, attachments?: Attachment[]): ExecResult => {
    host.updateBlock(blockId, { status: isError ? "failed" : "done", output: (output ?? content).slice(0, 4000) } as Partial<Block>);
    return { content, isError, attachments };
  };
  const needs = async (cap: Capability, action: string, target: string) => host.permit(cap, action, target);

  try {
    switch (call.name) {
      case "list_files": {
        await host.refreshFromDisk();
        const files = host.getFiles();
        const p = s("path") ? normPath(s("path")) : null;
        if (!p) return done(treeString(files));
        const entries = listDir(files, p);
        if (!entries.length) return done(`No such directory: ${s("path")}`, true);
        return done(entries.map((e) => (e.kind === "dir" ? `${e.name}/` : `${e.name}  (${e.size} chars)`)).join("\n"));
      }
      case "read_file": {
        const p = normPath(s("path"));
        const content = p ? await host.readFile(p) : null;
        if (!p || content == null) return done(`File not found: ${s("path")}. Use list_files to see what exists.`, true);
        const lines = content.split("\n");
        const offset = Math.max(1, Number(a.offset) || 1);
        const limit = Math.min(MAX_READ_LINES, Number(a.limit) || MAX_READ_LINES);
        const slice = lines.slice(offset - 1, offset - 1 + limit);
        const body = slice.map((l, i) => `${String(offset + i).padStart(5)}  ${l}`).join("\n");
        const more = offset - 1 + limit < lines.length ? `\n… ${lines.length - (offset - 1 + limit)} more lines (use offset)` : "";
        return done(`${p} (${lines.length} lines)\n${body}${more}`, false, `${lines.length} lines`);
      }
      case "search_files":
      case "search_code": {
        await host.refreshFromDisk();
        const under = s("path") ? normPath(s("path")) : null;
        const all = host.getFiles();
        const files = under ? Object.fromEntries(Object.entries(all).filter(([p]) => p === under || p.startsWith(`${under}/`))) : all;
        if (!s("query").trim()) return done(treeString(files));
        if (s("mode") === "symbol") {
          const hits = findSymbols(files, s("query"));
          return done(hits.length ? hits.map((h) => `${h.path}:${h.line}  ${h.kind} ${h.name}`).join("\n") : "No symbols found.");
        }
        const hits = searchFiles(files, s("query"), { regex: true });
        return done(hits.length ? hits.map((h) => `${h.path}:${h.line}: ${h.text}`).join("\n") : "No matches.");
      }
      case "run_checks":
        await host.refreshFromDisk();
        return done(formatChecks(runChecks(host.getFiles())));
      case "run_command": {
        const cmd = s("command");
        if (isDestructiveCommand(cmd) && !(await needs("delete", "Run destructive command", cmd))) return done("Permission denied for this command.", true);
        await host.refreshFromDisk();
        const r = runShell(cmd, host.getFiles());
        if (r.files) {
          for (const p of r.writes ?? []) {
            const w = await host.writeFile(p, r.files[p]?.content ?? "");
            if (!w.ok) return done(`Command failed writing ${p}: ${w.error}`, true);
          }
          for (const p of r.deletes ?? []) {
            const d = await host.deleteFile(p);
            if (!d.ok) return done(`Command failed deleting ${p}: ${d.error}`, true);
          }
        }
        return done(r.output || "(no output)", !r.ok);
      }
      case "run_javascript": {
        const code = s("code");
        if (!code.trim()) return done("run_javascript needs code.", true);
        if (!(await needs("run_code", "Run JavaScript in the sandbox", code.slice(0, 300)))) return done("Permission denied: running code is not allowed.", true);
        const r = await host.runJavaScript(code, Math.min(15000, Math.max(500, Number(a.timeout_ms) || 5000)));
        const out = [
          r.logs.length ? `console:\n${r.logs.join("\n")}` : "console: (empty)",
          r.result !== undefined ? `result: ${r.result}` : "",
          r.error ? `error: ${r.error}` : "",
          r.timedOut ? "timed out" : "",
        ]
          .filter(Boolean)
          .join("\n");
        return done(out.slice(0, 12000), !!r.error || !!r.timedOut);
      }
      case "read_preview_console":
      case "capture_preview_screenshot": {
        const shot = call.name === "capture_preview_screenshot";
        const wait = Math.min(8000, Math.max(500, Number(a.wait_ms) || (shot ? 1500 : 2000)));
        const r = await host.previewProbe({ waitMs: wait, screenshot: shot, width: Number(a.width) || undefined, height: Number(a.height) || undefined });
        if (!r.ok && !r.logs.length) return done(r.error ?? "The preview could not run.", true);
        const errors = r.logs.filter((l) => l.level === "error").length;
        const warns = r.logs.filter((l) => l.level === "warn").length;
        const consoleText = r.logs.length ? r.logs.map((l) => `[${l.level}] ${(l.at / 1000).toFixed(2)}s  ${l.text}`).join("\n").slice(0, 16_000) : "(no console output)";
        const head = `Preview ran for ${((r.loadMs ?? 0) + wait) / 1000}s · ${r.logs.length} console message(s) · ${errors} error(s) · ${warns} warning(s).`;
        if (!shot) return done(`${head}\n\n${consoleText}${errors ? "\n\nFix the errors above, then call read_preview_console again to confirm." : ""}`, false, `${errors} error(s), ${warns} warning(s)`);
        if (r.dataUrl) host.updateBlock(blockId, { image: r.dataUrl } as Partial<Block>);
        const layout = r.metrics ? `\n\nLayout:\n${r.metrics.slice(0, 3000)}` : "";
        const consoleTail = r.logs.length ? `\n\nConsole:\n${consoleText.slice(0, 4000)}` : "";
        if (r.dataUrl && host.vision) {
          return done(
            `${head}\nScreenshot captured (${a.width || 1024}x${a.height || 720}) and attached to the next message — inspect it to verify the layout, colors and rendering.${layout}${consoleTail}`,
            false,
            "screenshot attached",
            [{ id: uid(), name: "preview-screenshot.jpg", kind: "image", mime: "image/jpeg", size: Math.round((r.dataUrl.length * 3) / 4), dataUrl: r.dataUrl }]
          );
        }
        const why = r.dataUrl ? `The current model (${host.modelLabel}) can't see images, so here is a text description of the rendered page instead.` : `Image capture failed (${r.error ?? "unknown error"}); text description of the rendered page:`;
        return done(`${head}\n${why}${layout}${consoleTail}`, false, r.dataUrl ? "layout summary (no vision)" : "layout summary");
      }
      case "load_skill": {
        const body = host.loadSkill(s("name").trim());
        return body ? done(`Skill “${s("name")}” instructions:\n\n${body}`, false, `${body.split("\n").length} lines`) : done(`No enabled skill named “${s("name")}”. Use one of the names listed in the system prompt.`, true);
      }
      case "save_skill": {
        const r = host.saveSkill({
          name: s("name"),
          description: s("description"),
          triggers: (Array.isArray(a.triggers) ? a.triggers : []).map(String).slice(0, 12),
          body: s("instructions"),
        });
        return done(r.message, !r.ok);
      }
      case "estimate_cost":
        return done(estimate(host, Number(a.files_to_touch) || 3, s("complexity") || "medium"));
      case "propose_plan": {
        const steps = planSteps(a.steps);
        if (!steps.length) return done("propose_plan needs steps.", true);
        host.proposePlan(s("title") || "Plan", steps);
        return done(`Plan "${s("title")}" proposed with ${steps.length} steps. The user can now start it or ask for changes. Stop here.`);
      }
      case "create_artifact": {
        const kind = (["html", "svg", "markdown", "code"].includes(s("kind")) ? s("kind") : "html") as ArtifactKind;
        const art: Artifact = { id: uid(), kind, title: s("title") || "Artifact", content: s("content"), language: s("language") || undefined };
        if (!art.content.trim()) return done("Artifact content is empty.", true);
        host.addArtifact(art);
        host.addBlock({ id: uid(), type: "artifact", artifactId: art.id, title: art.title, kind });
        return done(`Artifact "${art.title}" published to the preview panel.`);
      }
      case "remember":
        if (!s("text").trim()) return done("Nothing to remember.", true);
      {
        const r = host.remember(s("text").trim());
        return done(r.message, !r.ok);
      }
      case "message_session": {
        if (!host.messageSession) return done("Notes to other conversations aren't available here.", true);
        const to = s("to").trim();
        if (!to) return done("message_session needs to: a conversation's title, or \"list\".", true);
        if (to !== "list" && !s("text").trim()) return done("message_session needs the text of the note.", true);
        const r = host.messageSession(to, s("text").trim());
        return done(r.message, !r.ok);
      }
      case "request_approval": {
        const ok = await host.requestApproval(s("action"), s("detail"));
        return done(ok ? "approved" : "denied — do not proceed with this action", !ok);
      }
      case "web_search": {
        const q = s("query").trim();
        if (!q) return done("web_search needs a query.", true);
        host.updateBlock(blockId, { query: q } as Partial<Block>);
        if (!(await needs("web", "Search the web", q))) return done("Permission denied: web access is not allowed.", true);
        const max = Math.min(10, Math.max(1, Number(a.max_results) || 6));
        const freshness = FRESHNESS.includes(s("freshness")) ? s("freshness") : "noLimit";
        const r = await host.webSearch(q, max, freshness);
        const sources = r.results.map((x) => ({ url: x.url, title: x.title, snippet: x.snippet }));
        host.updateBlock(blockId, { sources } as Partial<Block>);
        if (!r.results.length) return done(`No results for "${q}".`, false, "No results");
        const body = r.results
          .map((x, i) => `[${i + 1}] ${x.title}${x.datePublished ? ` (${x.datePublished.slice(0, 10)})` : ""}\n${x.url}\n${(x.summary || x.snippet).slice(0, 900)}`)
          .join("\n\n");
        return done(`Web results for "${q}" (${r.engine}):\n\n${body}`, false, `${r.results.length} results`);
      }
      case "fetch_webpage": {
        const url = s("url").trim();
        if (!/^https?:\/\//i.test(url)) return done("fetch_webpage needs an absolute http(s) URL.", true);
        host.updateBlock(blockId, { query: url } as Partial<Block>);
        if (!(await needs("web", "Fetch a web page", url))) return done("Permission denied: web access is not allowed.", true);
        const r = await host.fetchPage(url);
        host.updateBlock(blockId, { sources: [{ url: r.url, title: r.title || url }] } as Partial<Block>);
        const meta = r.meta ? Object.entries(r.meta).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("\n") : "";
        const outline = r.headings?.length ? `\n\nOutline:\n${r.headings.map((h) => `${"  ".repeat(h.level - 1)}- ${h.text}`).join("\n")}` : "";
        const links = r.links?.length ? `\n\nLinks (${r.links.length}):\n${r.links.slice(0, 15).map((l) => `- [${l.text}](${l.url})`).join("\n")}` : "";
        return done(
          `${r.title ? `# ${r.title}\n` : ""}Source: ${r.url}${meta ? `\n${meta}` : ""}\n\n${r.text}${r.truncated ? "\n\n[…truncated]" : ""}${outline}${links}`,
          false,
          `${r.text.length.toLocaleString()} chars${r.truncated ? " (truncated)" : ""}`
        );
      }
      case "inspect_webpage_design": {
        const url = s("url").trim();
        if (!/^https?:\/\//i.test(url)) return done("inspect_webpage_design needs an absolute http(s) URL.", true);
        host.updateBlock(blockId, { query: url } as Partial<Block>);
        if (!(await needs("web", "Inspect a site's design", url))) return done("Permission denied: web access is not allowed.", true);
        const tokens = await host.inspectDesign(url);
        host.updateBlock(blockId, { sources: [{ url, title: String(tokens.title || url) }] } as Partial<Block>);
        return done(`Design tokens for ${url}:\n${JSON.stringify(tokens, null, 1).slice(0, 14000)}`, false, "design tokens extracted");
      }
      case "inspect_image_url": {
        const url = s("url").trim();
        if (!/^https?:\/\//i.test(url)) return done("inspect_image_url needs an absolute http(s) URL.", true);
        host.updateBlock(blockId, { query: url } as Partial<Block>);
        if (!host.vision) {
          return done(`Vision is unavailable for the current model (${host.modelLabel}), so the image can't be inspected. Switch to a vision-capable model, or use fetch_webpage / inspect_webpage_design for text-based analysis.`, true);
        }
        if (!(await needs("web", "Fetch an image for inspection", url))) return done("Permission denied: web access is not allowed.", true);
        const img = await host.fetchImage(url);
        host.updateBlock(blockId, { sources: [{ url: img.url, title: `${img.mime} · ${Math.round(img.bytes / 1024)} KB` }] } as Partial<Block>);
        const question = s("question").trim();
        return done(
          `Fetched ${img.url} (${img.mime}, ${Math.round(img.bytes / 1024)} KB). The image is attached to the next message — inspect it${question ? ` and answer: ${question}` : ""}.`,
          false,
          "image attached for the model",
          [{ id: uid(), name: img.url.split("/").pop() || "image", kind: "image", mime: img.mime, size: img.bytes, dataUrl: img.dataUrl }]
        );
      }
      case "download_file": {
        const p = normPath(s("path"));
        const content = p ? await host.readFile(p) : null;
        if (!p || content == null) return done(`File not found: ${s("path")}`, true);
        if (!(await needs("clipboard", "Download a file", p))) return done("Permission denied: downloads are not allowed.", true);
        host.download(p.split("/").pop() || "file.txt", content);
        return done(`Started a download of ${p} (${content.length.toLocaleString()} chars).`);
      }
      case "copy_to_clipboard": {
        const text = s("text");
        if (!text) return done("copy_to_clipboard needs text.", true);
        if (!(await needs("clipboard", "Copy to clipboard", text.slice(0, 200)))) return done("Permission denied: clipboard access is not allowed.", true);
        const r = await host.copyToClipboard(text);
        return done(r.ok ? `Copied ${text.length} characters to the clipboard.` : `Clipboard write failed: ${r.error}`, !r.ok);
      }
      case "delegate_task": {
        const r = await host.runSubagent(s("task"));
        return done(r.text || "(sub-agent returned no text)", false, r.text.slice(0, 1200));
      }
      default:
        return done(`Unknown tool: ${call.name}`, true);
    }
  } catch (e) {
    return done(`Tool failed: ${(e as Error).message}`, true);
  }
}

/** milestones from propose_plan: plain titles, or with details and dependencies */
function planSteps(raw: unknown): PlanStep[] {
  const list = (Array.isArray(raw) ? raw : [])
    .map((x: any) => (typeof x === "string" ? { title: x } : { title: String(x?.title ?? ""), detail: x?.detail ? String(x.detail).slice(0, 240) : undefined, after: Array.isArray(x?.after) ? x.after.map(Number) : undefined }))
    .filter((x) => x.title.trim())
    .slice(0, 16) as { title: string; detail?: string; after?: number[] }[];
  return list.map((x, i) => {
    // a step can only wait for earlier ones
    const after = [...new Set(x.after ?? [])].filter((n) => Number.isInteger(n) && n >= 1 && n <= i);
    return { title: x.title.trim(), status: "pending" as const, ...(x.detail ? { detail: x.detail } : {}), ...(after.length ? { after } : {}) };
  });
}

async function fileOp(call: ToolCall, host: AgentHost, fileBlocks: FileBlockMap): Promise<ExecResult> {
  const a = call.args;
  const raw = typeof a.path === "string" ? a.path : typeof a.from === "string" ? a.from : "";
  const path = normPath(raw);
  const blockId = fileBlocks.get(call.id) ?? uid();
  const local = host.diskConnected();
  const current = path ? await host.readFile(path) : null;
  const existed = current != null;
  const op = call.name === "delete_file" ? "delete" : existed ? "update" : "create";

  if (!fileBlocks.has(call.id)) host.addBlock({ id: blockId, type: "file", path: path ?? raw, op, status: "writing" });
  else host.updateBlock(blockId, { path: path ?? raw, op } as Partial<Block>);
  const fail = (error: string): ExecResult => {
    host.updateBlock(blockId, { status: "failed", error } as Partial<Block>);
    return { content: error, isError: true };
  };
  const ok = (content: string, bytes?: number): ExecResult => {
    host.updateBlock(blockId, { status: "synced", ...(bytes != null ? { bytes } : {}) } as Partial<Block>);
    if (path) host.onFileChange?.(path);
    return { content };
  };

  if (!path) return fail(`Invalid path "${raw}" (must be relative and stay inside the workspace).`);
  const where = local ? "local folder" : "workspace";

  /* ---- create_folder ---- */
  if (call.name === "create_folder") {
    host.updateBlock(blockId, { op: "create" } as Partial<Block>);
    const r = await host.makeDir(path);
    return r.ok ? ok(`Created folder ${path}/ in the ${where}.`) : fail(`Could not create folder: ${r.error}`);
  }

  /* ---- delete_file ---- */
  if (call.name === "delete_file") {
    if (!existed) return fail(`File not found: ${path}`);
    if (!(await host.permit("delete", "Delete file", `${path} (${where})`))) return fail("Permission denied: deleting files is not allowed.");
    const r = await host.deleteFile(path);
    return r.ok ? ok(`Deleted ${path} from the ${where}.`) : fail(`Delete failed: ${r.error}`);
  }

  /* ---- move_file ---- */
  if (call.name === "move_file") {
    const to = normPath(typeof a.to === "string" ? a.to : "");
    if (!existed) return fail(`File not found: ${path}`);
    if (!to) return fail("move_file needs a valid destination path.");
    const target = await host.readFile(to);
    if (local && target != null && target.length > 0 && !(await host.permit("overwrite", "Overwrite by move", `${to} (local folder)`))) {
      return fail(`Permission denied: ${to} exists and overwriting local files is not allowed.`);
    }
    host.updateBlock(blockId, { path: `${path} → ${to}`, op: "update" } as Partial<Block>);
    const w = await host.writeFile(to, current!);
    if (!w.ok) return fail(`Move failed writing ${to}: ${w.error}`);
    const d = await host.deleteFile(path);
    if (!d.ok) return fail(`Copied to ${to}, but removing ${path} failed: ${d.error}`);
    return ok(`Moved ${path} → ${to} in the ${where}.`, w.bytes);
  }

  /* ---- write_file / edit_file / diff_edit_file ---- */
  let content: string;
  let diff = "";
  if (call.name === "diff_edit_file") {
    if (!existed) return fail(`File not found: ${path}. Use write_file to create it.`);
    const edits = (Array.isArray(a.edits) ? a.edits : []).map((e: any) => ({ search: String(e?.search ?? ""), replace: String(e?.replace ?? "") }));
    if (!edits.length) return fail("diff_edit_file needs at least one edit.");
    let cur = current!;
    const hunks: string[] = [];
    for (let i = 0; i < edits.length; i++) {
      const r = applyEdit(cur, edits[i].search, edits[i].replace, false);
      if (!r.ok) return fail(`Edit ${i + 1} of ${edits.length} failed — nothing was written. ${r.error.replace("old_string", "search")}`);
      hunks.push(lineDiff(cur, r.content, 2, 60));
      cur = r.content;
    }
    content = cur;
    diff = hunks.join("\n");
  } else if (call.name === "edit_file") {
    if (!existed) return fail(`File not found: ${path}. Use write_file to create it.`);
    const r = applyEdit(current!, String(a.old_string ?? ""), String(a.new_string ?? ""), a.replace_all === true);
    if (!r.ok) return fail(r.error);
    content = r.content;
    diff = lineDiff(current!, content);
  } else {
    if (typeof a.content !== "string") return fail("write_file needs string content.");
    if (isStandIn(a.content)) return fail("Nothing was written: the content has a “⟨shortened⟩” mark in it, which only stands for text left out of this conversation. Write the complete file.");
    content = a.content;
    if (existed) diff = lineDiff(current!, content);
  }

  // overwriting a non-empty file in the user's real folder is a permission-gated action
  if (local && existed && current!.length > 0) {
    if (!(await host.permit("overwrite", call.name === "edit_file" ? "Edit local file" : "Overwrite local file", `${path}${diff ? `\n${diff.slice(0, 600)}` : ""}`))) {
      return fail(`Permission denied: overwriting ${path} in your local folder is not allowed.`);
    }
  } else if (!host.autoApproveEdits) {
    const okd = await host.requestApproval(op === "create" ? "Create file" : "Edit file", `${path}${diff ? `\n${diff.slice(0, 600)}` : ""}`);
    if (!okd) return fail("User denied the change.");
  }

  const w = await host.writeFile(path, content);
  if (!w.ok) return fail(`Write failed: ${w.error}`);
  if (diff) host.updateBlock(blockId, { diff: diff.slice(0, 12_000) } as Partial<Block>);
  const lines = content.split("\n").length;
  return ok(
    op === "create"
      ? `Created ${path} (${lines} lines) in the ${where}.`
      : call.name === "diff_edit_file"
        ? `Applied ${Array.isArray(a.edits) ? a.edits.length : 0} edit(s) to ${path} (${lines} lines) in the ${where}.`
        : `Updated ${path} (${lines} lines) in the ${where}.${diff ? `\n${diff.slice(0, 1500)}` : ""}`,
    w.bytes ?? content.length
  );
}

/** connector tools: permission gate → run → timeline row (+ images for vision models) */
async function runConnector(call: ToolCall, tool: ConnectorTool, host: AgentHost): Promise<ExecResult> {
  const blockId = uid();
  const summary = tool.summary(call.args);
  if (!tool.silent) host.addBlock({ id: blockId, type: "tool", name: call.name, summary, status: "running" });
  const finish = (content: string, isError = false, attachments?: Attachment[]): ExecResult => {
    if (!tool.silent) host.updateBlock(blockId, { status: isError ? "failed" : "done", output: content.slice(0, 4000) } as Partial<Block>);
    return { content, isError, attachments };
  };
  if (tool.capability) {
    const detail = JSON.stringify(call.args, null, 1);
    const ok = await host.permit(tool.capability, summary, detail.length > 1500 ? `${detail.slice(0, 1500)}…` : detail, tool.perCall);
    if (!ok) return finish(`Permission denied: the user did not allow “${summary}”. Do not retry it; tell the user what you wanted to do.`, true);
  }
  try {
    const r = await tool.run(call.args, tool.untimed ? (host.signal ?? new AbortController().signal) : AbortSignal.timeout(150_000));
    if (r.images?.length && !tool.silent) host.updateBlock(blockId, { image: r.images[0].dataUrl } as Partial<Block>);
    const images = host.vision ? (r.images ?? []).slice(0, 4) : [];
    const note = r.images?.length && !host.vision ? `\n(${r.images.length} image(s) omitted — the current model can't see images)` : images.length ? `\n(${images.length} image(s) attached to the next message)` : "";
    return finish(
      `${r.content}${note}`,
      !!r.isError,
      images.map((img, i) => ({ id: uid(), name: `${call.name}-${i + 1}`, kind: "image" as const, mime: img.mime, size: Math.round((img.dataUrl.length * 3) / 4), dataUrl: img.dataUrl }))
    );
  } catch (e) {
    return finish(`${call.name} failed: ${(e as Error).message}`, true);
  }
}

function estimate(host: AgentHost, filesToTouch: number, complexity: string): string {
  const mult = complexity === "large" ? 2.5 : complexity === "small" ? 1 : 1.6;
  const ws = Object.values(host.getFiles()).reduce((n, f) => n + f.content.length, 0);
  const steps = Math.ceil((filesToTouch * 2 + 3) * (mult / 1.3));
  const contextPerStep = 6000 + Math.min(approxTokens(ws), 40_000) * 0.35;
  const input = Math.round(steps * contextPerStep);
  const output = Math.round(filesToTouch * 1400 * mult + steps * 180);
  // after the first step most of the prefix is a cache hit on caching providers
  const cached = Math.round(input * 0.6);
  const usage: Usage = { input: input - cached, output, cacheRead: cached, cacheWrite: Math.round(contextPerStep) };
  const cost = costOf(host.price, usage);
  return [
    `Estimate for ${host.modelLabel} (${complexity}, ~${filesToTouch} files):`,
    `| Metric | Value |`,
    `|---|---|`,
    `| Agent steps | ~${steps} |`,
    `| Input tokens | ~${input.toLocaleString()} (≈${cached.toLocaleString()} cacheable) |`,
    `| Output tokens | ~${output.toLocaleString()} |`,
    `| Estimated cost | ${cost == null ? "N/A (no verified price for this model)" : `${formatUsd(cost)} (range ${formatUsd(cost * 0.6)}–${formatUsd(cost * 1.8)})`} |`,
  ].join("\n");
}
