/* Remote MCP client — talks to servers through the same-origin /api/mcp-proxy
   (MCP servers rarely send browser CORS headers). Session ids are kept in
   memory per server so stateful servers keep their context across calls. */

import { apiFetch } from "../platform";
import type { McpServerConfig, McpToolInfo } from "./types";

const sessions = new Map<string, string>();

export interface McpContent {
  text: string;
  images: { mime: string; dataUrl: string }[];
  isError: boolean;
}

const headerObj = (h: McpServerConfig["headers"]) => Object.fromEntries(h.filter((x) => x.key.trim()).map((x) => [x.key.trim(), x.value]));

async function proxy<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const res = await apiFetch("/api/mcp-proxy", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `MCP proxy failed (${res.status})`);
  return data;
}

export async function listMcpTools(server: McpServerConfig, signal?: AbortSignal): Promise<{ tools: McpToolInfo[]; serverName?: string }> {
  const r = await proxy<{ tools: McpToolInfo[]; sessionId?: string | null; serverInfo?: { name?: string } }>({ action: "list", url: server.url, headers: headerObj(server.headers) }, signal);
  if (r.sessionId) sessions.set(server.id, r.sessionId);
  const tools = (r.tools ?? [])
    .filter((t) => t && typeof t.name === "string")
    .map((t) => ({ name: t.name, description: t.description?.slice(0, 1200), inputSchema: t.inputSchema, annotations: t.annotations }));
  return { tools, serverName: r.serverInfo?.name };
}

/** convert an MCP CallToolResult into text + images */
export function mcpContent(result: any): McpContent {
  const out: McpContent = { text: "", images: [], isError: !!result?.isError };
  const parts: string[] = [];
  for (const c of Array.isArray(result?.content) ? result.content : []) {
    if (c?.type === "text" && typeof c.text === "string") parts.push(c.text);
    else if (c?.type === "image" && typeof c.data === "string") out.images.push({ mime: c.mimeType || "image/png", dataUrl: `data:${c.mimeType || "image/png"};base64,${c.data}` });
    else if (c?.type === "resource" && c.resource) parts.push(typeof c.resource.text === "string" ? `[resource ${c.resource.uri ?? ""}]\n${c.resource.text}` : `[binary resource ${c.resource.uri ?? ""} · ${c.resource.mimeType ?? ""}]`);
    else if (c?.type === "resource_link") parts.push(`[link] ${c.name ?? ""} ${c.uri ?? ""}`.trim());
    else if (c?.type === "audio") parts.push(`[audio · ${c.mimeType ?? ""}]`);
  }
  if (!parts.length && result?.structuredContent !== undefined) parts.push(JSON.stringify(result.structuredContent, null, 1));
  out.text = parts.join("\n\n") || (out.images.length ? `(${out.images.length} image(s))` : "(no content)");
  if (out.text.length > 40_000) out.text = `${out.text.slice(0, 40_000)}\n… [truncated]`;
  return out;
}

export async function callMcpTool(server: McpServerConfig, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpContent> {
  const r = await proxy<{ result: unknown; sessionId?: string | null }>(
    { action: "call", url: server.url, headers: headerObj(server.headers), sessionId: sessions.get(server.id) ?? null, tool, arguments: args },
    signal
  );
  if (r.sessionId) sessions.set(server.id, r.sessionId);
  else sessions.delete(server.id);
  return mcpContent(r.result);
}

export function forgetMcpSession(id: string) {
  sessions.delete(id);
}
