/* Notion, Linear and Discord (v7.7): small clients for the 1-click connectors. In the desktop
   app requests go through the app (no CORS limits); tokens are sent only to the service's own API. */

import { xfetch } from "../platform";
import { composioFetch } from "./composio";
import { viaComposio, type DiscordConfig, type LinearConfig, type NotionConfig } from "./types";

/** a token, or a Composio connection */
type Auth = string | { composio: string };
const authOf = (c: { token: string; via?: NotionConfig["via"]; composioId?: string }): Auth => (viaComposio(c) ? { composio: c.composioId! } : c.token);

export class WorkspaceError extends Error {}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

async function call<T>(service: string, url: string, auth: Auth, init: RequestInit & { headers?: Record<string, string> } = {}, signal?: AbortSignal): Promise<T> {
  if (typeof auth === "string" && !auth.trim()) throw new WorkspaceError(`${service} isn't connected — connect it in Settings → Connectors.`);
  const headers = { ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) };
  const res =
    typeof auth === "string"
      ? await xfetch(url, { ...init, signal, headers: { authorization: `Bearer ${auth.trim()}`, ...headers } })
      : await composioFetch(auth.composio, url, { ...init, signal, headers });
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 300);
    try {
      const j = JSON.parse(text);
      msg = j.message ?? j.errors?.[0]?.message ?? msg;
    } catch {
      /* raw */
    }
    throw new WorkspaceError(`${service} ${res.status}: ${msg}${res.status === 401 ? " (connect it again in Settings → Connectors)" : ""}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

/* ---------------- Notion ---------------- */

const NOTION = "https://api.notion.com/v1";
const nh = { "notion-version": "2022-06-28" };

type RichText = { plain_text?: string }[];
interface NotionPage {
  id: string;
  object: string;
  url?: string;
  last_edited_time?: string;
  properties?: Record<string, { type?: string; title?: RichText }>;
  title?: RichText;
}
const titleOf = (p: NotionPage) => {
  const t = p.title ?? Object.values(p.properties ?? {}).find((x) => x.type === "title")?.title ?? [];
  return t.map((x) => x.plain_text ?? "").join("") || "(untitled)";
};

export async function notionSearch(cfg: NotionConfig, query: string, signal?: AbortSignal): Promise<string> {
  const r = await call<{ results: NotionPage[] }>("Notion", `${NOTION}/search`, authOf(cfg), { method: "POST", headers: nh, body: JSON.stringify({ query, page_size: 15, sort: { direction: "descending", timestamp: "last_edited_time" } }) }, signal);
  if (!r.results.length) return "Nothing found. Spark only sees the pages shared with it when Notion was connected.";
  return r.results.map((p) => `- ${titleOf(p)} [${p.object} ${p.id}]${p.last_edited_time ? ` · edited ${p.last_edited_time.slice(0, 10)}` : ""}${p.url ? ` · ${p.url}` : ""}`).join("\n");
}

interface Block {
  id: string;
  type: string;
  has_children?: boolean;
  [k: string]: unknown;
}
const blockText = (b: Block): string => {
  const v = b[b.type] as { rich_text?: RichText; checked?: boolean; title?: string } | undefined;
  const t = (v?.rich_text ?? []).map((x) => x.plain_text ?? "").join("");
  switch (b.type) {
    case "heading_1":
      return `# ${t}`;
    case "heading_2":
      return `## ${t}`;
    case "heading_3":
      return `### ${t}`;
    case "bulleted_list_item":
      return `- ${t}`;
    case "numbered_list_item":
      return `1. ${t}`;
    case "to_do":
      return `- [${v?.checked ? "x" : " "}] ${t}`;
    case "quote":
      return `> ${t}`;
    case "code":
      return "```\n" + t + "\n```";
    case "child_page":
      return `[page: ${v?.title ?? ""} ${b.id}]`;
    case "divider":
      return "---";
    default:
      return t;
  }
};

export async function notionRead(cfg: NotionConfig, id: string, signal?: AbortSignal): Promise<string> {
  const pid = id.replace(/^.*?([0-9a-f]{32}|[0-9a-f-]{36}).*$/i, "$1");
  const page = await call<NotionPage>("Notion", `${NOTION}/pages/${encodeURIComponent(pid)}`, authOf(cfg), { headers: nh }, signal);
  const lines: string[] = [`# ${titleOf(page)}`, ""];
  let cursor: string | undefined;
  for (let i = 0; i < 5; i++) {
    const r = await call<{ results: Block[]; has_more: boolean; next_cursor?: string }>(
      "Notion",
      `${NOTION}/blocks/${encodeURIComponent(pid)}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ""}`,
      authOf(cfg),
      { headers: nh },
      signal
    );
    lines.push(...r.results.map(blockText));
    if (!r.has_more || !r.next_cursor) break;
    cursor = r.next_cursor;
  }
  return clip(lines.join("\n"), 40_000);
}

export async function notionCreatePage(cfg: NotionConfig, parentId: string, title: string, content: string, signal?: AbortSignal): Promise<string> {
  const paragraphs = content
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(0, 90)
    .map((p) => ({ object: "block", type: "paragraph", paragraph: { rich_text: [{ type: "text", text: { content: p.slice(0, 1900) } }] } }));
  const page = await call<NotionPage>(
    "Notion",
    `${NOTION}/pages`,
    authOf(cfg),
    { method: "POST", headers: nh, body: JSON.stringify({ parent: { page_id: parentId }, properties: { title: { title: [{ text: { content: title.slice(0, 200) } }] } }, children: paragraphs }) },
    signal
  );
  return `Created “${title}” (${page.id})${page.url ? `: ${page.url}` : ""}`;
}

/* ---------------- Linear ---------------- */

async function gql<T>(cfg: LinearConfig, query: string, variables: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  // personal API keys go in as they are; OAuth tokens as Bearer
  const token = cfg.token.trim();
  const init = { method: "POST", signal, body: JSON.stringify({ query, variables }) };
  if (!viaComposio(cfg) && !token) throw new WorkspaceError("Linear isn't connected — connect it in Settings → Connectors.");
  const res = viaComposio(cfg)
    ? await composioFetch(cfg.composioId!, "https://api.linear.app/graphql", { ...init, headers: { "content-type": "application/json" } })
    : await xfetch("https://api.linear.app/graphql", { ...init, headers: { "content-type": "application/json", authorization: token.startsWith("lin_api_") ? token : `Bearer ${token}` } });
  const j = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message: string }[] };
  if (!res.ok || j.errors?.length) throw new WorkspaceError(`Linear: ${j.errors?.[0]?.message ?? res.status}`);
  return j.data as T;
}

export async function linearTeams(cfg: LinearConfig, signal?: AbortSignal): Promise<string> {
  const d = await gql<{ teams: { nodes: { id: string; key: string; name: string }[] } }>(cfg, "{ teams { nodes { id key name } } }", {}, signal);
  return d.teams.nodes.map((t) => `- ${t.key} ${t.name} (team id ${t.id})`).join("\n") || "No teams.";
}

export async function linearIssues(cfg: LinearConfig, query: string, mine: boolean, signal?: AbortSignal): Promise<string> {
  const filter: Record<string, unknown> = {};
  if (mine) filter.assignee = { isMe: { eq: true } };
  if (query.trim()) filter.or = [{ title: { containsIgnoreCase: query.trim() } }, { description: { containsIgnoreCase: query.trim() } }];
  const d = await gql<{ issues: { nodes: { identifier: string; title: string; url: string; state?: { name: string }; assignee?: { name: string } }[] } }>(
    cfg,
    "query($filter: IssueFilter) { issues(first: 25, filter: $filter, orderBy: updatedAt) { nodes { identifier title url state { name } assignee { name } } } }",
    { filter },
    signal
  );
  return d.issues.nodes.map((i) => `- ${i.identifier} ${i.title} · ${i.state?.name ?? "?"}${i.assignee ? ` · ${i.assignee.name}` : ""} · ${i.url}`).join("\n") || "No issues found.";
}

export async function linearCreateIssue(cfg: LinearConfig, teamId: string, title: string, description: string, signal?: AbortSignal): Promise<string> {
  const d = await gql<{ issueCreate: { success: boolean; issue?: { identifier: string; url: string } } }>(
    cfg,
    "mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { identifier url } } }",
    { input: { teamId, title, description } },
    signal
  );
  if (!d.issueCreate.success || !d.issueCreate.issue) throw new WorkspaceError("Linear didn't create the issue.");
  return `Created ${d.issueCreate.issue.identifier}: ${d.issueCreate.issue.url}`;
}

/* ---------------- Discord ---------------- */

/** a message to the channel chosen when Discord was connected (its webhook) */
export async function discordPost(cfg: DiscordConfig, content: string, signal?: AbortSignal): Promise<string> {
  if (!/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(cfg.webhook.trim())) throw new WorkspaceError("Discord has no channel to post to — connect it again and pick a channel.");
  const res = await xfetch(`${cfg.webhook.trim()}?wait=true`, { method: "POST", signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ content: content.slice(0, 2000), allowed_mentions: { parse: [] } }) });
  if (!res.ok) throw new WorkspaceError(`Discord ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return `Posted to ${cfg.webhookName ? `#${cfg.webhookName}` : "the Discord channel"}.`;
}

export async function discordServers(cfg: DiscordConfig, signal?: AbortSignal): Promise<string> {
  const r = await call<{ id: string; name: string; owner?: boolean }[]>("Discord", "https://discord.com/api/users/@me/guilds", authOf(cfg), {}, signal);
  return r.map((g) => `- ${g.name}${g.owner ? " (owner)" : ""}`).join("\n") || "No servers.";
}

/* ---------------- who's connected (v7.8, for Settings) ---------------- */

export async function notionWho(cfg: NotionConfig, signal?: AbortSignal): Promise<string> {
  const me = await call<{ name?: string; bot?: { workspace_name?: string } }>("Notion", `${NOTION}/users/me`, authOf(cfg), { headers: { "notion-version": "2022-06-28" } }, signal);
  return me.bot?.workspace_name || me.name || "";
}
export async function linearWho(cfg: LinearConfig, signal?: AbortSignal): Promise<string> {
  const d = await gql<{ viewer: { name?: string; email?: string } }>(cfg, "{ viewer { name email } }", {}, signal);
  return d.viewer.email || d.viewer.name || "";
}
export async function discordWho(cfg: DiscordConfig, signal?: AbortSignal): Promise<string> {
  const me = await call<{ username?: string; global_name?: string }>("Discord", "https://discord.com/api/users/@me", authOf(cfg), {}, signal);
  return me.global_name || me.username || "";
}
