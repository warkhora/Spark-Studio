/* ============================================================
   Spark Studio — 1-click connectors: the OAuth 2.0 token exchange
   (Vercel Function, Node.js runtime).

   GET  /api/oauth/exchange
        → { providers: { github: { clientId }, ... } }: the connectors that are set up.
   POST /api/oauth/exchange  { provider, grant_type: "authorization_code", code, code_verifier?, redirect_uri }
   POST /api/oauth/exchange  { provider, grant_type: "refresh_token", refresh_token }
        → the provider's token response (access_token, refresh_token, expires_in, ...).

   Why it exists: GitHub, Notion, Discord and Linear only hand out tokens to a client that
   proves its client secret, and a secret can't ship inside a desktop app. The secrets stay
   here, in the Vercel project's environment variables:

     OAUTH_<PROVIDER>_CLIENT_ID and OAUTH_<PROVIDER>_CLIENT_SECRET
     (PROVIDER = GITHUB, GOOGLE, NOTION, DISCORD, LINEAR)

   Nothing is stored: the code or refresh token comes in, the provider's answer goes back to
   the Spark Studio app that asked, and the tokens live encrypted on that computer.
   Codes are only exchanged for Spark's own fixed redirect addresses (the loopback ports and
   sparkstudio://), so this can't be used to finish someone else's sign-in elsewhere.
   ============================================================ */

type Provider = "github" | "google" | "notion" | "discord" | "linear";

interface Spec {
  token: string;
  /** how the client proves itself: form fields, or HTTP Basic (Notion) */
  auth: "form" | "basic";
  /** request body: form-encoded, or JSON (Notion) */
  body: "form" | "json";
}

const SPECS: Record<Provider, Spec> = {
  github: { token: "https://github.com/login/oauth/access_token", auth: "form", body: "form" },
  google: { token: "https://oauth2.googleapis.com/token", auth: "form", body: "form" },
  notion: { token: "https://api.notion.com/v1/oauth/token", auth: "basic", body: "json" },
  discord: { token: "https://discord.com/api/oauth2/token", auth: "form", body: "form" },
  linear: { token: "https://api.linear.app/oauth/token", auth: "form", body: "form" },
};

const REDIRECTS = new Set(["http://127.0.0.1:42813/oauth/callback", "http://127.0.0.1:42814/oauth/callback", "http://127.0.0.1:42815/oauth/callback", "sparkstudio://oauth/callback"]);

const isProvider = (p: unknown): p is Provider => typeof p === "string" && p in SPECS;
const env = (p: Provider, k: "CLIENT_ID" | "CLIENT_SECRET") => (process.env[`OAUTH_${p.toUpperCase()}_${k}`] ?? "").trim();
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const str = (v: unknown, max = 4096) => (typeof v === "string" && v.length <= max ? v : "");

async function handle(req: Request): Promise<Response> {
  if (req.method === "GET") {
    const providers: Record<string, { clientId: string }> = {};
    for (const p of Object.keys(SPECS) as Provider[]) {
      const id = env(p, "CLIENT_ID");
      if (id && env(p, "CLIENT_SECRET")) providers[p] = { clientId: id };
    }
    return new Response(JSON.stringify({ providers }), { headers: { "content-type": "application/json", "cache-control": "public, max-age=300" } });
  }
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });

  const raw = await req.text();
  if (raw.length > 16_384) return json(413, { error: "too_large" });
  let b: Record<string, unknown>;
  try {
    b = JSON.parse(raw);
  } catch {
    return json(400, { error: "invalid_request", error_description: "Expected JSON." });
  }
  const provider = b.provider;
  if (!isProvider(provider)) return json(400, { error: "invalid_request", error_description: "Unknown provider." });
  const clientId = env(provider, "CLIENT_ID");
  const secret = env(provider, "CLIENT_SECRET");
  if (!clientId || !secret) return json(501, { error: "not_configured", error_description: `The ${provider} connector isn't set up on this server yet.` });

  const grant = b.grant_type;
  const fields: Record<string, string> = {};
  if (grant === "authorization_code") {
    const code = str(b.code);
    const redirect = str(b.redirect_uri, 200);
    if (!code) return json(400, { error: "invalid_request", error_description: "Missing code." });
    if (!REDIRECTS.has(redirect)) return json(400, { error: "invalid_request", error_description: "That redirect address isn't one of Spark Studio's." });
    fields.grant_type = "authorization_code";
    fields.code = code;
    fields.redirect_uri = redirect;
    const verifier = str(b.code_verifier, 200);
    if (verifier) fields.code_verifier = verifier;
  } else if (grant === "refresh_token") {
    const rt = str(b.refresh_token);
    if (!rt) return json(400, { error: "invalid_request", error_description: "Missing refresh_token." });
    fields.grant_type = "refresh_token";
    fields.refresh_token = rt;
  } else {
    return json(400, { error: "unsupported_grant_type" });
  }

  const spec = SPECS[provider];
  const headers: Record<string, string> = { accept: "application/json" };
  if (spec.auth === "basic") headers.authorization = `Basic ${Buffer.from(`${clientId}:${secret}`).toString("base64")}`;
  else Object.assign(fields, { client_id: clientId, client_secret: secret });
  let body: string;
  if (spec.body === "json") {
    headers["content-type"] = "application/json";
    body = JSON.stringify(fields);
  } else {
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(fields).toString();
  }

  let res: Response;
  try {
    res = await fetch(spec.token, { method: "POST", headers, body, signal: AbortSignal.timeout(20_000) });
  } catch {
    return json(502, { error: "upstream_unreachable", error_description: `Couldn't reach ${provider}.` });
  }
  const text = await res.text();
  let t: Record<string, unknown> = {};
  try {
    t = JSON.parse(text);
  } catch {
    // GitHub answers form-encoded when Accept is ignored
    t = Object.fromEntries(new URLSearchParams(text));
  }
  // GitHub reports errors with a 200
  if (!res.ok || typeof t.access_token !== "string" || !t.access_token) {
    return json(res.ok ? 400 : res.status, { error: str(t.error, 200) || "exchange_failed", error_description: str(t.error_description, 500) || `${provider} refused the token request (${res.status}).` });
  }
  return json(200, t);
}

export default { fetch: handle };
