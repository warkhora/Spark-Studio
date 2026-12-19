/* ============================================================
   Spark Studio — 1-click connectors through Composio managed OAuth (v7.8)
   (Vercel Function, Node.js runtime).

   The COMPOSIO_API_KEY lives only here, in the Vercel project's environment variables.
   Each Spark install has a secret user id of its own ("spark_" + 32 random characters):
   holding it is what lets an install see and use its connections, so it never leaves
   that install and this function only ever acts for the user id it is given.

   GET  /api/composio                               → { ready, toolkits }
   POST /api/composio { action: "status", user }    → { accounts: [{ id, toolkit, status }] }
   POST /api/composio { action: "link", user, toolkit, callback? }
                                                    → { url, account }: the sign-in page to open
   POST /api/composio { action: "proxy", user, account, url, method, body?, base64?, contentType?, headers? }
                                                    → { status, data, contentType }: the service's answer;
                                                      Composio adds the account's credentials
   POST /api/composio { action: "disconnect", user, account } → { ok }
   POST /api/composio { action: "toolkit", toolkit } → what Composio's managed sign-in asks for
   ============================================================ */

const BASE = "https://backend.composio.dev/api/v3.1";

/** the services Spark has tools for, by Composio toolkit slug */
const TOOLKITS = ["github", "gmail", "googledrive", "notion", "linear", "discord"] as const;
type Toolkit = (typeof TOOLKITS)[number];
/** the hosts each toolkit's proxied requests may go to */
const HOSTS: Record<Toolkit, RegExp> = {
  github: /^https:\/\/api\.github\.com\//,
  gmail: /^https:\/\/gmail\.googleapis\.com\/gmail\/v1\//,
  googledrive: /^https:\/\/www\.googleapis\.com\/(upload\/)?drive\/v3\//,
  notion: /^https:\/\/api\.notion\.com\/v1\//,
  linear: /^https:\/\/api\.linear\.app\/graphql$/,
  discord: /^https:\/\/discord\.com\/api\/(v\d+\/)?/,
};
/** where Composio may send the browser back to once someone has signed in */
const CALLBACKS = [/^http:\/\/127\.0\.0\.1:4281[345]\/composio\/callback$/, /^sparkstudio:\/\/composio\/callback$/, /^https:\/\/sparkstudioai\.vercel\.app\/(\?|#|$)/];
/** request headers a tool may set; Composio supplies the authorization */
const HEADERS = new Set(["accept", "content-type", "notion-version", "x-github-api-version"]);
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

const isToolkit = (t: unknown): t is Toolkit => typeof t === "string" && (TOOLKITS as readonly string[]).includes(t);
const isUser = (u: unknown): u is string => typeof u === "string" && /^spark_[A-Za-z0-9_-]{32,64}$/.test(u);
const isAccount = (a: unknown): a is string => typeof a === "string" && /^[A-Za-z0-9_-]{4,80}$/.test(a);
/** the key as set in Vercel; a value pasted with its name in front ("COMPOSIO_API_KEY=…") or in quotes still works */
const key = () =>
  (process.env.COMPOSIO_API_KEY ?? "")
    .trim()
    .replace(/^(export\s+)?COMPOSIO_API_KEY\s*[=:]\s*/i, "")
    .replace(/^["']|["']$/g, "")
    .trim();

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const fail = (status: number, error: string, message: string) => json(status, { error, message });

class Upstream extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function composio<T>(path: string, init: { method?: string; body?: unknown; query?: Record<string, string | string[]> } = {}): Promise<T> {
  const u = new URL(BASE + path);
  for (const [k, v] of Object.entries(init.query ?? {})) for (const x of Array.isArray(v) ? v : [v]) u.searchParams.append(k, x);
  let res: Response;
  try {
    res = await fetch(u, {
      method: init.method ?? "GET",
      headers: { "x-api-key": key(), ...(init.body !== undefined ? { "content-type": "application/json" } : {}) },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    throw new Upstream(502, "Couldn't reach Composio.");
  }
  const text = await res.text();
  let j: any = {};
  try {
    j = text ? JSON.parse(text) : {};
  } catch {
    /* not JSON */
  }
  if (!res.ok) throw new Upstream(res.status, String(j?.error?.message ?? j?.message ?? text.slice(0, 300) ?? `Composio ${res.status}`));
  return j as T;
}

/* ---------------- auth configs: one Composio-managed config per toolkit ---------------- */

const configs = new Map<Toolkit, Promise<string>>();
function authConfig(t: Toolkit): Promise<string> {
  let p = configs.get(t);
  if (!p) {
    p = (async () => {
      const list = await composio<{ items: { id: string; status: string; is_composio_managed?: boolean; toolkit: { slug: string } }[] }>("/auth_configs", { query: { toolkit_slug: t, is_composio_managed: "true", limit: "50" } });
      const found = list.items.find((c) => c.toolkit.slug === t && c.is_composio_managed && c.status === "ENABLED");
      if (found) return found.id;
      const made = await composio<{ auth_config: { id: string } }>("/auth_configs", { method: "POST", body: { toolkit: { slug: t }, auth_config: { type: "use_composio_managed_auth", name: `Spark Studio ${t}` } } });
      return made.auth_config.id;
    })();
    p.catch(() => configs.delete(t));
    configs.set(t, p);
  }
  return p;
}

interface Account {
  id: string;
  status: string;
  toolkit: { slug: string };
  created_at?: string;
}
async function accountsOf(user: string, ids?: string[]): Promise<Account[]> {
  const q: Record<string, string | string[]> = { user_ids: user, limit: "100", order_by: "created_at", order_direction: "desc" };
  if (ids) q.connected_account_ids = ids;
  const r = await composio<{ items: Account[] }>("/connected_accounts", { query: q });
  return r.items.filter((a) => isToolkit(a.toolkit?.slug));
}
/** the account, if it's this user's */
async function owned(user: string, account: string): Promise<Account | null> {
  return (await accountsOf(user, [account])).find((a) => a.id === account) ?? null;
}

/* ---------------- actions ---------------- */

async function proxy(b: Record<string, unknown>): Promise<Response> {
  const { user, account } = b;
  if (!isUser(user) || !isAccount(account)) return fail(400, "invalid_request", "A Spark user id and a connected account are needed.");
  const url = typeof b.url === "string" ? b.url : "";
  const method = typeof b.method === "string" ? b.method.toUpperCase() : "GET";
  if (!METHODS.has(method)) return fail(400, "invalid_request", "That request method isn't allowed.");
  const acc = await owned(user, account);
  if (!acc) return fail(404, "not_found", "That connection isn't one of yours, or it's gone. Connect it again in Settings → Connectors.");
  if (acc.status !== "ACTIVE") return fail(409, "not_active", `The ${acc.toolkit.slug} connection is ${acc.status.toLowerCase()}. Connect it again in Settings → Connectors.`);
  const t = acc.toolkit.slug as Toolkit;
  if (!HOSTS[t].test(url)) return fail(400, "invalid_request", `That address isn't part of ${t}'s API.`);

  const parameters: { name: string; value: string; type: "header" | "query" }[] = [];
  for (const [k, v] of Object.entries((b.headers as Record<string, unknown>) ?? {})) if (HEADERS.has(k.toLowerCase()) && typeof v === "string" && v.length < 300) parameters.push({ name: k, value: v, type: "header" });
  const body: Record<string, unknown> = { connected_account_id: account, user_id: user, endpoint: url, method, parameters };
  if (typeof b.base64 === "string") body.binary_body = { base64: b.base64, content_type: typeof b.contentType === "string" ? b.contentType : "application/octet-stream" };
  else if (b.body !== undefined && b.body !== null) body.body = b.body;

  const r = await composio<{ data?: unknown; binary_data?: { url: string; content_type: string; size: number }; status: number; headers?: Record<string, string> }>("/tools/execute/proxy", { method: "POST", body });
  const headers = Object.fromEntries(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  if (r.binary_data?.url) {
    // a file: fetched here so the app gets the bytes, capped at 4 MB
    const f = await fetch(r.binary_data.url, { signal: AbortSignal.timeout(25_000) }).catch(() => null);
    if (!f?.ok) return fail(502, "upstream_unreachable", "Couldn't fetch the file from Composio.");
    const bytes = new Uint8Array(await f.arrayBuffer()).slice(0, 4 * 1024 * 1024);
    return json(200, { status: r.status, base64: Buffer.from(bytes).toString("base64"), contentType: r.binary_data.content_type });
  }
  return json(200, { status: r.status, data: r.data ?? null, contentType: headers["content-type"] ?? "application/json" });
}

async function handle(req: Request): Promise<Response> {
  if (req.method === "GET") return json(200, { ready: !!key(), toolkits: TOOLKITS });
  if (req.method !== "POST") return fail(405, "method_not_allowed", "Use GET or POST.");
  if (!key()) return fail(501, "not_configured", "Composio isn't set up on this server (COMPOSIO_API_KEY).");
  const raw = await req.text();
  if (raw.length > 6 * 1024 * 1024) return fail(413, "too_large", "That request is too large.");
  let b: Record<string, unknown>;
  try {
    b = JSON.parse(raw);
  } catch {
    return fail(400, "invalid_request", "The body must be JSON.");
  }

  try {
    switch (b.action) {
      case "status": {
        if (!isUser(b.user)) return fail(400, "invalid_request", "A Spark user id is needed.");
        const list = await accountsOf(b.user);
        return json(200, { accounts: list.map((a) => ({ id: a.id, toolkit: a.toolkit.slug, status: a.status, created: a.created_at ?? null })) });
      }
      case "link": {
        if (!isUser(b.user) || !isToolkit(b.toolkit)) return fail(400, "invalid_request", "A Spark user id and a supported service are needed.");
        const callback = typeof b.callback === "string" && CALLBACKS.some((r) => r.test(b.callback as string)) ? b.callback : undefined;
        const ac = await authConfig(b.toolkit);
        // one live connection per service: an older one goes once the new one is made
        const r = await composio<{ redirect_url: string; connected_account_id: string }>("/connected_accounts/link", { method: "POST", body: { auth_config_id: ac, user_id: b.user, ...(callback ? { callback_url: callback } : {}) } }).catch(async (e) => {
          if (!(e instanceof Upstream) || e.status !== 400 || !/already|exist|duplicate/i.test(e.message)) throw e;
          for (const a of await accountsOf(b.user as string)) if (a.toolkit.slug === b.toolkit) await composio(`/connected_accounts/${encodeURIComponent(a.id)}`, { method: "DELETE" }).catch(() => undefined);
          return composio<{ redirect_url: string; connected_account_id: string }>("/connected_accounts/link", { method: "POST", body: { auth_config_id: ac, user_id: b.user, ...(callback ? { callback_url: callback } : {}) } });
        });
        return json(200, { url: r.redirect_url, account: r.connected_account_id });
      }
      case "proxy":
        return await proxy(b);
      case "disconnect": {
        if (!isUser(b.user) || !isAccount(b.account)) return fail(400, "invalid_request", "A Spark user id and a connected account are needed.");
        if (!(await owned(b.user, b.account))) return json(200, { ok: true });
        await composio(`/connected_accounts/${encodeURIComponent(b.account)}`, { method: "DELETE" });
        return json(200, { ok: true });
      }
      case "toolkit": {
        if (!isToolkit(b.toolkit)) return fail(400, "invalid_request", "A supported service is needed.");
        const t = await composio<Record<string, any>>(`/toolkits/${b.toolkit}`);
        return json(200, { slug: b.toolkit, managed: t.composio_managed_auth_schemes ?? null, auth: (t.auth_config_details ?? []).map((d: any) => ({ mode: d.mode, scopes: d.fields?.auth_config_creation?.optional?.find?.((f: any) => f.name === "scopes")?.default ?? null })) });
      }
      default:
        return fail(400, "invalid_request", "Unknown action.");
    }
  } catch (e) {
    if (e instanceof Upstream) return fail(e.status >= 500 ? 502 : e.status, "composio_error", e.message);
    return fail(500, "server_error", "Something went wrong talking to Composio.");
  }
}

export default { fetch: handle };
