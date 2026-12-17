/* ============================================================
   Which tools the model gets.
   Only a handful of core tools are sent with every request. Everything else is
   in a group that stays unloaded until the model asks for it (discover_tools)
   or the user switches it on in the composer's Tools menu.
   ============================================================ */

import type { ConnectorTool } from "../connectors/registry";
import type { Mode } from "../types";
import { COWORK_TOOLS } from "../cowork/toolNames";
import { toolsForMode, TOOLS, type ToolOptions, type ToolSpec } from "./tools";

export interface ToolGroup {
  id: string;
  label: string;
  /** a few words for the model */
  hint: string;
  tools: string[];
  /** groups that come along */
  needs?: string[];
  /** can't even be called until it's switched on */
  locked?: boolean;
  /** left out of the system prompt's list (it loads by itself where it's used); discover_tools still finds it */
  quiet?: boolean;
}

export const CORE_TOOLS: Record<Mode, string[]> = {
  code: ["read_file", "write_file", "edit_file", "run_command", "search_files", "discover_tools"],
  cowork: ["read_file", "write_file", "edit_file", "run_command", "search_files", "discover_tools"],
  chat: ["discover_tools"],
};

const GROUPS: ToolGroup[] = [
  { id: "web", label: "Web research", hint: "search, read pages, inspect a site's design or an image", tools: ["web_search", "fetch_webpage", "inspect_webpage_design", "inspect_image_url"] },
  { id: "browser", label: "AI browser", hint: "search, open, use and test web pages in a real browser", tools: ["browser_search", "browser_open", "browser_read", "browser_act", "browser_screenshot"] },
  { id: "planning", label: "Planning", hint: "task checklist, plan proposal, cost estimate", tools: ["update_plan", "propose_plan", "estimate_cost", "create_plan", "update_task_status"] },
  { id: "files", label: "More file tools", hint: "multi-edit, move, delete, folders, checks", tools: ["list_files", "diff_edit_file", "move_file", "delete_file", "create_folder", "run_checks"] },
  { id: "preview", label: "Live preview", hint: "console and screenshot of the running page", tools: ["read_preview_console", "capture_preview_screenshot"] },
  { id: "ask", label: "Questions & approvals", hint: "question card, approval, permission", tools: ["ask_user_question", "request_approval", "request_permission"] },
  { id: "sessions", label: "Other conversations", hint: "send findings or a status to another open conversation", tools: ["message_session"] },
  { id: "artifacts", label: "Artifacts", hint: "show a page, graphic or document beside the chat", tools: ["create_artifact"] },
  { id: "extras", label: "JavaScript, downloads, clipboard", hint: "run JavaScript, download, clipboard, delegate research", tools: ["run_javascript", "download_file", "copy_to_clipboard", "delegate_task"] },
  { id: "terminal", label: "This computer", hint: "dev servers, processes and files outside the project", tools: ["run_local_command", "start_dev_server", "read_process_logs", "stop_process", "local_read_file", "local_write_file", "local_list_dir"] },
  { id: "github", label: "GitHub", hint: "repositories, branches, commits, pull requests", tools: [] },
  { id: "google", label: "Gmail & Drive", hint: "the user's mail and Drive files", tools: [] },
  { id: "supabase", label: "Supabase", hint: "the user's database", tools: [] },
  { id: "spark_cowork", label: "Spark Cowork", hint: "the user's Spark Docs, Slides, Sheets, Motion animations, SpeedMail and Canvas boards", tools: COWORK_TOOLS, quiet: true },
  { id: "3d_sandbox", label: "3D sandbox", hint: "3D scenes, games and physics", tools: ["set_sandbox_mode", "sandbox_edit", "sandbox_inspect", "sandbox_control", "sandbox_screenshot"], locked: true },
  { id: "asset_studio", label: "3D asset studio", hint: "make detailed 3D models", tools: ["enable_asset_studio", "generate_3d_asset"], needs: ["3d_sandbox"], locked: true },
  { id: "rendering", label: "Ray & path tracing", hint: "realistic light", tools: ["set_render_quality"], needs: ["3d_sandbox"], locked: true },
  { id: "video", label: "Video recording", hint: "animate and film a scene", tools: ["animate_timeline", "record_video"], needs: ["3d_sandbox"], locked: true },
  { id: "playtesting", label: "Multi-agent playtesting", hint: "agents play in a scene", tools: ["set_sandbox_players"], needs: ["3d_sandbox"], locked: true },
];

export const SCENE_TOOLS = GROUPS.find((g) => g.id === "3d_sandbox")!.tools;
export const BROWSER_TOOLS = GROUPS.find((g) => g.id === "browser")!.tools;
export const SANDBOX_TOOLS = GROUPS.filter((g) => g.locked).flatMap((g) => g.tools);
const BY_SOURCE = new Set(["github", "google", "supabase"]);
const LOCKED = new Map(GROUPS.filter((g) => g.locked).flatMap((g) => g.tools.map((t) => [t, g.id] as const)));

/** the group a tool is locked in, if any */
export const lockedIn = (name: string): string | undefined => LOCKED.get(name);

export interface ToolScope extends Omit<ToolOptions, "extra"> {
  mode: Mode;
  connectors: ConnectorTool[];
  exclude?: string[];
}

/** every tool this run could use */
function available(s: ToolScope): Map<string, { spec: ToolSpec; from?: ConnectorTool }> {
  const out = new Map<string, { spec: ToolSpec; from?: ConnectorTool }>();
  for (const spec of toolsForMode(s.mode, s)) out.set(spec.name, { spec });
  for (const n of CORE_TOOLS[s.mode]) if (TOOLS[n]) out.set(n, { spec: TOOLS[n] });
  for (const t of s.connectors) out.set(t.spec.name, { spec: t.spec, from: t });
  // the real shell took the sandbox shell's place
  if (out.get("run_command")?.from) out.delete("run_local_command");
  for (const n of s.exclude ?? []) out.delete(n);
  return out;
}

/** the groups this run could load, with the tools that exist in it */
export function groupsFor(s: ToolScope): ToolGroup[] {
  const all = available(s);
  const core = new Set(CORE_TOOLS[s.mode]);
  const groups = GROUPS.map((g) => ({
    ...g,
    tools: BY_SOURCE.has(g.id) ? [...all.values()].filter((t) => t.from?.source === g.id).map((t) => t.spec.name) : g.tools.filter((n) => all.has(n) && !core.has(n)),
  }));
  const mcp = new Map<string, ToolGroup>();
  for (const { spec, from } of all.values()) {
    if (!from?.group) continue;
    const g = mcp.get(from.group) ?? { id: from.group, label: from.groupLabel ?? from.group, hint: `${from.groupLabel ?? from.group} (MCP)`, tools: [] };
    g.tools.push(spec.name);
    mcp.set(g.id, g);
  }
  return [...groups, ...mcp.values()].filter((g) => g.tools.length);
}

/** group ids and tool names, and what they bring along → tool names */
export function toolNames(wanted: string[], groups: ToolGroup[]): { names: string[]; unknown: string[] } {
  const names = new Set<string>();
  const unknown: string[] = [];
  const addGroup = (id: string) => {
    const g = groups.find((x) => x.id === id);
    if (!g) return false;
    g.tools.forEach((t) => names.add(t));
    g.needs?.forEach(addGroup);
    return true;
  };
  for (const raw of wanted) {
    const id = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (addGroup(id)) continue;
    const g = groups.find((x) => x.tools.some((t) => t.toLowerCase() === id));
    if (!g) unknown.push(raw);
    else {
      names.add(g.tools.find((t) => t.toLowerCase() === id)!);
      g.needs?.forEach(addGroup);
    }
  }
  return { names: [...names], unknown };
}

/** the tools to send now: the core, plus what was switched on */
export function offeredTools(s: ToolScope, on: ReadonlySet<string>): ToolSpec[] {
  const all = available(s);
  const grouped = new Set(groupsFor(s).flatMap((g) => g.tools));
  const core = new Set(CORE_TOOLS[s.mode]);
  const planning = new Set(s.planning ? ["create_plan", "update_task_status"] : []);
  return [...all.values()]
    .map((t) => t.spec)
    // what belongs to no group was asked for in another way: skills, memory, subagents
    .filter((t) => core.has(t.name) || on.has(t.name) || planning.has(t.name) || (!grouped.has(t.name) && t.name !== "search_code"))
    .map(minify);
}

/** two lines in the system prompt */
export const toolHint = (all: ToolGroup[]): string => {
  const groups = all.filter((g) => !g.quiet);
  return groups.length
    ? `More tools load on demand. When a task needs one, call discover_tools with its group first, e.g. {"enable":["${groups[0].id}"]}; load nothing you won't use.\nGroups: ${groups.map((g) => `${g.id} (${g.hint})`).join("; ")}.`
    : "";
};

/** what discover_tools answers */
export function discover(args: Record<string, unknown>, s: ToolScope, enable: (names: string[]) => void, withSchemas: boolean): { content: string; isError?: boolean; summary: string } {
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split(/[,\s]+/) : []).filter(Boolean);
  const wanted = [...list(args.enable), ...list(args.group), ...list(args.groups), ...list(args.name)];
  const groups = groupsFor(s);
  const catalogue = () => groups.map((g) => `${g.id}: ${g.tools.join(", ")}`).join("\n");
  if (!wanted.length) return { content: `Groups you can enable:\n${catalogue()}`, summary: "List tool groups" };
  const { names, unknown } = toolNames(wanted, groups);
  if (!names.length) return { content: `No tool or group called ${unknown.join(", ")}. Groups:\n${catalogue()}`, isError: true, summary: `Load tools: ${wanted.join(", ")}` };
  enable(names);
  const all = available(s);
  const describe = (n: string) => {
    const spec = all.get(n)?.spec;
    return withSchemas && spec ? `${n}: ${minify(spec).description} Arguments: ${JSON.stringify((minify(spec).parameters as { properties?: unknown }).properties ?? {})}` : n;
  };
  return {
    content: `Loaded${withSchemas ? ":\n" : " and ready to call: "}${names.map(describe).join(withSchemas ? "\n" : ", ")}.${unknown.length ? ` Not found: ${unknown.join(", ")}.` : ""}`,
    summary: `Load tools: ${wanted.join(", ")}`,
  };
}

/* ---------------- smaller definitions ---------------- */

const cut = (s: string, max: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max);
  const stop = Math.max(head.lastIndexOf(". "), head.lastIndexOf("; "));
  return stop > max * 0.4 ? head.slice(0, stop + 1) : `${head.replace(/\s+\S*$/, "")}…`;
};

/** what says nothing to the model */
const NOISE = new Set(["$schema", "$id", "$comment", "title", "examples", "example", "additionalProperties", "default", "readOnly", "x-order"]);

function slim(v: unknown, inProps = false): unknown {
  if (Array.isArray(v)) return v.map((x) => slim(x));
  if (!v || typeof v !== "object") return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (inProps) out[k] = slim(x);
    else if (k === "properties") out[k] = slim(x, true);
    else if (NOISE.has(k) && !(k === "additionalProperties" && typeof x === "object")) continue;
    else if (k === "required" && Array.isArray(x) && !x.length) continue;
    else if (k === "description" && typeof x === "string") {
      const d = cut(x, 160);
      if (d) out[k] = d;
    } else out[k] = slim(x);
  }
  return out;
}

const cache = new WeakMap<ToolSpec, ToolSpec>();

/** the same tool in fewer tokens */
export function minify(t: ToolSpec): ToolSpec {
  const known = cache.get(t);
  if (known) return known;
  const small: ToolSpec = { ...t, description: cut(t.description, 420), parameters: slim(t.parameters) as Record<string, unknown> };
  cache.set(t, small);
  return small;
}
