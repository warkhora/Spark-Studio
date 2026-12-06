/* Sign in with Google from the desktop: the consent page opens in the user's own
   browser (Google refuses embedded ones) and returns to a one-shot listener on
   127.0.0.1, with PKCE. Needs an OAuth client of type "Desktop app". */

const { createHash, randomBytes } = require("node:crypto");
const http = require("node:http");

const b64 = (buf) => Buffer.from(buf).toString("base64url");
const PAGE = (text) => `<!doctype html><meta charset="utf-8"><title>Spark Studio</title><body style="font:16px system-ui;display:grid;place-items:center;min-height:90vh;background:#111;color:#eee"><p>${text}</p>`;

async function googleSignIn({ clientId, clientSecret, scopes }, open) {
  clientId = String(clientId ?? "").trim();
  if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId)) throw new Error("That doesn't look like a Google OAuth Client ID (it ends in .apps.googleusercontent.com).");
  if (!Array.isArray(scopes) || !scopes.every((s) => /^(openid|email|https:\/\/www\.googleapis\.com\/auth\/[\w.]+)$/.test(s))) throw new Error("bad scopes");
  const verifier = b64(randomBytes(48));
  const state = b64(randomBytes(16));

  const server = http.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const redirect = `http://127.0.0.1:${server.address().port}`;
  let timer;
  try {
    const code = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Google sign-in timed out.")), 5 * 60_000);
      server.on("request", (req, res) => {
        const q = new URL(req.url, redirect).searchParams;
        if (q.get("state") !== state) return res.writeHead(404).end();
        const ok = !!q.get("code");
        res.writeHead(200, { "content-type": "text/html" }).end(PAGE(ok ? "You're signed in. You can close this tab and go back to Spark Studio." : "Sign-in was cancelled. You can close this tab."));
        if (ok) resolve(q.get("code"));
        else reject(new Error("Sign-in was cancelled."));
      });
      const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      auth.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: "code", scope: scopes.join(" "), state, code_challenge: b64(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256" }).toString();
      Promise.resolve(open(auth.toString())).catch(reject);
    });
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({ code, client_id: clientId, ...(clientSecret ? { client_secret: String(clientSecret).trim() } : {}), redirect_uri: redirect, grant_type: "authorization_code", code_verifier: verifier }),
    });
    const t = await res.json().catch(() => ({}));
    if (!res.ok || !t.access_token) throw new Error(t.error_description || t.error || `Google refused the sign-in (${res.status}).`);
    return { accessToken: t.access_token, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 };
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections?.();
  }
}

module.exports = { googleSignIn };
