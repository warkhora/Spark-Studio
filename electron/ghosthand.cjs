/* ============================================================
   Ghosthand: Spark Studio's agent works the mouse and keyboard on this computer.

   • Accessibility first: Windows UI Automation gives every control's name and the exact
     point to click, so most steps need no screenshot. Actions come in batches
     ([click, type, hotkey, scroll, wait…]) and run back to back in a helper process
     (ghosthand-host.ps1) through SendInput. A screenshot (desktopCapturer, scaled down,
     skipped when nothing changed) is there for when the model has to see.
   • Panic stop: Esc twice within 500 ms anywhere in Windows stops all input at once.
   • The HUD: a small always-on-top pill in the bottom-right corner while Ghosthand is on,
     also when Spark Studio is minimized. Stop, Permissions, and Accept / Deny for actions
     set to Ask in Settings → Permissions.
   • Voice: a global hotkey (Alt+Space by default) starts and stops a spoken prompt.

   Only the window's own page can drive it (see main.cjs: handle()). The HUD page can only
   say Stop, open Permissions, answer the question it shows, and report its height.
   ============================================================ */

const { BrowserWindow, desktopCapturer, globalShortcut, ipcMain, screen } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const HUD_W = 336;
const HUD_COMPACT = 64;
const MARGIN = 14;

/** JSON with everything outside ASCII escaped: Windows PowerShell reads stdin in the OEM code page */
const ascii = (v) => JSON.stringify(v).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

function createGhosthand({ app, send, focusApp }) {
  const supported = process.platform === "win32";
  let host = null;
  let ready = null;
  let seq = 0;
  const waiting = new Map();
  let buffer = "";

  let hud = null;
  let hudHeight = HUD_COMPACT;
  let anim = null;
  let state = { armed: false, status: "ready", label: "", ask: null, voice: false, listening: false, hotkey: "Alt+Space", note: "" };
  let hotkey = "";
  let lastShot = null;

  /* ---------------- the helper process ---------------- */

  function startHost() {
    if (!supported) return Promise.reject(new Error("Ghosthand runs on Windows."));
    if (ready) return ready;
    const dir = path.join(app.getPath("userData"), "ghosthand");
    fs.mkdirSync(dir, { recursive: true });
    const script = path.join(dir, "host.ps1");
    // the copy in the app's archive can't be read by PowerShell
    fs.writeFileSync(script, fs.readFileSync(path.join(__dirname, "ghosthand-host.ps1")));
    const child = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    host = child;
    buffer = "";
    ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Ghosthand's helper didn't start in time.")), 45_000);
      child.once("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        buffer += chunk;
        let i;
        while ((i = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, i).trim();
          buffer = buffer.slice(i + 1);
          if (!line) continue;
          let msg;
          try {
            msg = JSON.parse(line);
          } catch {
            continue;
          }
          if (msg.event === "ready") {
            clearTimeout(timer);
            resolve();
          } else if (msg.event === "panic") panic();
          else if (msg.id != null && waiting.has(msg.id)) {
            const w = waiting.get(msg.id);
            waiting.delete(msg.id);
            clearTimeout(w.timer);
            if (msg.ok) w.resolve(msg.raw !== undefined ? msg.raw : msg.data);
            else w.reject(new Error(msg.error || "Ghosthand failed."));
          }
        }
      });
      let errText = "";
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (d) => (errText = (errText + d).slice(-2000)));
      child.once("exit", () => {
        clearTimeout(timer);
        if (host === child) {
          host = null;
          ready = null;
        }
        for (const w of waiting.values()) {
          clearTimeout(w.timer);
          w.reject(new Error("Ghosthand's input was stopped."));
        }
        waiting.clear();
        reject(new Error(errText.trim().split("\n").pop() || "Ghosthand's helper stopped."));
      });
    });
    ready.catch(() => {
      if (host === child) {
        host = null;
        ready = null;
      }
    });
    return ready;
  }

  async function call(op, args = {}, timeout = 30_000) {
    await startHost();
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error(`Ghosthand took too long (${op}).`));
      }, timeout);
      waiting.set(id, { resolve, reject, timer });
      host.stdin.write(`${ascii({ ...args, op, id })}\n`);
    });
  }

  /** all input stops now: the helper is ended, and started again when it's next needed */
  function killHost() {
    const h = host;
    host = null;
    ready = null;
    if (h) {
      try {
        h.kill();
      } catch {
        /* already gone */
      }
    }
  }

  function panic() {
    killHost();
    setState({ status: "stopped", label: "Stopped with Esc Esc", ask: null });
    send("ghosthand:event", { type: "panic" });
  }

  /* ---------------- screenshots ---------------- */

  async function screenshot(opts = {}) {
    const d = screen.getPrimaryDisplay();
    const real = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
    const maxW = Math.max(480, Math.min(1920, Number(opts.width) || 1280));
    const scale = Math.min(1, maxW / real.width);
    const size = { width: Math.round(real.width * scale), height: Math.round(real.height * scale) };
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size });
    const src = sources.find((s) => String(s.display_id) === String(d.id)) ?? sources[0];
    if (!src || src.thumbnail.isEmpty()) throw new Error("Windows didn't share a picture of the screen.");
    let img = src.thumbnail;
    // a cheap fingerprint: when nothing moved, the model needn't look again
    const tiny = img.resize({ width: 64, height: 36, quality: "good" }).toBitmap();
    let changed = 100;
    if (lastShot && lastShot.length === tiny.length) {
      let sum = 0;
      for (let i = 0; i < tiny.length; i += 4) sum += Math.abs(tiny[i] - lastShot[i]) + Math.abs(tiny[i + 1] - lastShot[i + 1]) + Math.abs(tiny[i + 2] - lastShot[i + 2]);
      changed = sum / ((tiny.length / 4) * 3 * 2.55);
    }
    const same = !opts.force && changed < 0.6;
    lastShot = tiny;
    if (opts.region && Number(opts.region.w) > 8 && Number(opts.region.h) > 8) {
      const r = opts.region;
      img = img.crop({ x: Math.max(0, Math.round(r.x * scale)), y: Math.max(0, Math.round(r.y * scale)), width: Math.round(r.w * scale), height: Math.round(r.h * scale) });
    }
    return {
      same,
      changed: Math.round(changed * 10) / 10,
      screen: real,
      image: img.getSize(),
      // a point in the picture × factor = the point on the screen
      factor: Math.round((1 / scale) * 1000) / 1000,
      dataUrl: same ? null : `data:image/jpeg;base64,${img.toJPEG(72).toString("base64")}`,
    };
  }

  /* ---------------- the HUD ---------------- */

  function hudBounds(height) {
    const area = screen.getPrimaryDisplay().workArea;
    return { x: Math.round(area.x + area.width - HUD_W - MARGIN), y: Math.round(area.y + area.height - height - MARGIN), width: HUD_W, height: Math.round(height) };
  }

  function createHud() {
    if (hud && !hud.isDestroyed()) return hud;
    hud = new BrowserWindow({
      ...hudBounds(hudHeight),
      title: "Ghosthand HUD",
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      // it must never take the keyboard from the app Ghosthand is working in
      focusable: false,
      show: false,
      backgroundColor: "#00000000",
      webPreferences: { preload: path.join(__dirname, "hud-preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
    });
    hud.setAlwaysOnTop(true, "screen-saver");
    hud.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // left out of screenshots, Ghosthand's own included
    hud.setContentProtection(true);
    hud.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    hud.webContents.on("will-navigate", (e) => e.preventDefault());
    hud.on("closed", () => (hud = null));
    void hud.loadFile(path.join(__dirname, "hud.html"));
    hud.webContents.once("did-finish-load", () => pushHud());
    return hud;
  }

  function pushHud() {
    if (hud && !hud.isDestroyed()) hud.webContents.send("hud:state", state);
  }

  function animateTo(height) {
    if (!hud || hud.isDestroyed()) return;
    if (anim) clearInterval(anim);
    const from = hud.getBounds().height;
    const to = Math.max(HUD_COMPACT, Math.min(420, Math.round(height)));
    if (from === to) return hud.setBounds(hudBounds(to));
    let step = 0;
    const steps = 9;
    anim = setInterval(() => {
      step++;
      const t = step / steps;
      const eased = 1 - Math.pow(1 - t, 3);
      if (hud && !hud.isDestroyed()) hud.setBounds(hudBounds(from + (to - from) * eased));
      if (step >= steps) {
        clearInterval(anim);
        anim = null;
      }
    }, 14);
  }

  function setState(patch) {
    state = { ...state, ...patch };
    if (!state.armed) {
      if (hud && !hud.isDestroyed()) hud.hide();
      return;
    }
    createHud();
    if (!hud.isVisible()) hud.showInactive();
    pushHud();
  }

  ipcMain.on("hud:size", (e, h) => {
    if (!hud || e.sender !== hud.webContents) return;
    hudHeight = Number(h) || HUD_COMPACT;
    animateTo(hudHeight);
  });
  ipcMain.on("hud:stop", (e) => {
    if (!hud || e.sender !== hud.webContents) return;
    stop("Stopped");
    send("ghosthand:event", { type: "stop" });
  });
  ipcMain.on("hud:permissions", (e) => {
    if (!hud || e.sender !== hud.webContents) return;
    focusApp();
    send("ghosthand:event", { type: "permissions" });
  });
  ipcMain.on("hud:decide", (e, id, decision) => {
    if (!hud || e.sender !== hud.webContents || !state.ask || state.ask.id !== id) return;
    const d = decision === "once" || decision === "deny" ? decision : "deny";
    setState({ ask: null, status: d === "deny" ? "working" : "working", label: d === "deny" ? "Denied: carrying on without it" : "Accepted" });
    send("ghosthand:event", { type: "decide", id, decision: d });
  });

  /* ---------------- voice hotkey ---------------- */

  function setHotkey(accel) {
    if (hotkey) {
      try {
        globalShortcut.unregister(hotkey);
      } catch {
        /* never registered */
      }
      hotkey = "";
    }
    if (!accel) return true;
    try {
      const ok = globalShortcut.register(accel, () => send("ghosthand:event", { type: "voice" }));
      if (ok) hotkey = accel;
      return ok;
    } catch {
      return false;
    }
  }

  /* ---------------- what the page can ask for ---------------- */

  /** Ghosthand is switched on: the HUD appears, the helper starts warming up */
  function arm(opts = {}) {
    const accel = typeof opts.hotkey === "string" && opts.hotkey.trim() ? opts.hotkey.trim() : "Alt+Space";
    const voiceOn = !!opts.voice;
    const registered = voiceOn ? setHotkey(accel) : setHotkey("");
    setState({ armed: true, voice: voiceOn, hotkey: accel, status: state.armed ? state.status : "ready", label: state.armed ? state.label : "", note: voiceOn && !registered ? `${accel} is taken by another app` : "" });
    if (supported) startHost().catch(() => undefined);
    return { supported, hotkey: voiceOn ? registered : null };
  }

  function disarm() {
    setHotkey("");
    killHost();
    lastShot = null;
    state = { ...state, armed: false, ask: null, listening: false, status: "ready", label: "" };
    if (hud && !hud.isDestroyed()) hud.hide();
  }

  /** Stop on the HUD or in the app: input ends at once, Ghosthand stays on */
  function stop(label = "Stopped") {
    killHost();
    setState({ status: "stopped", label, ask: null });
  }

  /** the main window was closed: Ghosthand ends with it */
  function terminate() {
    if (!state.armed && !host) return;
    disarm();
    send("ghosthand:event", { type: "closed" });
  }

  async function act(actions, opts = {}) {
    await call("reset");
    const list = Array.isArray(actions) ? actions.slice(0, 60) : [];
    const timeout = 20_000 + list.reduce((n, a) => n + (a?.do === "wait" ? Math.min(10_000, Number(a.ms) || 500) : 0) + (a?.do === "type" ? String(a.text ?? "").length * (Number(a.delay) || 2) : 0), 0);
    return call("batch", { actions: list, pause: Math.max(0, Math.min(500, Number(opts.pause) || 30)) }, timeout);
  }

  return {
    supported,
    arm,
    disarm,
    stop,
    terminate,
    status: (s) => setState({ status: String(s?.status || "ready"), label: String(s?.label || "").slice(0, 120), listening: !!s?.listening, note: typeof s?.note === "string" ? s.note.slice(0, 120) : state.note }),
    ask: (req) => setState({ ask: req && typeof req.id === "string" ? { id: req.id, action: String(req.action || "").slice(0, 200), detail: String(req.detail || "").slice(0, 600), kind: String(req.kind || "") } : null, status: req ? "waiting" : state.status }),
    resolved: (id) => state.ask?.id === id && setState({ ask: null, status: "working", label: "" }),
    /** the app's theme changed: the HUD wears the same colors (plain computed colors only) */
    theme: (t) => {
      const SAFE = /^(rgba?\([\d.,\s%/]+\)|color\(srgb[\d.\s/%-]+\)|#[0-9a-f]{3,8})$/i;
      if (!t || typeof t !== "object") return;
      const next = { mode: t.mode === "light" ? "light" : "dark" };
      for (const k of ["panel", "fg", "muted", "faint", "line", "hover"]) if (typeof t[k] === "string" && t[k].length <= 80 && SAFE.test(t[k])) next[k] = t[k];
      state = { ...state, theme: next };
      pushHud();
    },
    observe: (what, args = {}) => {
      if (what === "windows") return call("windows");
      if (what === "focused") return call("focused");
      if (what === "foreground") return call("foreground");
      if (what === "at") return call("at", { points: Array.isArray(args.points) ? args.points.slice(0, 30) : [] });
      return call("tree", { max: Math.max(10, Math.min(400, Number(args.max) || 220)), query: typeof args.query === "string" ? args.query.slice(0, 80) : "" }, 40_000);
    },
    act,
    screenshot,
    dispose: () => {
      setHotkey("");
      killHost();
      if (hud && !hud.isDestroyed()) hud.destroy();
    },
  };
}

module.exports = { createGhosthand };
