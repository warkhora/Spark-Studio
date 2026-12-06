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

export interface GithubConfig {
  enabled: boolean;
  token: string;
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
  gmail: boolean;
  drive: boolean;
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
  bridge: { enabled: isDesktop, url: BRIDGE_DEFAULT_URL, token: isDesktop ? BUILTIN_BRIDGE_TOKEN : "", mcpServers: [] },
};

export function normalizeConnectors(raw: Partial<ConnectorSettings> | undefined): ConnectorSettings {
  const r = raw ?? {};
  return {
    mcp: Array.isArray(r.mcp) ? r.mcp.filter((m) => m && typeof m.url === "string").map((m) => ({ ...m, headers: Array.isArray(m.headers) ? m.headers : [] })) : [],
    github: { ...DEFAULT_CONNECTORS.github, ...(r.github ?? {}) },
    supabase: { ...DEFAULT_CONNECTORS.supabase, ...(r.supabase ?? {}) },
    google: { ...DEFAULT_CONNECTORS.google, ...(r.google ?? {}) },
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
