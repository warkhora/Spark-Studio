/* ============================================================
   Connector configuration (Settings → Connectors).
   Secrets (PATs, keys, bridge token) live in the user's own browser
   storage next to their provider API keys — never on Spark's servers.
   ============================================================ */

import { isDesktop } from "../platform";

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; title?: string };
}

export interface McpServerConfig {
  id: string;
  name: string;
  url: string;
  /** extra request headers, e.g. Authorization: Bearer … */
  headers: { key: string; value: string }[];
  enabled: boolean;
  /** tools discovered by the last successful refresh */
  tools?: McpToolInfo[];
  checkedAt?: number;
  lastError?: string;
}

/** v7.7: how a connector got its token. "oauth": 1-click sign-in (desktop); the token is kept
    encrypted by the app, refreshed in the background, and never written to settings storage */
export type TokenSource = "oauth" | "manual" | "composio";
/** v7.8: "composio": 1-click sign-in through Composio. Composio keeps the credentials; requests go
    through Spark's server (api/composio.ts), named by the connected account id in `composioId` */
export const viaComposio = (c: { via?: TokenSource; composioId?: string }) => c.via === "composio" && !!c.composioId;

export interface GithubConfig {
  enabled: boolean;
  via?: TokenSource;
  token: string;
  composioId?: string;
  /** optional default "owner/repo" */
  defaultRepo: string;
  /** login of the token owner (filled by Test) */
  login?: string;
}

export interface SupabaseConfig {
  enabled: boolean;
  url: string;
  key: string;
  /** Postgres function used by supabase_run_sql (see Settings for the SQL) */
  sqlFunction: string;
}

export interface GoogleConfig {
  enabled: boolean;
  via?: TokenSource;
  /** the scopes granted (1-click sign-in); undefined for pasted tokens */
  scope?: string;
  /** 1-click sign-in asks for the full Gmail and Drive scopes (works in Google Cloud Testing mode) */
  fullAccess?: boolean;
  /** OAuth 2.0 Client ID for Sign in with Google (type "Desktop app" in the desktop app, else "Web application") */
  clientId: string;
  /** desktop app only: the secret that belongs to a "Desktop app" OAuth client */
  clientSecret?: string;
  /** current OAuth access token (from sign-in, or pasted) */
  accessToken: string;
  /** ms epoch; unknown for pasted tokens */
  expiresAt?: number;
  /** account email (filled by Test / sign-in) */
  email?: string;
  /** Composio connected accounts: Gmail and Drive are separate services there */
  composioIds?: { gmail?: string; drive?: string };
  gmail: boolean;
  drive: boolean;
}

/** Notion, Linear, Discord (v7.7): 1-click sign-in, or a token pasted under Advanced */
export interface NotionConfig {
  enabled: boolean;
  via?: TokenSource;
  /** OAuth access token or an internal integration secret */
  token: string;
  composioId?: string;
  workspace?: string;
}
export interface LinearConfig {
  enabled: boolean;
  via?: TokenSource;
  /** OAuth access token or a personal API key */
  token: string;
  composioId?: string;
  expiresAt?: number;
  account?: string;
}
export interface DiscordConfig {
  enabled: boolean;
  via?: TokenSource;
  token: string;
  composioId?: string;
  expiresAt?: number;
  account?: string;
  /** the channel webhook chosen during sign-in (or pasted): where discord_post_message posts */
  webhook: string;
  webhookName?: string;
}

/** a stdio MCP server launched by the Local Bridge on the user's machine */
export interface LocalMcpConfig {
  id: string;
  name: string;
  command: string;
  /** space-separated; quote arguments containing spaces */
  args: string;
  enabled: boolean;
  tools?: McpToolInfo[];
  lastError?: string;
}

export interface BridgeConfig {
  enabled: boolean;
  url: string;
  token: string;
  mcpServers: LocalMcpConfig[];
}

export interface ConnectorSettings {
  mcp: McpServerConfig[];
  github: GithubConfig;
  supabase: SupabaseConfig;
  google: GoogleConfig;
  notion: NotionConfig;
  linear: LinearConfig;
  discord: DiscordConfig;
  bridge: BridgeConfig;
}

export const BRIDGE_DEFAULT_URL = "http://127.0.0.1:4311";

/** the desktop app's bridge is built in: no URL or pairing token, and on unless turned off */
export const BUILTIN_BRIDGE_TOKEN = "built-in";

export const DEFAULT_CONNECTORS: ConnectorSettings = {
  mcp: [],
  github: { enabled: false, token: "", defaultRepo: "" },
  supabase: { enabled: false, url: "", key: "", sqlFunction: "exec_sql" },
  google: { enabled: false, clientId: "", accessToken: "", gmail: true, drive: true },
  notion: { enabled: false, token: "" },
  linear: { enabled: false, token: "" },
  discord: { enabled: false, token: "", webhook: "" },
  bridge: { enabled: isDesktop, url: BRIDGE_DEFAULT_URL, token: isDesktop ? BUILTIN_BRIDGE_TOKEN : "", mcpServers: [] },
};

export function normalizeConnectors(raw: Partial<ConnectorSettings> | undefined): ConnectorSettings {
  const r = raw ?? {};
  return {
    mcp: Array.isArray(r.mcp) ? r.mcp.filter((m) => m && typeof m.url === "string").map((m) => ({ ...m, headers: Array.isArray(m.headers) ? m.headers : [] })) : [],
    github: { ...DEFAULT_CONNECTORS.github, ...(r.github ?? {}) },
    supabase: { ...DEFAULT_CONNECTORS.supabase, ...(r.supabase ?? {}) },
    google: { ...DEFAULT_CONNECTORS.google, ...(r.google ?? {}) },
    notion: { ...DEFAULT_CONNECTORS.notion, ...(r.notion ?? {}) },
    linear: { ...DEFAULT_CONNECTORS.linear, ...(r.linear ?? {}) },
    discord: { ...DEFAULT_CONNECTORS.discord, ...(r.discord ?? {}) },
    bridge: {
      ...DEFAULT_CONNECTORS.bridge,
      ...(r.bridge ?? {}),
      // settings brought over from the web version: switch to the built-in bridge
      ...(isDesktop ? { token: BUILTIN_BRIDGE_TOKEN, enabled: r.bridge?.token === BUILTIN_BRIDGE_TOKEN ? r.bridge.enabled : true } : {}),
      mcpServers: Array.isArray(r.bridge?.mcpServers) ? r.bridge!.mcpServers : [],
    },
  };
}

export interface BridgeStatus {
  state: "off" | "checking" | "online" | "offline" | "unauthorized";
  version?: string;
  platform?: string;
  cwd?: string;
  error?: string;
}

/** what is saved to disk: tokens from 1-click sign-in stay with the app's encrypted store */
export function withoutOAuthTokens(c: ConnectorSettings): ConnectorSettings {
  let out = c;
  if (c.github.via === "oauth") out = { ...out, github: { ...out.github, token: "" } };
  if (c.google.via === "oauth") out = { ...out, google: { ...out.google, accessToken: "" } };
  if (c.notion.via === "oauth") out = { ...out, notion: { ...out.notion, token: "" } };
  if (c.linear.via === "oauth") out = { ...out, linear: { ...out.linear, token: "" } };
  if (c.discord.via === "oauth") out = { ...out, discord: { ...out.discord, token: "", webhook: "" } };
  return out;
}


/** a connector that can make requests: a token, or a Composio connection */
export const githubLive = (g: GithubConfig) => !!g.token.trim() || viaComposio(g);
export const googleLive = (g: GoogleConfig) => !!g.accessToken.trim() || (g.via === "composio" && !!(g.composioIds?.gmail || g.composioIds?.drive));
export const notionLive = (n: NotionConfig) => !!n.token.trim() || viaComposio(n);
export const linearLive = (l: LinearConfig) => !!l.token.trim() || viaComposio(l);
