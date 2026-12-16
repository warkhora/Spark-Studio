/* Signing in to a Spark account with Google.

   Google refuses embedded windows, and app:// can't be an OAuth origin. So a one-shot
   page on http://localhost (an authorised Firebase domain) opens in the user's own
   browser, signs in there, and hands the Google credential back to this process.

   The page lives under an unguessable path and only its own origin may post to it, so
   no other site or program can slip in a sign-in of its own. The server listens on the
   loopback address and answers the page however the browser names it (localhost or
   127.0.0.1), with CORS headers for exactly that origin and a preflight answer, so the
   credential always gets through. The page allows its Google popup to keep a handle on it
   (Cross-Origin-Opener-Policy: same-origin-allow-popups): without that, Chrome blocks the
   popup.closed checks Firebase makes and logs cross-origin errors. */

const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const TIMEOUT = 5 * 60_000;
const PAGE = fs.readFileSync(path.join(__dirname, "account.html"));

let cancel = null;

function checkConfig(c) {
  const ok =
    c && /^[\w-]{20,80}$/.test(c.apiKey) && /^[a-z0-9.-]+$/i.test(c.authDomain) && /^[a-z0-9-]+$/.test(c.projectId) && (c.emulator === undefined || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(c.emulator));
  if (!ok) throw new Error("bad sign-in configuration");
  return { apiKey: c.apiKey, authDomain: c.authDomain, projectId: c.projectId, emulator: c.emulator };
}

function readBody(req, max = 32_768) {
  return new Promise((resolve, reject) => {
    let s = "";
    req.setEncoding("utf8");
    req.on("data", (d) => {
      s += d;
      if (s.length > max) reject(new Error("too large"));
    });
    req.on("end", () => resolve(s));
    req.on("error", reject);
  });
}

const token = (v) => (typeof v === "string" && v.length < 8192 ? v : "");

async function run(config, open) {
  const key = randomBytes(24).toString("base64url");
  const server = http.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  const host = `localhost:${port}`;
  const origin = `http://${host}`;
  /** the same page, however the browser names the loopback address */
  const hosts = new Set([host, `127.0.0.1:${port}`]);
  const origins = new Set([...hosts].map((h) => `http://${h}`));
  const base = `/${key}/`;
  let timer;
  let mine;
  try {
    return await new Promise((resolve, reject) => {
      mine = cancel = () => reject(Object.assign(new Error("Sign-in was cancelled."), { cancelled: true }));
      timer = setTimeout(() => reject(new Error("Google sign-in took too long. Try again.")), TIMEOUT);

      const send = (res, status, type, body, done, extra = {}) =>
        res
          .writeHead(status, {
            ...(type ? { "content-type": type } : {}),
            "cache-control": "no-store",
            "referrer-policy": "strict-origin",
            "x-frame-options": "DENY",
            "x-content-type-options": "nosniff",
            "cross-origin-opener-policy": "same-origin-allow-popups",
            ...extra,
          })
          .end(body, done);

      server.on("request", async (req, res) => {
        try {
          if (!hosts.has(String(req.headers.host)) || !req.url.startsWith(base)) return send(res, 404, "text/plain", "not found");
          const name = req.url.slice(base.length).split("?")[0];
          // CORS for the page's own origin only, never "*"
          const from = String(req.headers.origin ?? "");
          const cors = origins.has(from) ? { "access-control-allow-origin": from, "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type", "access-control-max-age": "600", vary: "Origin" } : { vary: "Origin" };
          if (req.method === "OPTIONS") return send(res, origins.has(from) ? 204 : 403, "", undefined, undefined, cors);
          if (req.method === "GET") {
            // Firebase authorises localhost, not 127.0.0.1: the sign-in page always runs on localhost
            if (name === "" && req.headers.host !== host) return send(res, 302, "text/plain", "", undefined, { location: origin + base });
            if (name === "") return send(res, 200, "text/html; charset=utf-8", PAGE);
            if (name === "signin.js") return send(res, 200, "text/javascript; charset=utf-8", fs.readFileSync(path.join(__dirname, "server", "signin.js")));
            if (name === "icon.png") return send(res, 200, "image/png", fs.readFileSync(path.join(__dirname, "assets", "icon.png")));
            if (name === "config") return send(res, 200, "application/json", JSON.stringify(config), undefined, cors);
          }
          if (req.method === "POST" && name === "done" && origins.has(from)) {
            const b = JSON.parse(await readBody(req));
            const data = { idToken: token(b.idToken), accessToken: token(b.accessToken) };
            if (!data.idToken && !data.accessToken) return send(res, 400, "text/plain", "no credential", undefined, cors);
            // answer first: the server closes as soon as this resolves
            return send(res, 204, "", undefined, () => resolve(data), cors);
          }
          send(res, 404, "text/plain", "not found");
        } catch {
          if (!res.headersSent) send(res, 400, "text/plain", "bad request");
        }
      });
      Promise.resolve(open(origin + base)).catch(() => reject(new Error("Couldn't open your browser.")));
    });
  } finally {
    clearTimeout(timer);
    if (cancel === mine) cancel = null;
    server.close();
    server.closeAllConnections?.();
  }
}

/** starting again cancels the sign-in that was waiting */
async function accountSignIn(config, open) {
  cancel?.();
  try {
    return { ok: true, data: await run(checkConfig(config), open) };
  } catch (e) {
    return { ok: false, error: e.message, cancelled: !!e.cancelled };
  }
}

module.exports = { accountSignIn, cancelAccountSignIn: () => cancel?.() };
