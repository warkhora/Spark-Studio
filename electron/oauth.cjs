/* 1-click connectors (v7.7): sign in with the provider in the user's own browser and come
   straight back, OAuth 2.0 authorization code (+ PKCE where the provider supports it).

   Where the browser comes back to: a fixed loopback address, so it can be registered exactly
   with GitHub, Discord, Notion and Linear (they refuse random ports):
     http://127.0.0.1:42813/oauth/callback   (then 42814, 42815 if one is taken)
   and, if all three are busy, sparkstudio://oauth/callback (registered with the OS below).

   The client secrets never touch this app: the code goes to Spark's own exchange endpoint
   (/api/oauth/exchange on the website), which adds the secret and returns the tokens.
   Access and refresh tokens are kept here, encrypted with Electron safeStorage (DPAPI on
   Windows, the Keychain on a Mac), and refreshed in the background before they expire.
   The page only ever gets access tokens. */

const { createHash, randomBytes } = require("node:crypto");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const PORTS = [42813, 42814, 42815];
const CALLBACK = "/oauth/callback";
const SCHEME_REDIRECT = "sparkstudio://oauth/callback";
const REFRESH_EARLY = 5 * 60_000;

const PROVIDERS = {
  github: { name: "GitHub", auth: "https://github.com/login/oauth/authorize", pkce: true, scopes: ["repo", "read:user"] },
  google: { name: "Google", auth: "https://accounts.google.com/o/oauth2/v2/auth", pkce: true, scopes: ["openid", "email"], extra: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" } },
  notion: { name: "Notion", auth: "https://api.notion.com/v1/oauth/authorize", pkce: false, scopes: [], extra: { owner: "user" } },
  discord: { name: "Discord", auth: "https://discord.com/oauth2/authorize", pkce: false, scopes: ["identify", "webhook.incoming"] },
  linear: { name: "Linear", auth: "https://linear.app/oauth/authorize", pkce: true, scopes: ["read", "write"], scopeSep: "," },
};

/** Google: what may be asked for. Non-restricted by default (no paid CASA review); the full
    Gmail / Drive scopes work for an OAuth app in Testing mode (up to 100 test users) */
const GOOGLE_SCOPE = /^(openid|email|profile|https:\/\/www\.googleapis\.com\/auth\/(drive\.file|drive\.readonly|drive|gmail\.send|gmail\.compose|gmail\.readonly|gmail\.modify|userinfo\.email))$/;

const b64 = (buf) => Buffer.from(buf).toString("base64url");
const PAGE = (ok, text) =>
  `<!doctype html><meta charset="utf-8"><title>Spark Studio</title><body style="font:16px system-ui;display:grid;place-items:center;min-height:90vh;margin:0;background:#111;color:#eee"><div style="text-align:center"><div style="font-size:42px">${ok ? "✓" : "×"}</div><p>${text}</p></div>`;

function createOAuth({ app, safeStorage, shell, web, send }) {
  const file = path.join(app.getPath("userData"), "connectors.oauth.bin");
  /** provider → { access, refresh, expiresAt, scope, account, extra } */
  let store = load();
  const timers = new Map();
  /** sign-ins waiting for the browser: state → { resolve, reject } */
  const pending = new Map();
  let config = null; // { at, providers }

  /* ---------------- encrypted storage ---------------- */

  function load() {
    try {
      const raw = fs.readFileSync(file);
      if (!safeStorage.isEncryptionAvailable()) return {};
      const parsed = JSON.parse(safeStorage.decryptString(raw));
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  function save() {
    // without OS encryption nothing is written: the tokens last until the app quits
    if (!safeStorage.isEncryptionAvailable()) return;
    try {
      fs.writeFileSync(file, safeStorage.encryptString(JSON.stringify(store)), { mode: 0o600 });
    } catch {
      /* the next save tries again */
    }
  }

  /* ---------------- which connectors are set up ---------------- */

  async function providers(force = false) {
    if (!force && config && Date.now() - config.at < 10 * 60_000) return config.providers;
    const res = await fetch(`${web}/api/oauth/exchange`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Spark's sign-in service answered ${res.status}.`);
    const j = await res.json();
    config = { at: Date.now(), providers: j && typeof j.providers === "object" ? j.providers : {} };
    return config.providers;
  }

  async function exchange(body) {
    const res = await fetch(`${web}/api/oauth/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    });
    const t = await res.json().catch(() => ({}));
    if (!res.ok || typeof t.access_token !== "string") {
      const err = new Error(t.error_description || t.error || `Sign-in failed (${res.status}).`);
      err.code = t.error || String(res.status);
      throw err;
    }
    return t;
  }

  /* ---------------- the browser's way back ---------------- */

  /** the first free fixed port; null if all are taken */
  async function listen() {
    for (const port of PORTS) {
      const server = http.createServer();
      const ok = await new Promise((resolve) => {
        server.once("error", () => resolve(false));
        server.listen(port, "127.0.0.1", () => resolve(true));
      });
      if (ok) return { server, redirect: `http://127.0.0.1:${port}${CALLBACK}` };
    }
    return null;
  }

  /** sparkstudio://oauth/callback?code=…&state=… arrived (second instance or open-url) */
  function handleUrl(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== "sparkstudio:" || u.hostname !== "oauth" || u.pathname !== "/callback") return false;
      const p = pending.get(u.searchParams.get("state") || "");
      if (!p) return true;
      const code = u.searchParams.get("code");
      if (code) p.resolve(code);
      else p.reject(new Error(u.searchParams.get("error_description") || "Sign-in was cancelled."));
      return true;
    } catch {
      return false;
    }
  }

  /* ---------------- sign in ---------------- */

  async function connect(provider, opts = {}) {
    const spec = PROVIDERS[provider];
    if (!spec) throw new Error("Unknown connector.");
    const set = await providers(true).catch((e) => {
      throw new Error(`Couldn't reach Spark's sign-in service: ${e.message}`);
    });
    const clientId = set[provider]?.clientId;
    if (!clientId) {
      const err = new Error(`1-click sign-in for ${spec.name} isn't set up yet. Use Advanced / Custom token for now.`);
      err.code = "not_configured";
      throw err;
    }
    let scopes = spec.scopes;
    if (provider === "google") {
      const asked = Array.isArray(opts.scopes) ? opts.scopes.filter((s) => typeof s === "string" && GOOGLE_SCOPE.test(s)) : [];
      scopes = [...new Set([...spec.scopes, ...asked])];
    }
    const state = b64(randomBytes(24));
    const verifier = b64(randomBytes(48));
    const loop = await listen();
    const redirect = loop ? loop.redirect : SCHEME_REDIRECT;

    const auth = new URL(spec.auth);
    const q = { client_id: clientId, redirect_uri: redirect, response_type: "code", state, ...(spec.extra || {}) };
    if (scopes.length) q.scope = scopes.join(spec.scopeSep || " ");
    if (spec.pkce) Object.assign(q, { code_challenge: b64(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256" });
    auth.search = new URLSearchParams(q).toString();

    let timer;
    try {
      const code = await new Promise((resolve, reject) => {
        pending.set(state, { resolve, reject });
        timer = setTimeout(() => reject(new Error(`${spec.name} sign-in timed out.`)), 5 * 60_000);
        loop?.server.on("request", (req, res) => {
          const u = new URL(req.url || "/", redirect);
          if (u.pathname !== CALLBACK || u.searchParams.get("state") !== state) return res.writeHead(404).end();
          const c = u.searchParams.get("code");
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(
            PAGE(!!c, c ? `You're connected to ${spec.name}. You can close this tab and go back to Spark Studio.` : "Sign-in was cancelled. You can close this tab.")
          );
          if (c) resolve(c);
          else reject(new Error(u.searchParams.get("error_description") || "Sign-in was cancelled."));
        });
        Promise.resolve(shell.openExternal(auth.toString())).catch(reject);
      });
      const t = await exchange({ provider, grant_type: "authorization_code", code, redirect_uri: redirect, ...(spec.pkce ? { code_verifier: verifier } : {}) });
      const rec = {
        access: t.access_token,
        refresh: typeof t.refresh_token === "string" ? t.refresh_token : "",
        expiresAt: Number(t.expires_in) > 0 ? Date.now() + Number(t.expires_in) * 1000 : 0,
        scope: typeof t.scope === "string" ? t.scope : scopes.join(" "),
        account: "",
        extra: extraOf(provider, t),
      };
      rec.account = await whoami(provider, rec).catch(() => "");
      store[provider] = rec;
      save();
      schedule(provider);
      return publicOf(provider);
    } finally {
      clearTimeout(timer);
      pending.delete(state);
      if (loop) {
        loop.server.close();
        loop.server.closeAllConnections?.();
      }
    }
  }

  /** what a provider adds to its token answer that Spark needs */
  function extraOf(provider, t) {
    if (provider === "notion") return { workspace: String(t.workspace_name || ""), workspaceId: String(t.workspace_id || "") };
    if (provider === "discord" && t.webhook && typeof t.webhook.url === "string")
      return { webhook: t.webhook.url, channelId: String(t.webhook.channel_id || ""), guildId: String(t.webhook.guild_id || ""), webhookName: String(t.webhook.name || "") };
    return {};
  }

  /** a name to show for the connected account */
  async function whoami(provider, rec) {
    const auth = { authorization: `Bearer ${rec.access}` };
    const get = async (url, init = {}) => {
      const r = await fetch(url, { ...init, headers: { ...auth, ...(init.headers || {}) }, signal: AbortSignal.timeout(10_000) });
      return r.ok ? r.json() : {};
    };
    if (provider === "github") return (await get("https://api.github.com/user", { headers: { accept: "application/vnd.github+json", "user-agent": "SparkStudio" } })).login || "";
    if (provider === "google") return (await get("https://openidconnect.googleapis.com/v1/userinfo")).email || "";
    if (provider === "discord") return (await get("https://discord.com/api/users/@me")).username || "";
    if (provider === "notion") return rec.extra.workspace || "";
    if (provider === "linear") {
      const j = await get("https://api.linear.app/graphql", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: "{ viewer { name email } }" }) });
      return j?.data?.viewer?.email || j?.data?.viewer?.name || "";
    }
    return "";
  }

  /* ---------------- refresh ---------------- */

  function schedule(provider) {
    clearTimeout(timers.get(provider));
    const rec = store[provider];
    if (!rec || !rec.refresh || !rec.expiresAt) return;
    const wait = Math.max(5_000, rec.expiresAt - Date.now() - REFRESH_EARLY);
    // timers longer than ~24 days overflow; check again within a day
    timers.set(
      provider,
      setTimeout(() => void refresh(provider).catch(() => undefined), Math.min(wait, 24 * 3600_000))
    );
  }

  const inflight = new Map();
  function refresh(provider) {
    if (inflight.has(provider)) return inflight.get(provider);
    const run = (async () => {
      const rec = store[provider];
      if (!rec) throw new Error("Not connected.");
      if (!rec.refresh) return publicOf(provider);
      if (rec.expiresAt - Date.now() > REFRESH_EARLY) {
        schedule(provider);
        return publicOf(provider);
      }
      try {
        const t = await exchange({ provider, grant_type: "refresh_token", refresh_token: rec.refresh });
        rec.access = t.access_token;
        // providers that rotate refresh tokens send a new one; Google keeps the old
        if (typeof t.refresh_token === "string" && t.refresh_token) rec.refresh = t.refresh_token;
        rec.expiresAt = Number(t.expires_in) > 0 ? Date.now() + Number(t.expires_in) * 1000 : 0;
        save();
        schedule(provider);
        send({ type: "token", provider, ...publicOf(provider) });
        return publicOf(provider);
      } catch (e) {
        // revoked or expired for good: the user has to connect again
        if (e.code === "invalid_grant" || e.code === "400" || e.code === "401") {
          send({ type: "expired", provider, error: e.message });
        } else {
          // offline or the service hiccuped: try again in a minute
          clearTimeout(timers.get(provider));
          timers.set(provider, setTimeout(() => void refresh(provider).catch(() => undefined), 60_000));
        }
        throw e;
      }
    })().finally(() => inflight.delete(provider));
    inflight.set(provider, run);
    return run;
  }

  /* ---------------- what the page sees ---------------- */

  function publicOf(provider) {
    const r = store[provider];
    if (!r) return null;
    return { provider, accessToken: r.access, expiresAt: r.expiresAt || 0, account: r.account || "", scope: r.scope || "", refreshable: !!r.refresh, extra: r.extra || {} };
  }

  /** a usable access token, refreshed first if it's about to expire */
  async function token(provider) {
    const r = store[provider];
    if (!r) return null;
    if (r.refresh && r.expiresAt && r.expiresAt - Date.now() < REFRESH_EARLY) return refresh(provider);
    return publicOf(provider);
  }

  function all() {
    return Object.keys(store).map(publicOf).filter(Boolean);
  }

  function disconnect(provider) {
    clearTimeout(timers.get(provider));
    timers.delete(provider);
    delete store[provider];
    save();
  }

  // pick up where the last session left off: refresh what's due, schedule the rest
  for (const p of Object.keys(store)) {
    if (!PROVIDERS[p]) delete store[p];
    else schedule(p);
  }

  return {
    providers: async () => {
      const set = await providers().catch(() => ({}));
      return Object.keys(PROVIDERS).map((id) => ({ id, name: PROVIDERS[id].name, available: !!set[id], connected: !!store[id] }));
    },
    connect,
    token,
    all,
    disconnect,
    handleUrl,
    dispose: () => timers.forEach((t) => clearTimeout(t)),
  };
}

module.exports = { createOAuth, SCHEME: "sparkstudio" };
