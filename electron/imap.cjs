/* A small, read-only IMAP client for Spark SpeedMail: sign in over TLS, pick a folder, and
   fetch the newest messages as raw text for the app to read. It never deletes, moves or sends.
   The password stays on this computer: in memory, or (when the user asks) encrypted with the
   system keychain through Electron's safeStorage. */

const tls = require("node:tls");
const fs = require("node:fs");
const path = require("node:path");
const { app, safeStorage } = require("electron");

const SAVED = () => path.join(app.getPath("userData"), "speedmail-imap.json");
const memory = new Map();

function keyOf(c) {
  return `${String(c.user || "").toLowerCase()}@${String(c.host || "").toLowerCase()}`;
}

function savedPassword(c) {
  const k = keyOf(c);
  if (memory.has(k)) return memory.get(k);
  try {
    const all = JSON.parse(fs.readFileSync(SAVED(), "utf8"));
    if (all[k] && safeStorage.isEncryptionAvailable()) return safeStorage.decryptString(Buffer.from(all[k], "base64"));
  } catch {
    /* none */
  }
  return null;
}

function remember(c, password, keep) {
  const k = keyOf(c);
  memory.set(k, password);
  let all = {};
  try {
    all = JSON.parse(fs.readFileSync(SAVED(), "utf8"));
  } catch {
    /* new */
  }
  if (keep && safeStorage.isEncryptionAvailable()) all[k] = safeStorage.encryptString(password).toString("base64");
  else delete all[k];
  fs.writeFileSync(SAVED(), JSON.stringify(all), { mode: 0o600 });
}

function forget(c) {
  memory.delete(keyOf(c));
  try {
    const all = JSON.parse(fs.readFileSync(SAVED(), "utf8"));
    delete all[keyOf(c)];
    fs.writeFileSync(SAVED(), JSON.stringify(all), { mode: 0o600 });
  } catch {
    /* nothing saved */
  }
}

const quote = (s) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** one IMAP connection: commands go out tagged, replies come back with their literals */
function connect(host, port) {
  return new Promise((resolve, reject) => {
    const sock = tls.connect({ host, port, servername: host, timeout: 20_000 });
    let buf = Buffer.alloc(0);
    let waiting = null;
    let n = 0;
    const fail = (e) => {
      if (waiting) waiting.reject(e);
      waiting = null;
    };
    sock.on("timeout", () => (fail(new Error("The mail server didn't answer in time.")), sock.destroy()));
    sock.on("error", (e) => (fail(e), reject(e)));
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      pump();
    });
    let greeted = false;
    const lines = [];
    // split into lines, keeping {n} literals whole
    function pump() {
      for (;;) {
        const nl = buf.indexOf("\r\n");
        if (nl < 0) return;
        let line = buf.subarray(0, nl).toString("latin1");
        const lit = /\{(\d+)\}$/.exec(line);
        if (lit) {
          const size = Number(lit[1]);
          if (buf.length < nl + 2 + size) return;
          const data = buf.subarray(nl + 2, nl + 2 + size);
          buf = buf.subarray(nl + 2 + size);
          lines.push({ line, literal: data });
          continue;
        }
        buf = buf.subarray(nl + 2);
        if (!greeted) {
          greeted = true;
          if (/^\* (OK|PREAUTH)/i.test(line)) resolve(api);
          else reject(new Error(`The mail server said: ${line.slice(0, 200)}`));
          continue;
        }
        if (waiting && line.startsWith(`${waiting.tag} `)) {
          const w = waiting;
          waiting = null;
          const got = lines.splice(0);
          if (/^\S+ OK/i.test(line)) w.resolve(got);
          else w.reject(new Error(line.replace(/^\S+ (NO|BAD) ?/i, "").slice(0, 300) || "The mail server refused that."));
        } else lines.push({ line });
      }
    }
    const api = {
      run(cmd) {
        return new Promise((res, rej) => {
          const tag = `A${++n}`;
          waiting = { tag, resolve: res, reject: rej };
          sock.write(`${tag} ${cmd}\r\n`);
        });
      },
      close() {
        try {
          sock.write(`Z LOGOUT\r\n`);
        } catch {
          /* gone */
        }
        sock.end();
      },
    };
  });
}

/**
 * The newest messages in a folder, as raw RFC 822 text (cut at 200 kB each).
 * c: { host, port, user, password?, remember?, mailbox?, limit? }
 */
async function fetchMail(c) {
  const host = String(c?.host || "").trim();
  const user = String(c?.user || "").trim();
  if (!host || !user) throw new Error("Give the IMAP server and your user name.");
  if (/[\s/\\]/.test(host)) throw new Error("That server name doesn't look right.");
  const port = Number(c.port) || 993;
  const password = c.password || savedPassword(c);
  if (!password) throw new Error("Type your mail password (or an app password).");
  const box = String(c.mailbox || "INBOX");
  const limit = Math.max(1, Math.min(100, Number(c.limit) || 40));
  const imap = await connect(host, port);
  try {
    await imap.run(`LOGIN ${quote(user)} ${quote(password)}`);
    if (c.password) remember(c, c.password, !!c.remember);
    const sel = await imap.run(`EXAMINE ${quote(box)}`);
    const exists = Number(/\* (\d+) EXISTS/i.exec(sel.map((x) => x.line).join("\n"))?.[1] ?? 0);
    const boxes = (await imap.run(`LIST "" "*"`))
      .map((x) => /^\* LIST \([^)]*\) (?:"[^"]*"|NIL) "?([^"]*)"?$/i.exec(x.line)?.[1])
      .filter((b) => b && !/^\[Gmail\]$/i.test(b))
      .slice(0, 60);
    if (!exists) return { messages: [], boxes };
    const from = Math.max(1, exists - limit + 1);
    const rows = await imap.run(`FETCH ${from}:${exists} (UID FLAGS BODY.PEEK[]<0.200000>)`);
    const messages = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r.literal) continue;
      // UID and FLAGS can come before the message or after it
      const meta = `${r.line} ${rows[i + 1] && !rows[i + 1].literal ? rows[i + 1].line : ""}`;
      const uid = /UID (\d+)/i.exec(meta)?.[1] ?? "";
      const flags = /FLAGS \(([^)]*)\)/i.exec(meta)?.[1] ?? "";
      messages.push({ uid, flags: flags.split(/\s+/).filter(Boolean), raw: r.literal.toString("latin1") });
    }
    return { messages: messages.reverse(), boxes };
  } finally {
    imap.close();
  }
}

function createImap() {
  return {
    fetch: (c) => fetchMail(c),
    forget: (c) => forget(c),
    saved: (c) => !!savedPassword(c),
  };
}

module.exports = { createImap };
