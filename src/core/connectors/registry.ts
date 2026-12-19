/* ============================================================
   Unified connector tool registry.
   Enabled connectors (remote MCP servers, GitHub, Supabase, the Local
   Bridge and its stdio MCP servers) register function tools into the
   active agent loop. Each tool declares the permission capability that
   gates it; the executor enforces it, whatever the model claims.
   ============================================================ */

import type { Capability } from "../agent/executor";
import type { ToolSpec } from "../agent/tools";
import type { Mode } from "../types";
import { bridgeExec, bridgeList, bridgeMcpCall, bridgeRead, bridgeWrite, procList, procLogs, procStart, procStop, type ProcInfo } from "./bridge";
import * as gh from "./github";
import * as google from "./google";
import * as ws from "./workspace";
import { callMcpTool } from "./mcp";
import * as sb from "./supabase";
import { githubLive, googleLive, linearLive, notionLive, viaComposio, type BridgeStatus, type ConnectorSettings, type McpToolInfo } from "./types";

export interface ConnectorResult {
  content: string;
  isError?: boolean;
  images?: { mime: string; dataUrl: string }[];
}

export interface ConnectorTool {
  spec: ToolSpec;
  source: "mcp" | "github" | "supabase" | "google" | "notion" | "linear" | "discord" | "bridge" | "local-mcp" | "spark";
  /** permission gate (null = read-only, no prompt) */
  capability: Capability | null;
  /** ask for every call instead of once per prompt */
  perCall?: boolean;
  /** shows its own progress, so no row in the timeline */
  silent?: boolean;
  /** tools that are loaded together (one MCP server) */
  group?: string;
  groupLabel?: string;
  /** may take as long as it needs; stops with the run */
  untimed?: boolean;
  summary(args: Record<string, unknown>): string;
  run(args: Record<string, unknown>, signal: AbortSignal): Promise<ConnectorResult>;
}

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const str = (description: string) => ({ type: "string", description });
const s = (a: Record<string, unknown>, k: string) => (typeof a[k] === "string" ? (a[k] as string) : "");
const ok = (content: string): ConnectorResult => ({ content });

const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 20) || "server";

/** MCP input schemas → a function-tool parameter schema every provider accepts */
function schemaOf(t: McpToolInfo): Record<string, unknown> {
  const sc = t.inputSchema && typeof t.inputSchema === "object" ? { ...t.inputSchema } : {};
  delete (sc as Record<string, unknown>).$schema;
  return { ...sc, type: "object", properties: (sc as { properties?: unknown }).properties ?? {} };
}

function uniqueName(base: string, used: Set<string>): string {
  let n = base.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
  for (let i = 2; used.has(n); i++) n = `${base.slice(0, 60)}_${i}`;
  used.add(n);
  return n;
}

const describeProc = (p: ProcInfo) => `[${p.id}] ${p.name} — ${p.status}${p.exitCode != null && p.status !== "running" ? ` (exit code ${p.exitCode})` : ""}${p.url ? ` at ${p.url}` : ""} — ${p.command}`;

export interface RegistryContext {
  connectors: ConnectorSettings;
  bridge: BridgeStatus;
  mode: Mode;
  /** absolute path of the folder connected to this session (desktop app): local tools start there */
  folder?: string | null;
  /** a dev server the agent started is up (the website builder can show it) */
  onServer?: (url: string) => void;
  /** a command starts: its output can be read under this id */
  onCommand?: (id: string, command: string, cwd: string) => void;
}

export function buildConnectorTools(ctx: RegistryContext): ConnectorTool[] {
  const { connectors: c } = ctx;
  const tools: ConnectorTool[] = [];
  const used = new Set<string>();

  /* ---------- GitHub ---------- */
  if (c.github.enabled && githubLive(c.github)) {
    const g = c.github;
    const repoArgs = { owner: str("Repository owner (defaults to the configured repo)."), repo: str("Repository name (defaults to the configured repo).") };
    tools.push(
      {
        source: "github",
        capability: null,
        spec: { name: "github_list_repos", description: "List GitHub repositories the connected account can access (most recently updated first).", parameters: obj({}) },
        summary: () => "GitHub: list repositories",
        run: async (_a, sig) => ok(await gh.listRepos(g, sig)),
      },
      {
        source: "github",
        capability: null,
        spec: {
          name: "github_read_file",
          description: "Read a file (or list a directory) from a GitHub repository at an optional ref (branch, tag or SHA).",
          parameters: obj({ ...repoArgs, path: str("Path inside the repository ('' for the root)."), ref: str("Branch, tag or commit SHA (optional).") }, ["path"]),
        },
        summary: (a) => `GitHub: read ${s(a, "path") || "/"}`,
        run: async (a, sig) => {
          const r = gh.resolveRepo(g, a.owner, a.repo);
          return ok(await gh.readFile(g, r.owner, r.repo, s(a, "path"), s(a, "ref") || undefined, sig));
        },
      },
      {
        source: "github",
        capability: null,
        spec: {
          name: "github_search_code",
          description: "Search code on GitHub (GitHub code-search syntax). Scoped to `repo` (owner/name) or the configured default repo when given.",
          parameters: obj({ query: str("Search query, e.g. 'useEffect language:ts'."), repo: str("owner/name to scope the search (optional).") }, ["query"]),
        },
        summary: (a) => `GitHub: search “${s(a, "query")}”`,
        run: async (a, sig) => ok(await gh.searchCode(g, s(a, "query"), s(a, "repo") || undefined, sig)),
      },
      {
        source: "github",
        capability: "github_write",
        spec: {
          name: "github_create_branch",
          description: "Create a branch in a GitHub repository from fromBranch (default: the repository's default branch).",
          parameters: obj({ ...repoArgs, branch: str("New branch name."), fromBranch: str("Base branch (optional).") }, ["branch"]),
          writes: true,
        },
        summary: (a) => `GitHub: create branch ${s(a, "branch")}`,
        run: async (a, sig) => {
          const r = gh.resolveRepo(g, a.owner, a.repo);
          return ok(await gh.createBranch(g, r.owner, r.repo, s(a, "branch"), s(a, "fromBranch") || undefined, sig));
        },
      },
      {
        source: "github",
        capability: "github_write",
        spec: {
          name: "github_commit_files",
          description: "Commit one or more files (full contents) to a branch as a single commit. Set delete:true on an entry to delete that path.",
          parameters: obj(
            {
              ...repoArgs,
              branch: str("Target branch (must exist — create it first)."),
              message: str("Commit message."),
              files: {
                type: "array",
                items: obj({ path: str("Repository path."), content: str("COMPLETE new file contents."), delete: { type: "boolean", description: "Delete this path instead." } }, ["path"]),
              },
            },
            ["branch", "message", "files"]
          ),
          writes: true,
        },
        summary: (a) => `GitHub: commit ${Array.isArray(a.files) ? a.files.length : 0} file(s) to ${s(a, "branch")}`,
        run: async (a, sig) => {
          const r = gh.resolveRepo(g, a.owner, a.repo);
          const files = (Array.isArray(a.files) ? a.files : [])
            .map((f: any) => ({ path: String(f?.path ?? "").replace(/^\/+/, ""), content: typeof f?.content === "string" ? f.content : "", delete: f?.delete === true }))
            .filter((f) => f.path);
          return ok(await gh.commitFiles(g, r.owner, r.repo, s(a, "branch"), s(a, "message") || "Update via Spark Studio", files, sig));
        },
      },
      {
        source: "github",
        capability: "github_write",
        spec: {
          name: "github_create_pull_request",
          description: "Open a pull request from head into base (default: the repository's default branch).",
          parameters: obj({ ...repoArgs, title: str("PR title."), body: str("PR description (Markdown)."), head: str("Branch with the changes."), base: str("Branch to merge into (optional).") }, [
            "title",
            "head",
          ]),
          writes: true,
        },
        summary: (a) => `GitHub: open PR “${s(a, "title")}”`,
        run: async (a, sig) => {
          const r = gh.resolveRepo(g, a.owner, a.repo);
          return ok(await gh.createPullRequest(g, r.owner, r.repo, s(a, "title"), s(a, "body"), s(a, "head"), s(a, "base") || undefined, sig));
        },
      }
    );
    ["github_list_repos", "github_read_file", "github_search_code", "github_create_branch", "github_commit_files", "github_create_pull_request"].forEach((n) => used.add(n));
  }

  /* ---------- Supabase ---------- */
  if (c.supabase.enabled && c.supabase.url.trim() && c.supabase.key.trim()) {
    const cfg = c.supabase;
    const filt = { type: "object", description: 'Column filters: {"status": "active"} means equals; PostgREST operators work too, e.g. {"age": "gte.18", "name": "ilike.*ann*"}.', additionalProperties: true };
    tools.push(
      {
        source: "supabase",
        capability: null,
        spec: { name: "supabase_list_tables", description: "List the tables and views exposed by the connected Supabase project, with their columns.", parameters: obj({}) },
        summary: () => "Supabase: list tables",
        run: async (_a, sig) => ok(await sb.listTables(cfg, sig)),
      },
      {
        source: "supabase",
        capability: null,
        spec: {
          name: "supabase_query_table",
          description: "Read rows from a Supabase table or view.",
          parameters: obj(
            {
              table: str("Table or view name."),
              select: str("Columns (PostgREST select syntax, default *)."),
              filters: filt,
              order: str("Ordering, e.g. 'created_at.desc' (optional)."),
              limit: { type: "integer", description: "Max rows (default 50, max 1000)." },
            },
            ["table"]
          ),
        },
        summary: (a) => `Supabase: query ${s(a, "table")}`,
        run: async (a, sig) => ok(await sb.queryTable(cfg, a, sig)),
      },
      {
        source: "supabase",
        capability: "database_write",
        perCall: true,
        spec: {
          name: "supabase_mutate_table",
          description: "Insert, upsert, update or delete rows. update/delete REQUIRE a match filter. Always asks the user first.",
          parameters: obj(
            {
              table: str("Table name."),
              operation: { type: "string", enum: ["insert", "upsert", "update", "delete"] },
              payload: { description: "Row object (or array of rows for insert/upsert); the changed columns for update." },
              match: { ...filt, description: "Which rows to update/delete (same syntax as filters)." },
            },
            ["table", "operation"]
          ),
          writes: true,
        },
        summary: (a) => `Supabase: ${s(a, "operation")} ${s(a, "table")}`,
        run: async (a, sig) => ok(await sb.mutateTable(cfg, a, sig)),
      },
      {
        source: "supabase",
        capability: "database_write",
        perCall: true,
        spec: {
          name: "supabase_run_sql",
          description: `Run a SQL statement through the project's "${cfg.sqlFunction || "exec_sql"}" function (must be set up; needs a service-role key). SELECT/WITH return rows as JSON. Always asks the user first.`,
          parameters: obj({ query: str("One SQL statement.") }, ["query"]),
          writes: true,
        },
        summary: (a) => `Supabase SQL: ${s(a, "query").replace(/\s+/g, " ").slice(0, 60)}`,
        run: async (a, sig) => ok(await sb.runSql(cfg, s(a, "query"), sig)),
      }
    );
    ["supabase_list_tables", "supabase_query_table", "supabase_mutate_table", "supabase_run_sql"].forEach((n) => used.add(n));
  }

  /* ---------- Gmail & Google Drive ---------- */
  if (c.google.enabled && googleLive(c.google)) {
    const gc = c.google;
    const num = (a: Record<string, unknown>, k: string) => (typeof a[k] === "number" ? (a[k] as number) : Number(a[k]) || 0);
    const draftArgs = {
      to: str("Recipient address(es), comma-separated."),
      subject: str("Subject line (optional when replying)."),
      body: str("Plain-text body."),
      cc: str("Cc address(es) (optional)."),
      replyToMessageId: str("Gmail message id to reply to — keeps the thread (optional)."),
    };
    const draftOf = (a: Record<string, unknown>) => ({ to: s(a, "to"), subject: s(a, "subject"), body: s(a, "body"), cc: s(a, "cc") || undefined, replyTo: s(a, "replyToMessageId") || undefined });
    if (gc.gmail)
      tools.push(
        {
          source: "google",
          capability: null,
          spec: {
            name: "gmail_search_messages",
            description: "Search the connected Gmail inbox with Gmail search syntax (e.g. 'is:unread newer_than:2d', 'from:alice subject:invoice'). Returns ids, senders, subjects, dates and snippets.",
            parameters: obj({ query: str("Gmail search query."), maxResults: { type: "number", description: "1–25 (default 10)." } }, ["query"]),
          },
          summary: (a) => `Gmail: search “${s(a, "query")}”`,
          run: async (a, sig) => ok(await google.gmailSearch(gc, s(a, "query"), num(a, "maxResults"), sig)),
        },
        {
          source: "google",
          capability: null,
          spec: { name: "gmail_read_message", description: "Read one Gmail message (headers, plain-text body, attachment names) by id.", parameters: obj({ id: str("Message id from gmail_search_messages.") }, ["id"]) },
          summary: (a) => `Gmail: read ${s(a, "id")}`,
          run: async (a, sig) => ok(await google.gmailRead(gc, s(a, "id"), sig)),
        },
        {
          source: "google",
          capability: null,
          spec: {
            name: "gmail_draft_email",
            description: "Save an email as a Gmail DRAFT (not sent) for the user to review. Prefer this over sending unless the user clearly asked to send.",
            parameters: obj(draftArgs, ["to", "body"]),
          },
          summary: (a) => `Gmail: draft to ${s(a, "to")}`,
          run: async (a, sig) => ok(await google.gmailDraft(gc, draftOf(a), sig)),
        },
        {
          source: "google",
          capability: "email_send",
          perCall: true,
          spec: {
            name: "gmail_send_email",
            description: "SEND an email from the user's Gmail account. Always asks the user first. Only use when the user explicitly wants it sent; otherwise use gmail_draft_email.",
            parameters: obj(draftArgs, ["to", "body"]),
            writes: true,
          },
          summary: (a) => `Gmail: send to ${s(a, "to")} — “${s(a, "subject")}”\n\n${s(a, "body").slice(0, 600)}`,
          run: async (a, sig) => ok(await google.gmailSend(gc, draftOf(a), sig)),
        }
      );
    if (gc.drive)
      tools.push(
        {
          source: "google",
          capability: null,
          spec: {
            name: "gdrive_search_files",
            description: "Search Google Drive by name or full text (plain words), or with Drive query syntax (e.g. \"mimeType = 'application/vnd.google-apps.document'\"). Newest first.",
            parameters: obj({ query: str("Words to find, or a Drive query."), maxResults: { type: "number", description: "1–30 (default 15)." } }, ["query"]),
          },
          summary: (a) => `Drive: search “${s(a, "query")}”`,
          run: async (a, sig) => ok(await google.driveSearch(gc, s(a, "query"), num(a, "maxResults"), sig)),
        },
        {
          source: "google",
          capability: null,
          spec: { name: "gdrive_read_file", description: "Read a Drive file as text by id (Google Docs → text, Sheets → CSV, Slides → text, plain/markdown/JSON files as-is).", parameters: obj({ id: str("File id from gdrive_search_files.") }, ["id"]) },
          summary: (a) => `Drive: read ${s(a, "id")}`,
          run: async (a, sig) => ok(await google.driveRead(gc, s(a, "id"), sig)),
        },
        {
          source: "google",
          capability: "drive_write",
          spec: {
            name: "gdrive_create_file",
            description: "Create a new file in Google Drive (asks the user first). Set asGoogleDoc:true to convert text/Markdown into an editable Google Doc.",
            parameters: obj({ name: str("File name, e.g. 'Weekly report.md'."), content: str("Full file contents."), asGoogleDoc: { type: "boolean", description: "Convert to a Google Doc." }, folderId: str("Parent folder id (optional).") }, ["name", "content"]),
            writes: true,
          },
          summary: (a) => `Drive: create ${s(a, "name")}`,
          run: async (a, sig) => ok(await google.driveCreate(gc, s(a, "name"), s(a, "content"), a.asGoogleDoc === true, s(a, "folderId") || undefined, sig)),
        }
      );
    // 1-click sign-in tells which scopes were granted: only the tools that will work are offered
    // (the safe default, drive.file + gmail.send, has no mail reading or drafts)
    if (gc.scope) {
      const has = (...xs: string[]) => xs.some((x) => gc.scope!.split(/\s+/).includes(`https://www.googleapis.com/auth/${x}`));
      const allowed: Record<string, boolean> = {
        gmail_search_messages: has("gmail.readonly", "gmail.modify"),
        gmail_read_message: has("gmail.readonly", "gmail.modify"),
        gmail_draft_email: has("gmail.compose", "gmail.modify"),
        gmail_send_email: has("gmail.send", "gmail.compose", "gmail.modify"),
      };
      for (let i = tools.length - 1; i >= 0; i--) if (tools[i].source === "google" && allowed[tools[i].spec.name] === false) tools.splice(i, 1);
    }
    // through Composio, Gmail and Drive are connected one by one
    if (gc.via === "composio")
      for (let i = tools.length - 1; i >= 0; i--) {
        const n = tools[i].spec.name;
        if (tools[i].source === "google" && ((n.startsWith("gmail_") && !gc.composioIds?.gmail) || (n.startsWith("gdrive_") && !gc.composioIds?.drive))) tools.splice(i, 1);
      }
    tools.filter((t) => t.source === "google").forEach((t) => used.add(t.spec.name));
  }

  /* ---------- Notion ---------- */
  if (c.notion.enabled && notionLive(c.notion)) {
    const nc = c.notion;
    tools.push(
      {
        source: "notion",
        capability: null,
        spec: { name: "notion_search", description: "Search the Notion pages and databases shared with Spark (newest first).", parameters: obj({ query: str("Words to look for in titles and content; empty lists recent pages.") }) },
        summary: (a) => `Notion: search “${s(a, "query")}”`,
        run: async (a, sig) => ok(await ws.notionSearch(nc, s(a, "query"), sig)),
      },
      {
        source: "notion",
        capability: null,
        spec: { name: "notion_read_page", description: "Read a Notion page as Markdown, by page id or URL.", parameters: obj({ id: str("Page id or Notion URL.") }, ["id"]) },
        summary: (a) => `Notion: read ${s(a, "id")}`,
        run: async (a, sig) => ok(await ws.notionRead(nc, s(a, "id"), sig)),
      },
      {
        source: "notion",
        capability: "workspace_write",
        spec: {
          name: "notion_create_page",
          description: "Create a Notion page under a parent page the user shared with Spark. Content is plain text; blank lines separate paragraphs.",
          parameters: obj({ parentPageId: str("Id of the parent page."), title: str("Page title."), content: str("Page text.") }, ["parentPageId", "title"]),
          writes: true,
        },
        summary: (a) => `Notion: create “${s(a, "title")}”`,
        run: async (a, sig) => ok(await ws.notionCreatePage(nc, s(a, "parentPageId"), s(a, "title"), s(a, "content"), sig)),
      }
    );
    ["notion_search", "notion_read_page", "notion_create_page"].forEach((n) => used.add(n));
  }

  /* ---------- Linear ---------- */
  if (c.linear.enabled && linearLive(c.linear)) {
    const lc = c.linear;
    tools.push(
      {
        source: "linear",
        capability: null,
        spec: { name: "linear_list_teams", description: "List the Linear teams (their ids are needed to create issues).", parameters: obj({}) },
        summary: () => "Linear: list teams",
        run: async (_a, sig) => ok(await ws.linearTeams(lc, sig)),
      },
      {
        source: "linear",
        capability: null,
        spec: {
          name: "linear_list_issues",
          description: "List recently updated Linear issues, optionally matching words or only those assigned to the user.",
          parameters: obj({ query: str("Words in the title or description (optional)."), mine: { type: "boolean", description: "Only issues assigned to the user." } }),
        },
        summary: (a) => `Linear: issues${s(a, "query") ? ` matching “${s(a, "query")}”` : ""}`,
        run: async (a, sig) => ok(await ws.linearIssues(lc, s(a, "query"), a.mine === true, sig)),
      },
      {
        source: "linear",
        capability: "workspace_write",
        spec: {
          name: "linear_create_issue",
          description: "Create a Linear issue in a team.",
          parameters: obj({ teamId: str("Team id from linear_list_teams."), title: str("Issue title."), description: str("Markdown description.") }, ["teamId", "title"]),
          writes: true,
        },
        summary: (a) => `Linear: create “${s(a, "title")}”`,
        run: async (a, sig) => ok(await ws.linearCreateIssue(lc, s(a, "teamId"), s(a, "title"), s(a, "description"), sig)),
      }
    );
    ["linear_list_teams", "linear_list_issues", "linear_create_issue"].forEach((n) => used.add(n));
  }

  /* ---------- Discord ---------- */
  if (c.discord.enabled && (c.discord.token.trim() || viaComposio(c.discord) || c.discord.webhook.trim())) {
    const dc = c.discord;
    if (dc.token.trim() || viaComposio(dc))
      tools.push({
        source: "discord",
        capability: null,
        spec: { name: "discord_list_servers", description: "List the Discord servers the user is in.", parameters: obj({}) },
        summary: () => "Discord: list servers",
        run: async (_a, sig) => ok(await ws.discordServers(dc, sig)),
      });
    if (dc.webhook.trim())
      tools.push({
        source: "discord",
        capability: "workspace_write",
        perCall: true,
        spec: {
          name: "discord_post_message",
          description: `Post a message to the Discord channel chosen when Discord was connected${dc.webhookName ? ` (#${dc.webhookName})` : ""}. Always asks the user first.`,
          parameters: obj({ content: str("Message text, up to 2000 characters.") }, ["content"]),
          writes: true,
        },
        summary: (a) => `Discord: post to ${dc.webhookName ? `#${dc.webhookName}` : "the channel"}\n\n${s(a, "content").slice(0, 600)}`,
        run: async (a, sig) => ok(await ws.discordPost(dc, s(a, "content"), sig)),
      });
    tools.filter((t) => t.source === "discord").forEach((t) => used.add(t.spec.name));
  }

  /* ---------- remote MCP servers ---------- */
  for (const server of c.mcp) {
    if (!server.enabled || !server.tools?.length) continue;
    for (const t of server.tools) {
      const readOnly = t.annotations?.readOnlyHint === true;
      const name = uniqueName(`mcp_${slug(server.name)}_${t.name}`, used);
      tools.push({
        source: "mcp",
        group: `mcp_${slug(server.name)}`,
        groupLabel: server.name,
        capability: "mcp",
        spec: {
          name,
          description: `[MCP · ${server.name}] ${t.description || t.annotations?.title || t.name}`.slice(0, 1024),
          parameters: schemaOf(t),
          writes: !readOnly,
        },
        summary: () => `${server.name}: ${t.name}`,
        run: async (a, sig) => {
          const r = await callMcpTool(server, t.name, a, sig);
          return { content: r.text, isError: r.isError, images: r.images };
        },
      });
    }
  }

  /* ---------- Local Bridge ---------- */
  if (c.bridge.enabled && ctx.bridge.state === "online") {
    const b = c.bridge;
    const home = ctx.folder || ctx.bridge.cwd || "the bridge's folder";
    /** relative paths belong to the connected folder */
    const at = (p: string) => (!ctx.folder ? p : !p || p === "." ? ctx.folder : /^([a-z]:[\\/]|[\\/~])/i.test(p) ? p : `${ctx.folder}/${p}`);
    tools.push(
        {
          source: "bridge",
          capability: "local_system",
          perCall: true,
          spec: {
            name: "run_local_command",
            description: `Run a real shell command on the user's machine through the Local Bridge (${ctx.bridge.platform ?? "local"}; default cwd ${home}). Use for builds, tests, git, package managers. Every command asks the user first.`,
            parameters: obj(
              { command: str("The command line."), cwd: str(`Working directory (absolute, or relative to ${home}).`), timeout_ms: { type: "integer", description: "1000-600000, default 120000." } },
              ["command"]
            ),
            writes: true,
          },
          summary: (a) => `$ ${s(a, "command")} (local)`,
          run: async (a, sig) => {
            const cwd = at(s(a, "cwd")) || ctx.folder || undefined;
            const r = await bridgeExec(b, s(a, "command"), cwd, Math.min(600_000, Math.max(1000, Number(a.timeout_ms) || 120_000)), sig, (id) => ctx.onCommand?.(id, s(a, "command"), cwd ?? ctx.bridge.cwd ?? ""));
            const out = [`exit code: ${r.exitCode ?? "none"}${r.timedOut ? " (timed out)" : ""} · ${(r.durationMs / 1000).toFixed(1)}s`, r.stdout && `stdout:\n${r.stdout}`, r.stderr && `stderr:\n${r.stderr}`]
              .filter(Boolean)
              .join("\n");
            return { content: out, isError: r.exitCode !== 0 || r.timedOut };
          },
        },
        {
          source: "bridge",
          capability: "local_system",
          perCall: true,
          spec: {
            name: "local_write_file",
            description: `Write a file anywhere on the user's machine through the Local Bridge (absolute path, or relative to ${home}). Asks the user first.`,
            parameters: obj({ path: str("File path."), content: str("COMPLETE file contents.") }, ["path", "content"]),
            writes: true,
          },
          summary: (a) => `Write ${s(a, "path")} (local)`,
          run: async (a, sig) => {
            const r = await bridgeWrite(b, at(s(a, "path")), s(a, "content"), sig);
            return ok(`Wrote ${r.path} (${r.bytes} bytes).`);
          },
        }
      );
    tools.push(
        {
          source: "bridge",
          capability: "local_system",
          perCall: true,
          spec: {
            name: "start_dev_server",
            description: `Start a long-running command (dev server, watcher, API) on the user's machine and keep it running: "npm run dev", "npx vite", "python -m http.server"… Returns once it prints its address, exits, or after 25 s. The user sees it under Terminal, Processes, and a local web server opens in the website builder. Use run_local_command for commands that finish. Default cwd ${home}. Asks the user first.`,
            parameters: obj({ command: str("The command line."), cwd: str(`Working directory (absolute, or relative to ${home}).`), name: str("Short label, e.g. 'Vite'.") }, ["command"]),
            writes: true,
          },
          summary: (a) => `Start ${s(a, "command")}`,
          run: async (a, sig) => {
            const p = await procStart(b, { command: s(a, "command"), cwd: at(s(a, "cwd")) || undefined, name: s(a, "name") || undefined });
            let info: ProcInfo = p;
            let log = "";
            for (let i = 0; i < 50 && !sig?.aborted; i++) {
              await new Promise((r) => setTimeout(r, 500));
              const r = await procLogs(b, p.id);
              info = r.process;
              log = r.lines.slice(-60).map((l) => l.t).join("\n");
              if (info.url || info.status !== "running") break;
            }
            if (info.url && info.status === "running") ctx.onServer?.(info.url);
            return { content: `${describeProc(info)}\n\n${log || "(no output yet)"}`, isError: info.status === "failed" };
          },
        },
        {
          source: "bridge",
          capability: "local_system",
          spec: { name: "stop_process", description: "Stop a running process.", parameters: obj({ id: str("Process id.") }, ["id"]), writes: true },
          summary: (a) => `Stop process ${s(a, "id")}`,
          run: async (a) => {
            await procStop(b, s(a, "id"));
            return ok("Stopped.");
          },
        }
      );
    tools.push({
      source: "bridge",
      capability: null,
      spec: {
        name: "read_process_logs",
        description: "Running processes (dev servers, watchers) and their recent output. Without an id: lists them.",
        parameters: obj({ id: str("Process id (optional).") }),
      },
      summary: (a) => (s(a, "id") ? `Read process output` : "List running processes"),
      run: async (a) => {
        if (!s(a, "id")) return ok((await procList(b)).map(describeProc).join("\n") || "No processes.");
        const r = await procLogs(b, s(a, "id"));
        return ok(`${describeProc(r.process)}\n\n${r.lines.slice(-200).map((l) => l.t).join("\n") || "(no output)"}`);
      },
    });
    tools.push(
      {
        source: "bridge",
        capability: "local_system",
        spec: {
          name: "local_read_file",
          description: `Read a file anywhere on the user's machine through the Local Bridge (absolute path, or relative to ${home}).`,
          parameters: obj({ path: str("File path.") }, ["path"]),
        },
        summary: (a) => `Read ${s(a, "path")} (local)`,
        run: async (a, sig) => {
          const r = await bridgeRead(b, at(s(a, "path")), sig);
          return ok(`${r.path} (${r.size} bytes${r.truncated ? ", truncated" : ""})\n${r.content}`);
        },
      },
      {
        source: "bridge",
        capability: "local_system",
        spec: {
          name: "local_list_dir",
          description: "List a directory anywhere on the user's machine through the Local Bridge.",
          parameters: obj({ path: str(`Directory path ('.' = ${home}).`) }, ["path"]),
        },
        summary: (a) => `List ${s(a, "path") || "."} (local)`,
        run: async (a, sig) => {
          const r = await bridgeList(b, at(s(a, "path") || "."), sig);
          return ok(`${r.path}\n${r.entries.map((e) => (e.type === "dir" ? `${e.name}/` : `${e.name}  (${e.size} bytes)`)).join("\n") || "(empty)"}`);
        },
      }
    );
    ["run_local_command", "local_write_file", "local_read_file", "local_list_dir", "start_dev_server", "stop_process", "read_process_logs"].forEach((n) => used.add(n));

    for (const server of b.mcpServers) {
      if (!server.enabled || !server.tools?.length) continue;
      for (const t of server.tools) {
        const readOnly = t.annotations?.readOnlyHint === true;
          const name = uniqueName(`local_${slug(server.name)}_${t.name}`, used);
        tools.push({
          source: "local-mcp",
          group: `mcp_${slug(server.name)}`,
          groupLabel: server.name,
          capability: "local_system",
          spec: { name, description: `[Local MCP · ${server.name}] ${t.description || t.name}`.slice(0, 1024), parameters: schemaOf(t), writes: !readOnly },
          summary: () => `${server.name} (local): ${t.name}`,
          run: async (a, sig) => {
            const r = await bridgeMcpCall(b, server, t.name, a, sig);
            return { content: r.text, isError: r.isError, images: r.images };
          },
        });
      }
    }
  }

  return tools;
}

/** one paragraph for the system prompt describing what's connected */
export function connectorPrompt(ctx: RegistryContext, tools: ConnectorTool[]): string {
  if (!tools.length) {
    return ctx.connectors.bridge.enabled && ctx.bridge.state !== "online"
      ? "Local Bridge: offline — local terminal commands are unavailable; work in the browser sandbox (and the connected folder, if any)."
      : "";
  }
  const c = ctx.connectors;
  const lines: string[] = ["Connectors (tools are listed with your functions; write actions ask the user for permission automatically):"];
  if (tools.some((t) => t.source === "github")) lines.push(`- GitHub${c.github.login ? ` as ${c.github.login}` : ""}${c.github.defaultRepo ? ` · default repo ${c.github.defaultRepo}` : ""}. To change code: create_branch → commit_files → create_pull_request.`);
  if (tools.some((t) => t.source === "google"))
    lines.push(`- Google${c.google.email ? ` (${c.google.email})` : ""}: ${[c.google.gmail && "Gmail (search/read/draft; sending always asks)", c.google.drive && "Drive (search/read/create)"].filter(Boolean).join(", ")}. Draft rather than send unless told to send.`);
  if (tools.some((t) => t.source === "notion")) lines.push(`- Notion${c.notion.workspace ? ` (${c.notion.workspace})` : ""}: search, read and create pages it was given access to.`);
  if (tools.some((t) => t.source === "linear")) lines.push(`- Linear${c.linear.account ? ` (${c.linear.account})` : ""}: list teams and issues, create issues.`);
  if (tools.some((t) => t.source === "discord")) lines.push(`- Discord${c.discord.account ? ` as ${c.discord.account}` : ""}${c.discord.webhookName ? `: can post to #${c.discord.webhookName}` : ""}. Posting always asks.`);
  if (tools.some((t) => t.source === "supabase")) lines.push(`- Supabase project ${c.supabase.url.replace(/^https:\/\//, "")}. Inspect with list_tables/query_table before mutating.`);
  for (const m of c.mcp.filter((x) => x.enabled && x.tools?.length)) lines.push(`- MCP server “${m.name}”: ${m.tools!.length} tools (prefixed mcp_${slug(m.name)}_).`);
  if (tools.some((t) => t.source === "bridge"))
    lines.push(`- Local Bridge ONLINE (${ctx.bridge.platform ?? "local"}, cwd ${ctx.folder || (ctx.bridge.cwd ?? "?")}): run_local_command runs real commands (npm, git, tests) and start_dev_server keeps a dev server running — each one asks the user.`);
  else if (c.bridge.enabled) lines.push("- Local Bridge offline: no local terminal; use the browser sandbox.");
  return lines.join("\n");
}
