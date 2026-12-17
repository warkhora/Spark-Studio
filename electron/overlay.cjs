/* ============================================================
   The Spark Overlay: a Liquid Glass pill over every app.

   A global shortcut (CommandOrControl+E unless the user picks another) toggles a frameless,
   transparent, always-on-top window centred on the screen with the cursor, its top edge 35%
   down the screen. It grows downward only: the renderer asks for a height, the top stays put.

   The overlay is a thin client. The agent lives in the main window's page (hidden in the
   tray when closed), so the overlay sends commands there and shows the state it publishes:
     overlay ──overlay:cmd──▶ main ──overlay:cmd──▶ app page
     app page ──overlay:publish──▶ main ──overlay:state──▶ overlay
   The main process adds what only it can do: pictures of the desktop (the blurred backdrop,
   the Screenshot button, DeskShare frames) and the window itself.
   ============================================================ */

const path = require("path");
const { BrowserWindow, desktopCapturer, globalShortcut, ipcMain, screen, shell } = require("electron");

/** window width; the glass is this minus the margin the glow and shadow need on each side */
const WIDTH = 760;
const MARGIN = 26;
/** the prompt bar alone */
const COMPACT = 150;
const DEFAULT_SHORTCUT = "CommandOrControl+E";

function createOverlay({ origin, relay, focusApp, preload }) {
  let ov = null;
  let shortcut = "";
  let height = COMPACT;
  let display = null;
  /** the app page's last snapshot, for an overlay that loads after it */
  let state = null;
  /** commands that arrive before the app page is listening */
  let queue = [];
  let hostReady = false;
  let shareTimer = null;
  let frame = null; // DeskShare: { dataUrl, at, tiny }
  let backdropAt = 0;
  /** opening: the window is shown at zero opacity until the renderer's droplet starts */
  let revealTimer = null;
  /** closing: the renderer plays its exit, then says hide; this is the fallback */
  let closeTimer = null;

  /* ---------------- geometry ---------------- */

  const workArea = () => (display ?? screen.getPrimaryDisplay()).workArea;
  const topY = () => {
    const d = display ?? screen.getPrimaryDisplay();
    // the glass's top edge sits 35% down the screen
    return Math.round(d.bounds.y + d.bounds.height * 0.35 - MARGIN);
  };
  const maxHeight = () => Math.max(COMPACT, workArea().y + workArea().height - topY() - 6);
  function bounds(h = height) {
    const wa = workArea();
    const width = Math.min(WIDTH, wa.width - 16);
    return { x: Math.round(wa.x + (wa.width - width) / 2), y: topY(), width, height: Math.round(Math.max(COMPACT, Math.min(maxHeight(), h))) };
  }

  /* ---------------- the window ---------------- */

  function create() {
    if (ov && !ov.isDestroyed()) return ov;
    display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    ov = new BrowserWindow({
      ...bounds(),
      title: "Spark Overlay",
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
      show: false,
      roundedCorners: false,
      backgroundColor: "#00000000",
      webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: true },
    });
    ov.setAlwaysOnTop(true, "pop-up-menu");
    ov.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // left out of every screen capture: its own backdrop, Screenshot, DeskShare and Ghosthand
    ov.setContentProtection(true);
    const wc = ov.webContents;
    // links in an answer open in the browser
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    wc.on("will-navigate", (e) => e.preventDefault());
    // the shortcut pressed inside the overlay, wherever the focus is (an answer, a button, nothing):
    // closes it even where the system hands the keystroke to the focused window first
    wc.on("before-input-event", (e, input) => {
      if (input.type !== "keyDown" || input.isAutoRepeat || !matches(input, shortcut)) return;
      e.preventDefault();
      lastKeyClose = Date.now();
      close();
    });
    wc.on("render-process-gone", () => {
      if (ov && !ov.isDestroyed()) ov.destroy();
    });
    wc.on("did-finish-load", () => {
      if (state) wc.send("overlay:state", state);
    });
    ov.on("closed", () => {
      ov = null;
      stopShare();
    });
    void ov.loadURL(`${origin}/overlay.html`);
    return ov;
  }

  const visible = () => !!ov && !ov.isDestroyed() && ov.isVisible();

  function reveal() {
    clearTimeout(revealTimer);
    revealTimer = null;
    if (visible()) ov.setOpacity(1);
  }

  function show() {
    clearTimeout(closeTimer);
    closeTimer = null;
    const next = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const moved = !display || next.id !== display.id;
    display = next;
    const w = create();
    if (moved) height = COMPACT;
    w.setIgnoreMouseEvents(false);
    // nothing is drawn until the droplet's first frame: the renderer says reveal
    w.setOpacity(0);
    w.setBounds(bounds());
    const go = () => {
      w.show();
      w.focus();
      w.webContents.send("overlay:open");
      clearTimeout(revealTimer);
      revealTimer = setTimeout(reveal, 180);
      // the glass blurs what's behind it: a fresh picture of that part of the desktop
      void backdrop();
    };
    if (w.webContents.isLoading()) w.webContents.once("did-finish-load", go);
    else go();
  }

  /** hide at once (the renderer has played its exit, or there's no time for one) */
  function hide() {
    clearTimeout(closeTimer);
    closeTimer = null;
    clearTimeout(revealTimer);
    revealTimer = null;
    if (!visible()) return;
    ov.setOpacity(0);
    ov.hide();
    ov.webContents.send("overlay:closed");
  }

  /** the shortcut: the glass shrinks away, then the window hides */
  function close() {
    if (!visible() || closeTimer) return;
    ov.webContents.send("overlay:close");
    closeTimer = setTimeout(hide, 420);
  }

  let lastKeyClose = 0;
  /** the shortcut always closes an overlay that's showing, even when another app or the desktop
      has the focus; pressed again while it's leaving, it comes back */
  function toggle() {
    // the same keystroke, already handled inside the overlay window
    if (Date.now() - lastKeyClose < 350) return;
    if (!visible() || closeTimer) return show();
    close();
  }

  /* ---------------- pictures of the desktop ---------------- */

  /** the whole display, at most `maxW` pixels wide */
  async function grab(maxW) {
    const d = display ?? screen.getPrimaryDisplay();
    const realW = Math.round(d.size.width * d.scaleFactor);
    const realH = Math.round(d.size.height * d.scaleFactor);
    const scale = Math.min(1, maxW / realW);
    const size = { width: Math.round(realW * scale), height: Math.round(realH * scale) };
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size });
    const src = sources.find((s) => String(s.display_id) === String(d.id)) ?? sources[0];
    if (!src || src.thumbnail.isEmpty()) throw new Error("The system didn't share a picture of the screen.");
    // thumbnail pixels per DIP
    return { img: src.thumbnail, k: src.thumbnail.getSize().width / d.size.width, d };
  }

  async function backdrop() {
    if (!visible() || Date.now() - backdropAt < 400) return;
    backdropAt = Date.now();
    try {
      const { img, k, d } = await grab(2560);
      if (!visible()) return;
      const b = ov.getBounds();
      const full = { x: b.x, y: b.y, width: b.width, height: maxHeight() };
      const crop = {
        x: Math.max(0, Math.round((full.x - d.bounds.x) * k)),
        y: Math.max(0, Math.round((full.y - d.bounds.y) * k)),
        width: Math.round(full.width * k),
        height: Math.round(full.height * k),
      };
      const size = img.getSize();
      crop.width = Math.min(crop.width, size.width - crop.x);
      crop.height = Math.min(crop.height, size.height - crop.y);
      if (crop.width < 8 || crop.height < 8) return;
      const part = img.crop(crop);
      ov.webContents.send("overlay:backdrop", { dataUrl: `data:image/jpeg;base64,${part.toJPEG(78).toString("base64")}`, width: full.width, height: full.height });
    } catch {
      // no picture (Wayland, no screen-recording permission): the glass stays tinted
    }
  }

  /** Screenshot button: the overlay steps out of the picture for a frame */
  async function screenshot() {
    const w = visible() ? ov : null;
    w?.setOpacity(0);
    await new Promise((r) => setTimeout(r, 60));
    try {
      const { img } = await grab(1920);
      const s = img.getSize();
      return { dataUrl: `data:image/jpeg;base64,${img.toJPEG(82).toString("base64")}`, width: s.width, height: s.height };
    } finally {
      w?.setOpacity(1);
    }
  }

  /* ---------------- DeskShare: live frames, look but don't touch ---------------- */

  const fingerprint = (img) => img.resize({ width: 48, height: 27, quality: "good" }).toBitmap();
  const differs = (a, b) => {
    if (!a || !b || a.length !== b.length) return true;
    let sum = 0;
    for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    return sum / ((a.length / 4) * 3 * 2.55) > 0.4;
  };

  async function shareTick() {
    try {
      const { img } = await grab(1600);
      const tiny = fingerprint(img);
      if (frame && !differs(tiny, frame.tiny)) {
        frame.at = Date.now();
        return;
      }
      frame = { dataUrl: `data:image/jpeg;base64,${img.toJPEG(74).toString("base64")}`, at: Date.now(), tiny, size: img.getSize() };
      const thumb = img.resize({ width: 168, quality: "good" });
      if (visible()) ov.webContents.send("overlay:share", { thumb: `data:image/jpeg;base64,${thumb.toJPEG(70).toString("base64")}`, at: frame.at });
      relay({ type: "frame", at: frame.at });
    } catch {
      /* the next tick tries again */
    }
  }
  function startShare() {
    if (shareTimer) return;
    void shareTick();
    shareTimer = setInterval(() => void shareTick(), 2000);
  }
  function stopShare() {
    if (shareTimer) clearInterval(shareTimer);
    shareTimer = null;
    frame = null;
  }
  /** the freshest frame, taken now when the last one is old */
  async function currentFrame() {
    if (!frame || Date.now() - frame.at > 1500) await shareTick();
    return frame ? { dataUrl: frame.dataUrl, at: frame.at, width: frame.size.width, height: frame.size.height } : null;
  }

  /* ---------------- shortcut ---------------- */

  /** does a key press match an accelerator such as "CommandOrControl+E" or "Alt+Shift+Space"? */
  function matches(input, accel) {
    if (!accel) return false;
    const parts = String(accel).split("+").map((p) => p.trim().toLowerCase());
    const key = parts.pop();
    const want = { ctrl: false, meta: false, alt: false, shift: false };
    for (const p of parts) {
      if (p === "commandorcontrol" || p === "cmdorctrl") want[process.platform === "darwin" ? "meta" : "ctrl"] = true;
      else if (p === "control" || p === "ctrl") want.ctrl = true;
      else if (p === "command" || p === "cmd" || p === "super" || p === "meta") want.meta = true;
      else if (p === "alt" || p === "option" || p === "altgr") want.alt = true;
      else if (p === "shift") want.shift = true;
    }
    if (!!input.control !== want.ctrl || !!input.meta !== want.meta || !!input.alt !== want.alt || !!input.shift !== want.shift) return false;
    const k = String(input.key || "").toLowerCase();
    if (key === "space") return k === " ";
    if (key === "plus") return k === "+";
    return k === key || String(input.code || "").toLowerCase() === `key${key}` || String(input.code || "").toLowerCase() === `digit${key}`;
  }

  function setShortcut(accel) {
    if (shortcut) {
      try {
        globalShortcut.unregister(shortcut);
      } catch {
        /* never registered */
      }
      shortcut = "";
    }
    if (!accel) return true;
    try {
      if (globalShortcut.register(accel, toggle)) shortcut = accel;
    } catch {
      /* not a valid accelerator */
    }
    return shortcut === accel;
  }

  /* ---------------- IPC from the overlay ---------------- */

  const fromOverlay = (e) => !!ov && !ov.isDestroyed() && e.sender === ov.webContents;

  ipcMain.on("overlay:cmd", (e, cmd) => {
    if (!fromOverlay(e) || !cmd || typeof cmd.type !== "string") return;
    if (cmd.type === "share") cmd.on ? startShare() : stopShare();
    if (cmd.type === "open") {
      hide();
      focusApp();
    }
    if (hostReady) return relay(cmd);
    // the app page is still loading (or starting from the tray): it gets these when it says hello
    queue.push(cmd);
    queue = queue.slice(-20);
    relay({ type: "wake" });
  });
  ipcMain.on("overlay:size", (e, h) => {
    if (!fromOverlay(e)) return;
    height = Number(h) || COMPACT;
    if (visible()) ov.setBounds(bounds());
  });
  ipcMain.on("overlay:hide", (e) => {
    if (fromOverlay(e)) hide();
  });
  ipcMain.on("overlay:reveal", (e) => {
    if (fromOverlay(e)) reveal();
  });
  ipcMain.handle("overlay:screenshot", (e) => {
    if (!fromOverlay(e)) throw new Error("forbidden");
    return screenshot();
  });

  /* ---------------- from the app page (main.cjs checks the sender) ---------------- */

  function publish(s) {
    state = s;
    if (!hostReady) {
      hostReady = true;
      const pending = queue;
      queue = [];
      for (const c of pending) relay(c);
    }
    if (ov && !ov.isDestroyed()) {
      ov.webContents.send("overlay:state", s);
      // while Ghosthand works, clicks go through the glass to the apps under it
      ov.setIgnoreMouseEvents(!!s?.passthrough, { forward: true });
    }
  }

  /** the app page reloaded: it has to say hello again before commands go to it */
  function hostGone() {
    hostReady = false;
  }

  return {
    toggle,
    show,
    hide,
    setShortcut,
    shortcut: () => shortcut,
    publish,
    hostGone,
    frame: currentFrame,
    sharing: () => !!shareTimer,
    /** a run started with Ghosthand: give the keyboard back to the app under the overlay */
    yieldFocus: () => {
      if (visible() && ov.isFocused()) ov.blur();
    },
    prewarm: () => create(),
    /** the main window is really closing: don't let the hidden overlay keep the app running */
    destroy: () => {
      stopShare();
      if (ov && !ov.isDestroyed()) ov.destroy();
    },
    dispose: () => {
      clearTimeout(closeTimer);
      clearTimeout(revealTimer);
      stopShare();
      setShortcut("");
      if (ov && !ov.isDestroyed()) ov.destroy();
    },
  };
}

module.exports = { createOverlay, DEFAULT_SHORTCUT };
