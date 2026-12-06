#!/usr/bin/env node
/* ============================================================
   spark-bridge — optional Local Bridge for Spark Studio.

   Runs on YOUR machine and lets the Spark Studio web app (with your
   approval for every action) run terminal commands, read/write files
   and launch local stdio MCP servers.

     node packages/spark-bridge/index.js [--port 4311] [--cwd <dir>]
                                         [--origin <url>]... [--token <t>]

   Security model
   • listens on 127.0.0.1 only — nothing on your network can reach it
   • every request needs the one-time pairing token printed at startup
   • only allow-listed page origins may call it (CORS), and the Host
     header must be loopback (blocks DNS-rebinding attacks)
   • Spark Studio additionally asks you before every command / write

   SparkBuddy daemon (v1.1)
   • keeps your SparkBuddies' schedules on disk (~/.spark-bridge/state.json)
     and queues runs that come due while Spark Studio is closed
   • optional Telegram remote control: long-polls getUpdates from THIS
     machine (no webhook, nothing exposed), accepts messages only from the
     one configured chat, and relays Allow once / Deny taps back to Spark
   Stop it any time with Ctrl+C.
   ============================================================ */

import { randomBytes, timingSafeEqual } from "node:crypto";
import http from "node:http";
import path from "node:path";
import { configure, errorText, handle, MAX_BODY, start, stop, VERSION } from "./core.js";

/* ---------------- args ---------------- */

const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const opts = (name) => argv.flatMap((a, i) => (a === `--${name}` && argv[i + 1] ? [argv[i + 1]] : []));
if (argv.includes("--help") || argv.includes("-h")) {
  console.log(`spark-bridge ${VERSION}
Usage: node packages/spark-bridge/index.js [options]
  --port <n>       port to listen on (default 4311)
  --cwd <dir>      default working directory (default: current directory)
  --origin <url>   allow an extra Spark Studio origin (repeatable)
  --token <t>      use a fixed pairing token instead of a random one`);
  process.exit(0);
}

const PORT = Number(opt("port") ?? process.env.SPARK_BRIDGE_PORT ?? 4311);
const ROOT = path.resolve(opt("cwd") ?? process.cwd());
const TOKEN = opt("token") ?? process.env.SPARK_BRIDGE_TOKEN ?? randomBytes(18).toString("base64url");
const ORIGINS = ["https://sparkstudioai.vercel.app", ...opts("origin")];
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, `[::1]:${PORT}`]);

const originAllowed = (o) => ORIGINS.includes(o) || LOCAL_ORIGIN.test(o);

function tokenOk(req) {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? "");
  if (!m) return false;
  const a = Buffer.from(m[1].trim());
  const b = Buffer.from(TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

/* ---------------- helpers ---------------- */

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error("request too large"), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error("body must be JSON"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

/* ---------------- server ---------------- */

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  const send = (status, body) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };

  // DNS-rebinding guard: only loopback Host headers
  if (!HOSTS.has(String(req.headers.host ?? "").toLowerCase())) return send(421, { error: "bad host" });
  if (origin) {
    if (!originAllowed(origin)) return send(403, { error: `origin ${origin} is not allowed (start the bridge with --origin ${origin})` });
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("vary", "Origin");
  }
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "authorization, content-type",
      "access-control-max-age": "600",
      ...(req.headers["access-control-request-private-network"] ? { "access-control-allow-private-network": "true" } : {}),
    });
    return res.end();
  }
  const route = `${req.method} ${(req.url ?? "/").split("?")[0]}`;
  if (route === "GET /health") return send(200, { ok: true, name: "spark-bridge" });
  if (!tokenOk(req)) return send(401, { error: "missing or wrong pairing token" });
  try {
    const body = req.method === "POST" ? await readBody(req) : {};
    if (route !== "GET /info" && !route.startsWith("POST /buddies/") && route !== "POST /telegram/decision") console.log(`[spark-bridge] ${route}${body.command ? `  $ ${String(body.command).slice(0, 160)}` : body.path ? `  ${body.path}` : body.tool ? `  ${body.tool}` : ""}`);
    send(200, await handle(route, body));
  } catch (e) {
    send(e.status ?? 500, { error: errorText(e) });
  }
});

const { stateFile } = configure({ root: ROOT });
await start();

server.listen(PORT, "127.0.0.1", () => {
  console.log(`
  ⚡ spark-bridge ${VERSION} is running on http://127.0.0.1:${PORT}
     working directory: ${ROOT}
     allowed origins:   ${ORIGINS.join(", ")} (+ localhost)

  Pairing token (paste into Spark Studio → Settings → Connectors → Local Bridge):

     ${TOKEN}

  Spark Studio asks you before every command or file write. Press Ctrl+C to stop.
  SparkBuddy schedules & Telegram state: ${stateFile}
`);
});

server.on("error", (e) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${PORT} is already in use — try --port ${PORT + 1}` : e.message);
  process.exit(1);
});

const shutdown = () => {
  stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
