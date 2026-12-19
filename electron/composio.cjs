/* Spark Studio desktop — 1-click connectors through Composio (v7.8).

   This install's Composio user id ("spark_" + 32 random characters) is made once and kept
   encrypted with safeStorage (Windows DPAPI, the macOS Keychain, the Linux secret store) in
   userData/connectors.composio.bin. Spark's server holds the Composio key and acts only for
   the user id it's given, so the id is what keeps this install's connections its own.

   Connecting: Spark's server makes a Composio sign-in link that returns to
     http://127.0.0.1:42813/composio/callback   (then 42814, 42815 if one is taken)
   or, if all three are taken, sparkstudio://composio/callback. The app opens the link in the
   system browser and waits for the browser to come back, checking the connection's status
   every few seconds too, in case the browser never does. */

const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { randomBytes } = require("node:crypto");

const PORTS = [42813, 42814, 42815];
const CALLBACK = "/composio/callback";
const SCHEME_CALLBACK = "sparkstudio://composio/callback";
const TOOLKITS = new Set(["github", "gmail", "googledrive", "notion", "linear", "discord"]);
const NAMES = { github: "GitHub", gmail: "Gmail", googledrive: "Google Drive", notion: "Notion", linear: "Linear", discord: "Discord" };
const WAIT = 10 * 60_000;

const b64 = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const PAGE = (ok, text) =>
  `<!doctype html><meta charset="utf-8"><title>Spark Studio</title><style>body{font:16px system-ui,sans-serif;background:#111113;color:#ececf1;display:grid;place-items:center;height:100vh;margin:0}main{max-width:420px;text-align:center}b{display:block;font-size:20px;margin-bottom:8px;color:${ok ? "#34d399" : "#f87171"}}</style><main><b>${ok ? "Connected" : "Not connected"}</b>${esc(text)}</main>`;

function createComposio({ app, safeStorage, shell, web }) {
  const file = path.join(app.getPath("userData"), "connectors.composio.bin");
  let user = load();
  /** sign-ins waiting for the browser, by connected account id */
  const pending = new Map();

  function load() {
    try {
      if (!safeStorage.isEncryptionAvailable()) return "";
      const j = JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
      return typeof j.user === "string" && /^spark_[A-Za-z0-9_-]{32,64}$/.test(j.user) ? j.user : "";
    } catch {
      return "";
    }
  }
  /** this install's id; made on first use. Without OS encryption it lasts until the app quits */
  function userId() {
    if (user) return user;
    user = `spark_${b64(randomBytes(24))}`;
    if (safeStorage.isEncryptionAvailable()) {
      try {
        fs.writeFileSync(file, safeStorage.encryptString(JSON.stringify({ user })), { mode: 0o600 });
      } catch {
        /* kept for this session */
      }
    }
    return user;
  }

  async function call(body) {
    const res = await fetch(`${web}/api/composio`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(j.message || `Spark's connector service answered ${res.status}.`);
      err.code = j.error || String(res.status);
      throw err;
    }
    return j;
  }

  async function listen() {
    for (const port of PORTS) {
      const server = http.createServer();
      const ok = await new Promise((resolve) => {
        server.once("error", () => resolve(false));
        server.listen(port, "127.0.0.1", () => resolve(true));
      });
      if (ok) return { server, callback: `http://127.0.0.1:${port}${CALLBACK}` };
    }
    return null;
  }

  /** sparkstudio://composio/callback?status=…&connected_account_id=… */
  function handleUrl(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== "sparkstudio:" || u.hostname !== "composio") return false;
      const p = pending.get(u.searchParams.get("connected_account_id") || "");
      if (p) p.back(u.searchParams.get("status") || "");
      return true;
    } catch {
      return false;
    }
  }

  async function connect(toolkit) {
    if (!TOOLKITS.has(toolkit)) throw new Error("Unknown connector.");
    const name = NAMES[toolkit];
    const loop = await listen();
    const id = userId();
    let timer, poll;
    try {
      const link = await call({ action: "link", user: id, toolkit, callback: loop ? loop.callback : SCHEME_CALLBACK });
      const account = link.account;
      const status = await new Promise((resolve, reject) => {
        let done = false;
        const finish = (fn) => (v) => {
          if (done) return;
          done = true;
          fn(v);
        };
        const ok = finish(resolve), no = finish(reject);
        pending.set(account, { back: (s) => (/fail|error|cancel/i.test(s) ? no(new Error(`${name} sign-in was cancelled.`)) : check()) });
        timer = setTimeout(() => no(new Error(`${name} sign-in timed out.`)), WAIT);
        const check = async () => {
          const r = await call({ action: "status", user: id }).catch(() => null);
          const a = r?.accounts?.find((x) => x.id === account);
          if (a?.status === "ACTIVE") ok("ACTIVE");
          else if (a && /FAILED|EXPIRED|INACTIVE/.test(a.status)) no(new Error(`${name} sign-in didn't finish (${a.status.toLowerCase()}).`));
        };
        poll = setInterval(check, 3000);
        loop?.server.on("request", (req, res) => {
          const u = new URL(req.url || "/", loop.callback);
          if (u.pathname !== CALLBACK) return res.writeHead(404).end();
          const s = u.searchParams.get("status") || "";
          const failed = /fail|error|cancel/i.test(s);
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE(!failed, failed ? "Sign-in was cancelled. You can close this tab." : `You're connected to ${name}. You can close this tab and go back to Spark Studio.`));
          if (failed) no(new Error(`${name} sign-in was cancelled.`));
          else void check();
        });
        Promise.resolve(shell.openExternal(link.url)).catch(no);
      });
      return { toolkit, account, status };
    } finally {
      clearTimeout(timer);
      clearInterval(poll);
      for (const [k, p] of pending) if (p) pending.delete(k);
      if (loop) {
        loop.server.close();
        loop.server.closeAllConnections?.();
      }
    }
  }

  return { userId, connect, handleUrl };
}

module.exports = { createComposio };
