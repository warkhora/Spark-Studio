/* Spark's native 3D renderer on Windows (v8): native/spark-rt, Direct3D 12 + DirectX Raytracing,
   with NVIDIA DLSS through Streamline where the graphics card has it.

   spark-rt runs as a child process. Its window is a child of Spark's window, kept over the 3D
   viewport; the page tells us where that is. Messages both ways are framed as
   [u32 length of what follows][u32 type][payload], little-endian (native/spark-rt/src/ipc.h).

   macOS, Linux, and Windows without DirectX Raytracing keep the in-app WebGL renderer. */

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { app, screen } = require("electron");

const IN = { settings: 1, bounds: 2, mesh: 3, meshFree: 4, materials: 5, textures: 6, env: 7, instances: 8, frame: 9, overlay: 10, snapshot: 11, quit: 12 };
const OUT = { json: 1, snapshot: 2 };
/** what the page may send through (bounds, snapshots and quitting go through their own calls) */
const PASS = new Set([IN.settings, IN.mesh, IN.meshFree, IN.materials, IN.textures, IN.env, IN.instances, IN.frame, IN.overlay]);
const MAX_MESSAGE = 512 * 1024 * 1024;
const LICENSES = [
  ["NVIDIA DLSS (NVIDIA RTX SDKs license)", "nvngx_dlss.license.txt"],
  ["NVIDIA Reflex", "reflex.license.txt"],
  ["NVIDIA Streamline", "streamline.license.txt"],
  ["Software in NVIDIA Streamline", "streamline-3rd-party-licenses.md"],
];

function exePath() {
  // packaged: resources/native (electron-builder extraResources); in development: native/bin
  const dir = app.isPackaged ? path.join(process.resourcesPath, "native") : path.join(__dirname, "..", "native", "bin");
  return path.join(dir, "spark-rt.exe");
}

function createNative({ getWindow, emit }) {
  let proc = null;
  let caps = null;
  let starting = null;
  let pending = Buffer.alloc(0);
  let shotId = 0;
  const shots = new Map();
  let lastBounds = null;
  let lastKey = "";

  function supported() {
    if (process.platform !== "win32") return { ok: false, why: "The native renderer is for Windows. This computer uses the in-app renderer." };
    if (process.arch !== "x64") return { ok: false, why: "The native renderer needs 64-bit Windows on an x64 processor." };
    if (!fs.existsSync(exePath())) return { ok: false, why: "The native renderer isn't part of this installation." };
    return { ok: true };
  }

  function write(type, payload) {
    if (!proc || !proc.stdin.writable) return false;
    const body = payload ? Buffer.from(payload.buffer ?? payload, payload.byteOffset ?? 0, payload.byteLength) : Buffer.alloc(0);
    const head = Buffer.alloc(8);
    head.writeUInt32LE(4 + body.length, 0);
    head.writeUInt32LE(type, 4);
    proc.stdin.write(head);
    if (body.length) proc.stdin.write(body);
    return true;
  }

  function read(chunk) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    while (pending.length >= 8) {
      const len = pending.readUInt32LE(0);
      if (len < 4 || len > MAX_MESSAGE) {
        pending = Buffer.alloc(0);
        return;
      }
      if (pending.length < 4 + len) return;
      const type = pending.readUInt32LE(4);
      const body = pending.subarray(8, 4 + len);
      pending = pending.subarray(4 + len);
      if (type === OUT.json) {
        let m;
        try {
          m = JSON.parse(body.toString("utf8"));
        } catch {
          continue;
        }
        if (m.t === "caps") {
          caps = m;
          starting?.resolve(m);
          starting = null;
        }
        emit("native:event", m);
      } else if (type === OUT.snapshot && body.length >= 12) {
        const id = body.readUInt32LE(0), w = body.readUInt32LE(4), h = body.readUInt32LE(8);
        const s = shots.get(id);
        if (!s) continue;
        shots.delete(id);
        clearTimeout(s.timer);
        s.resolve(w && h ? { width: w, height: h, data: new Uint8Array(body.buffer, body.byteOffset + 12, w * h * 4).slice() } : null);
      }
    }
  }

  function stopped(code) {
    proc = null;
    pending = Buffer.alloc(0);
    for (const s of shots.values()) {
      clearTimeout(s.timer);
      s.resolve(null);
    }
    shots.clear();
    if (starting) {
      starting.resolve({ t: "caps", ok: false, why: "The native renderer didn't start." });
      starting = null;
    }
    const was = caps;
    caps = null;
    if (was?.ok) emit("native:event", { t: "exit", code });
  }

  /** start spark-rt (once); answers with what it can do, or why it can't run */
  function start() {
    if (caps && proc) return Promise.resolve(caps);
    if (starting) return starting.promise;
    const can = supported();
    if (!can.ok) return Promise.resolve({ t: "caps", ok: false, why: can.why });
    const win = getWindow();
    if (!win) return Promise.resolve({ t: "caps", ok: false, why: "Spark's window isn't open." });
    const handle = win.getNativeWindowHandle();
    const hwnd = handle.length >= 8 ? handle.readBigUInt64LE(0) : BigInt(handle.readUInt32LE(0));
    let resolve;
    const promise = new Promise((r) => (resolve = r));
    starting = { promise, resolve };
    try {
      proc = spawn(exePath(), ["--parent", hwnd.toString(), "--child"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    } catch (e) {
      stopped(-1);
      return Promise.resolve({ t: "caps", ok: false, why: `The native renderer didn't start (${e.message}).` });
    }
    const me = proc;
    me.stdout.on("data", (c) => me === proc && read(c));
    me.stderr.on("data", (c) => {
      const s = c.toString("utf8").trim();
      if (s) console.log(s);
    });
    me.stdin.on("error", () => {});
    me.on("error", (e) => {
      console.error("spark-rt:", e.message);
      if (me === proc) stopped(-1);
    });
    me.on("exit", (code) => {
      if (me === proc) stopped(code);
    });
    lastBounds = null;
    lastKey = "";
    setTimeout(() => {
      if (starting?.promise === promise) {
        starting.resolve({ t: "caps", ok: false, why: "The native renderer took too long to start." });
        starting = null;
        stop();
      }
    }, 20_000);
    return promise;
  }

  function stop() {
    const p = proc;
    if (!p) return;
    write(IN.quit);
    setTimeout(() => {
      if (p.exitCode == null) p.kill();
    }, 2000);
  }

  /** a message from the engine or the graphics settings */
  function send(type, data) {
    if (!PASS.has(type) || !proc || !caps?.ok) return;
    if (data != null && !(data instanceof Uint8Array) && !(data instanceof ArrayBuffer)) return;
    write(type, data instanceof ArrayBuffer ? new Uint8Array(data) : data);
  }

  /**
   * where the viewport is, in CSS pixels of the page, and Spark's own controls that lie over it
   * (holes: x, y, width, height, corner radius, relative to the viewport). The window gets
   * physical screen pixels; spark-rt makes them relative to Spark's window.
   */
  function bounds(rect, holes, show) {
    const win = getWindow();
    if (!proc || !caps?.ok || !win || !rect) return;
    const zoom = win.webContents.getZoomFactor();
    const content = win.getContentBounds();
    const dip = { x: content.x + rect.x * zoom, y: content.y + rect.y * zoom, width: Math.max(1, rect.width * zoom), height: Math.max(1, rect.height * zoom) };
    const px = screen.dipToScreenRect(win, { x: Math.round(dip.x), y: Math.round(dip.y), width: Math.round(dip.width), height: Math.round(dip.height) });
    const scale = px.width / Math.max(1, rect.width);
    const list = Array.isArray(holes) ? holes.slice(0, 64) : [];
    const shown = !!show && !win.isMinimized() && win.isVisible();
    const b = Buffer.alloc(24 + list.length * 20);
    b.writeInt32LE(px.x, 0);
    b.writeInt32LE(px.y, 4);
    b.writeInt32LE(Math.max(1, px.width), 8);
    b.writeInt32LE(Math.max(1, px.height), 12);
    b.writeUInt32LE(shown ? 1 : 0, 16);
    b.writeUInt32LE(list.length, 20);
    list.forEach((h, i) => {
      const o = 24 + i * 20;
      b.writeInt32LE(Math.round((Number(h.x) || 0) * scale), o);
      b.writeInt32LE(Math.round((Number(h.y) || 0) * scale), o + 4);
      b.writeInt32LE(Math.round((Number(h.width) || 0) * scale), o + 8);
      b.writeInt32LE(Math.round((Number(h.height) || 0) * scale), o + 12);
      b.writeInt32LE(Math.round((Number(h.radius) || 0) * scale), o + 16);
    });
    lastBounds = { rect, holes: list, show };
    const key = b.toString("base64");
    if (key === lastKey) return;
    lastKey = key;
    write(IN.bounds, b);
  }
  /** the window moved or changed size: the viewport moved on the screen */
  function reposition() {
    if (lastBounds) bounds(lastBounds.rect, lastBounds.holes, lastBounds.show);
  }

  /** the picture as it is now: { width, height, data: RGBA } or null */
  function snapshot() {
    if (!proc || !caps?.ok) return Promise.resolve(null);
    const id = ++shotId;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        shots.delete(id);
        resolve(null);
      }, 3000);
      shots.set(id, { resolve, timer });
      const b = Buffer.alloc(4);
      b.writeUInt32LE(id, 0);
      write(IN.snapshot, b);
    });
  }

  /** the license texts that travel with NVIDIA's files (shown in About) */
  function licenses() {
    const dir = path.dirname(exePath());
    return LICENSES.map(([name, file]) => {
      try {
        return { name, text: fs.readFileSync(path.join(dir, file), "utf8") };
      } catch {
        return null;
      }
    }).filter(Boolean);
  }

  return { start, stop, send, bounds, reposition, snapshot, supported, licenses, caps: () => caps };
}

module.exports = { createNative };
