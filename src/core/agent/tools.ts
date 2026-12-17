/* ============================================================
   Tool catalogue (JSON-schema) + per-mode scoping.
   The same names are used by the native tool path and the text-tag
   fallback, so the executor never needs to know which one ran.
   ============================================================ */

import type { Mode } from "../types";

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  /** mutates the workspace / disk */
  writes?: boolean;
}

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const str = (description: string) => ({ type: "string", description });

export const TOOLS: Record<string, ToolSpec> = {
  list_files: {
    name: "list_files",
    description: "List the workspace tree (or one directory). Cheap — use it before reading files.",
    parameters: obj({ path: str("Directory relative to the workspace root. Omit for the whole tree.") }),
  },
  read_file: {
    name: "read_file",
    description: "Read a file as numbered lines (up to 400; offset and limit for more).",
    parameters: obj({ path: { type: "string" }, offset: { type: "integer" }, limit: { type: "integer" } },
      ["path"]
    ),
  },
  search_files: {
    name: "search_files",
    description: "Search file contents (text or regex). Without a query: list the files.",
    parameters: obj({ query: { type: "string" }, path: str("Only in this folder") }),
  },
  discover_tools: {
    name: "discover_tools",
    description: "Load more tools by group. Without arguments: list what's in the groups.",
    parameters: obj({ enable: { type: "array", items: { type: "string" } } }),
  },
  write_file: {
    name: "write_file",
    description: "Create or replace a file with its complete contents.",
    parameters: obj({ path: { type: "string" }, content: { type: "string" } }, ["path", "content"]),
    writes: true,
  },
  edit_file: {
    name: "edit_file",
    description: "Replace exact text in a file. old_string must occur once, unless replace_all.",
    parameters: obj(
      { path: { type: "string" }, old_string: { type: "string" }, new_string: { type: "string" }, replace_all: { type: "boolean" } },
      ["path", "old_string", "new_string"]
    ),
    writes: true,
  },
  delete_file: {
    name: "delete_file",
    description: "Delete a file. Always requires the user's approval.",
    parameters: obj({ path: str("File path.") }, ["path"]),
    writes: true,
  },
  search_code: {
    name: "search_code",
    description: "Search the workspace. mode=text greps lines (regex allowed); mode=symbol finds function/class/type definitions by name.",
    parameters: obj({ query: str("Search string or regex."), mode: { type: "string", enum: ["text", "symbol"] } }, ["query"]),
  },
  run_command: {
    name: "run_command",
    description: "Run a command in the sandbox shell: ls, cat, grep, find, rm, mv, cp, echo > file, test (checks the project). No npm, compilers or servers.",
    parameters: obj({ command: { type: "string" } }, ["command"]),
    writes: true,
  },
  run_checks: {
    name: "run_checks",
    description: "Run the verification loop (JSON validity, JS syntax, brace balance, HTML structure, missing local refs). Fix errors and re-run until clean.",
    parameters: obj({}),
  },
  update_plan: {
    name: "update_plan",
    description:
      "Create or update the visible task checklist. Send the FULL list every time. Statuses: pending, in_progress, completed, failed. Keep exactly one step in_progress while working; mark steps completed only when actually done, failed when they cannot be completed.",
    parameters: obj(
      {
        steps: {
          type: "array",
          items: obj({ title: str("Short imperative step."), status: { type: "string", enum: ["pending", "in_progress", "completed", "failed"] } }, ["title", "status"]),
        },
      },
      ["steps"]
    ),
  },
  create_plan: {
    name: "create_plan",
    description:
      "Start an autonomous multi-step task: publish a titled checklist of the steps you will take (all start pending; the first becomes in_progress). Then work through it, reporting progress with update_task_status.",
    parameters: obj(
      { title: str("What this run will accomplish."), steps: { type: "array", items: { type: "string" }, description: "3-10 short imperative steps, in order." } },
      ["title", "steps"]
    ),
  },
  update_task_status: {
    name: "update_task_status",
    description:
      "Report progress on one step of the current plan: in_progress when you start it, completed when it is really done, failed (with a note) when it can't be done. Starting a step completes nothing else automatically.",
    parameters: obj(
      {
        step: { type: "number", description: "1-based step number in the plan." },
        status: { type: "string", enum: ["pending", "in_progress", "completed", "failed"] },
        note: str("Optional one-line result or reason."),
      },
      ["step", "status"]
    ),
  },
  ask_user: {
    name: "ask_user",
    description:
      "Pause and ask the user 1-4 multiple-choice clarifying questions. Use only when the answer materially changes the plan. The turn ends; answers arrive as the tool result.",
    parameters: obj(
      {
        questions: {
          type: "array",
          items: obj({ question: str("The question."), options: { type: "array", items: { type: "string" }, description: "2-4 short options." } }, ["question", "options"]),
        },
      },
      ["questions"]
    ),
  },
  estimate_cost: {
    name: "estimate_cost",
    description: "Estimate token usage and USD cost for executing a plan with the current model, based on workspace size and planned file count.",
    parameters: obj(
      {
        files_to_touch: { type: "integer", description: "Number of files expected to be created or modified." },
        complexity: { type: "string", enum: ["small", "medium", "large"] },
      },
      ["files_to_touch", "complexity"]
    ),
  },
  propose_plan: {
    name: "propose_plan",
    description:
      "Show the user a blueprint for a large task, with a button that starts it. Put the reasoning (goal, approach, files, risks) in your reply; the milestones go here. Call once, when planning is finished, then stop.",
    parameters: obj(
      {
        title: str("Short plan title."),
        steps: {
          type: "array",
          description: "3-12 milestones in order.",
          items: obj(
            {
              title: str("Short imperative milestone."),
              detail: str("What is true when it's done (one line)."),
              after: { type: "array", items: { type: "integer" }, description: "1-based numbers of the steps that must be finished first. Leave out when it can start right away." },
            },
            ["title"]
          ),
        },
      },
      ["title", "steps"]
    ),
  },
  create_artifact: {
    name: "create_artifact",
    description:
      "Publish a live artifact to the preview panel beside the chat. kind=html for interactive pages (self-contained: inline CSS/JS), svg for graphics, markdown for documents, code for snippets.",
    parameters: obj(
      {
        kind: { type: "string", enum: ["html", "svg", "markdown", "code"] },
        title: str("Short title."),
        content: str("The full artifact source."),
        language: str("Language for kind=code."),
      },
      ["kind", "title", "content"]
    ),
  },
  remember: {
    name: "remember",
    description:
      "Save a durable, high-level preference about the user (coding style, preferred tools, workflow habits) to their cross-session profile. One short sentence. NEVER save code, file contents, project data or excerpts of the conversation.",
    parameters: obj({ text: str("The preference, e.g. “Prefers TypeScript with strict mode and pnpm”.") }, ["text"]),
  },
  message_session: {
    name: "message_session",
    description:
      "Send a note (findings, a status update, something it needs to know) to another of the user's open Spark conversations, e.g. a Code session, Spark Docs or a 3D sandbox chat. It reads the note with its next prompt. Use to: \"list\" first to see the conversations you can reach.",
    parameters: obj({ to: str("The other conversation's title, or \"list\"."), text: str("The note: short and self-contained.") }, ["to"]),
  },
  delegate_task: {
    name: "delegate_task",
    description:
      "Delegate a self-contained research/drafting sub-task to a sub-agent (the configured sub-agent model). It has no tools and no access to files — include all needed context in the task. Returns its report.",
    parameters: obj({ task: str("Complete, self-contained instructions for the sub-agent.") }, ["task"]),
  },
  web_search: {
    name: "web_search",
    description:
      "Search the web (LangSearch) for current information — news, docs, versions, prices, anything newer than your training. Returns titles, URLs, dates and summaries. Cite the URLs you use.",
    parameters: obj(
      {
        query: str("A focused search query."),
        freshness: { type: "string", enum: ["noLimit", "oneDay", "oneWeek", "oneMonth", "oneYear"], description: "Recency filter (default noLimit)." },
        max_results: { type: "integer", description: "1-10, default 8." },
      },
      ["query"]
    ),
  },
  fetch_webpage: {
    name: "fetch_webpage",
    description: "Fetch a public web page and return clean readable Markdown plus its outline (headings), links and metadata. Long pages are truncated.",
    parameters: obj({ url: str("Absolute http(s) URL.") }, ["url"]),
  },
  inspect_webpage_design: {
    name: "inspect_webpage_design",
    description:
      "Extract a website's visual design tokens: dominant hex palette, background colors, CSS variables, font families, border radii, shadows, breakpoints and layout structure. Use to analyze or recreate a site's aesthetic.",
    parameters: obj({ url: str("Absolute http(s) URL of the page.") }, ["url"]),
  },
  inspect_image_url: {
    name: "inspect_image_url",
    description:
      "Fetch an image (png/jpeg/gif/webp) from a URL and attach it so you can look at it — UI screenshots, diagrams, photos. Only works when the current model supports vision.",
    parameters: obj({ url: str("Absolute http(s) image URL."), question: str("What to look for (optional).") }, ["url"]),
  },
  create_folder: {
    name: "create_folder",
    description: "Create a folder (and any missing parents) in the workspace / connected local folder.",
    parameters: obj({ path: str("Folder path relative to the root.") }, ["path"]),
    writes: true,
  },
  move_file: {
    name: "move_file",
    description: "Move or rename a file.",
    parameters: obj({ from: str("Existing file path."), to: str("New file path.") }, ["from", "to"]),
    writes: true,
  },
  run_javascript: {
    name: "run_javascript",
    description:
      "Run JavaScript in an isolated sandbox (no DOM access to the app, no network credentials) and return console output and the final expression's value. Good for quick calculations, data transforms and testing pure functions.",
    parameters: obj({ code: str("JavaScript to run. The value of the last expression is returned."), timeout_ms: { type: "integer", description: "500-15000, default 5000." } }, ["code"]),
  },
  download_file: {
    name: "download_file",
    description: "Offer a workspace file to the user as a browser download.",
    parameters: obj({ path: str("File path.") }, ["path"]),
  },
  copy_to_clipboard: {
    name: "copy_to_clipboard",
    description: "Copy text to the user's clipboard.",
    parameters: obj({ text: str("Text to copy.") }, ["text"]),
  },
  request_permission: {
    name: "request_permission",
    description:
      "Ask the user for permission before an action their settings restrict (deleting or overwriting local files, running code, web access, clipboard/downloads). Gated tools ask automatically; call this to ask up front for a batch. Returns granted or denied.",
    parameters: obj(
      {
        capability: { type: "string", enum: ["delete", "overwrite", "run_code", "web", "clipboard"] },
        action: str("What you want to do."),
        target: str("Exact path, command or URL affected."),
        reason: str("Why it's needed."),
      },
      ["capability", "action", "target"]
    ),
  },
  request_approval: {
    name: "request_approval",
    description: "Pause for explicit user approval before a consequential or batch action. Returns approved or denied.",
    parameters: obj({ action: str("What you are about to do."), detail: str("Scope / impact.") }, ["action", "detail"]),
  },
  diff_edit_file: {
    name: "diff_edit_file",
    description:
      "Surgical multi-edit patch: apply exact search→replace edits to ONE existing file, in order. Each `search` must match exactly once (copy it verbatim from read_file, including indentation; include a few surrounding lines for uniqueness). Far cheaper than rewriting the file — prefer it for any change to an existing file.",
    parameters: obj(
      {
        path: str("File path relative to the workspace root."),
        edits: {
          type: "array",
          description: "Edits applied top to bottom.",
          items: obj({ search: str("Exact existing text (must match once)."), replace: str("Replacement text.") }, ["search", "replace"]),
        },
      },
      ["path", "edits"]
    ),
    writes: true,
  },
  read_preview_console: {
    name: "read_preview_console",
    description:
      "Boot the current workspace in the live Preview sandbox and return everything it logged: console.log/info/warn/error, uncaught errors and unhandled promise rejections (with line numbers). Use after editing web code to catch runtime errors, then fix them before finishing.",
    parameters: obj({ wait_ms: { type: "integer", description: "How long to let the page run before collecting (500-8000, default 2000)." } }),
  },
  capture_preview_screenshot: {
    name: "capture_preview_screenshot",
    description:
      "Render the current workspace in the Preview sandbox and capture a screenshot of it (plus a text summary of the layout: visible elements, sizes, colors, canvas state). With a vision model the image is attached so you can visually verify layout, colors and canvas/game rendering.",
    parameters: obj({
      wait_ms: { type: "integer", description: "How long to let the page run before capturing (500-8000, default 1500)." },
      width: { type: "integer", description: "Viewport width in px (320-1600, default 1024)." },
      height: { type: "integer", description: "Viewport height in px (320-1200, default 720)." },
    }),
  },
  ask_user_question: {
    name: "ask_user_question",
    description:
      "Pause and ask the user something, with a card YOU design: single_choice / multi_choice options, free text_input, or a permission_gate (allow once / allow always / deny buttons). Use only when the answer changes what you do. The turn ends; the user's answer arrives as the tool result. A permission_gate records the user's decision for you to honor — it does not change Spark's real permission settings.",
    parameters: obj(
      {
        title: str("The question, short and specific."),
        description: str("Optional context shown under the title (Markdown)."),
        mode: { type: "string", enum: ["single_choice", "multi_choice", "text_input", "permission_gate"] },
        options: {
          type: "array",
          description: "Choices (not needed for text_input). For permission_gate use actionType allow_once / allow_forever / deny.",
          items: obj(
            {
              id: str("Stable id returned with the answer."),
              label: str("Button / option label."),
              description: str("Optional one-line explanation."),
              style: { type: "string", enum: ["primary", "secondary", "danger"] },
              actionType: { type: "string", enum: ["answer", "allow_once", "allow_forever", "deny"] },
            },
            ["id", "label"]
          ),
        },
        allowCustomText: { type: "boolean", description: "Also offer a free-text field." },
      },
      ["title", "mode"]
    ),
  },
  load_skill: {
    name: "load_skill",
    description: "Load the full instructions of one of the available Skills (listed in the system prompt) before doing a task it covers.",
    parameters: obj({ name: str("Skill name exactly as listed.") }, ["name"]),
  },
  save_skill: {
    name: "save_skill",
    description:
      "Save a reusable Skill (SKILL.md) to the user's global Skills library. Only call this when the user asked to save the session's workflow as a skill.",
    parameters: obj(
      {
        name: str("kebab-case skill name, e.g. 'react-component-review'."),
        description: str("One sentence: what the skill does and when to use it."),
        triggers: { type: "array", items: { type: "string" }, description: "Words or phrases that should activate it." },
        instructions: str("The Markdown body: a precise, reusable, step-by-step workflow with checks. No project-specific secrets."),
      },
      ["name", "description", "instructions"]
    ),
  },
};

const MODE_TOOLS: Record<Mode, string[]> = {
  code: [
    "update_plan", "list_files", "read_file", "search_code", "write_file", "diff_edit_file", "edit_file", "delete_file", "create_folder", "move_file",
    "run_command", "run_checks", "read_preview_console", "capture_preview_screenshot", "run_javascript", "ask_user_question",
    "download_file", "copy_to_clipboard", "request_permission", "remember", "message_session",
  ],
  cowork: [
    "update_plan", "propose_plan", "estimate_cost", "ask_user_question",
    "list_files", "read_file", "search_code", "write_file", "diff_edit_file", "edit_file", "delete_file", "create_folder", "move_file",
    "run_command", "run_checks", "read_preview_console", "capture_preview_screenshot", "delegate_task", "request_approval", "request_permission",
    "create_artifact", "run_javascript", "download_file", "copy_to_clipboard", "remember", "message_session",
  ],
  chat: ["create_artifact", "update_plan", "run_javascript", "ask_user_question", "copy_to_clipboard", "request_permission", "remember", "message_session"],
};

/** legacy tools still executed for old transcripts / text tags (not offered to new runs) */
const LEGACY_TOOLS = ["ask_user"];

/** Spark's own web & vision research tools — available in every mode */
const WEB_TOOLS = ["web_search", "fetch_webpage", "inspect_webpage_design", "inspect_image_url"];

/** SparkBuddy autonomous runs: an explicit plan → status reporting loop */
const PLANNING_TOOLS = ["create_plan", "update_task_status"];

export interface ToolOptions {
  web?: boolean;
  memory?: boolean;
  /** skills are available → offer load_skill */
  skills?: boolean;
  /** "Save workflow as Skill" run → offer save_skill */
  saveSkill?: boolean;
  /** SparkBuddy runs: create_plan / update_task_status */
  planning?: boolean;
  /** connector tools (MCP, GitHub, Supabase, Local Bridge) */
  extra?: ToolSpec[];
}

/** tools offered to the model; Spark's own web tools are available in every mode */
export const toolsForMode = (mode: Mode, opts: ToolOptions = {}): ToolSpec[] => [
  ...[
    ...MODE_TOOLS[mode],
    ...(opts.planning ? PLANNING_TOOLS : []),
    ...(opts.web ? WEB_TOOLS : []),
    ...(opts.skills ? ["load_skill"] : []),
    ...(opts.saveSkill ? ["save_skill"] : []),
  ]
    .filter((n) => n !== "remember" || opts.memory)
    .map((n) => TOOLS[n]),
  ...(opts.extra ?? []),
];

export const isAllowedInMode = (mode: Mode, name: string) =>
  MODE_TOOLS[mode].includes(name === "search_files" ? "search_code" : name) || WEB_TOOLS.includes(name) || PLANNING_TOOLS.includes(name) || LEGACY_TOOLS.includes(name) || name === "load_skill" || name === "save_skill";

/** short one-line summary of a tool call for the timeline */
export function summarizeCall(name: string, args: Record<string, unknown>): string {
  const s = (k: string) => (typeof args[k] === "string" ? (args[k] as string) : "");
  switch (name) {
    case "list_files":
      return s("path") ? `List ${s("path")}` : "List workspace";
    case "read_file":
      return `Read ${s("path")}`;
    case "search_code":
    case "search_files":
      return s("query") ? `Search “${s("query")}”` : `List ${s("path") || "files"}`;
    case "run_command":
      return `$ ${s("command")}`;
    case "run_checks":
      return "Run verification checks";
    case "estimate_cost":
      return "Estimate cost";
    case "propose_plan":
      return `Propose plan: ${s("title")}`;
    case "request_approval":
      return `Approval: ${s("action")}`;
    case "delegate_task":
      return `Sub-agent: ${s("task").slice(0, 70)}`;
    case "remember":
      return `Remember: ${s("text").slice(0, 70)}`;
    case "message_session":
      return s("to") === "list" ? "List conversations" : `Note to “${s("to").slice(0, 50)}”`;
    case "web_search":
      return `Searching “${s("query")}”`;
    case "fetch_webpage":
      return `Reading ${s("url").replace(/^https?:\/\/(www\.)?/, "").slice(0, 70)}`;
    case "create_artifact":
      return `Artifact: ${s("title")}`;
    case "inspect_webpage_design":
      return `Inspecting design of ${s("url").replace(/^https?:\/\/(www\.)?/, "").slice(0, 60)}`;
    case "inspect_image_url":
      return `Looking at ${s("url").replace(/^https?:\/\/(www\.)?/, "").slice(0, 60)}`;
    case "run_javascript":
      return `Run JavaScript (${s("code").split("\n").length} lines)`;
    case "download_file":
      return `Download ${s("path")}`;
    case "copy_to_clipboard":
      return "Copy to clipboard";
    case "request_permission":
      return `Permission: ${s("action")}`;
    case "read_preview_console":
      return "Read preview console";
    case "capture_preview_screenshot":
      return "Capture preview screenshot";
    case "auto_verify":
      return "Check that it compiles and runs";
    case "load_skill":
      return `Load skill ${s("name")}`;
    case "save_skill":
      return `Save skill ${s("name")}`;
    default:
      return name.replace(/_/g, " ");
  }
}
