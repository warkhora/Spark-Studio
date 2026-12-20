/* ============================================================
   Spark Studio desktop — Electron main process.

   • Serves the workspace from app://spark/ (a private, secure origin), never
     from a web server, and never shows the public website.
   • Runs the Local Bridge engine (terminal, files, stdio MCP servers, SparkBuddy
     schedules, Telegram) in this process. The page talks to it over IPC, so no
     port is opened and there is nothing to pair.
   • Lives in the system tray, so SparkBuddies keep working with the window closed.

   Security model
   • contextIsolation + sandbox, no Node in the page. Only the top frame of
     app://spark may use IPC: AI-generated previews run in sandboxed iframes with
     an opaque origin and are refused.
   • Every terminal command / file write is approved in Spark Studio's permission
     cards first (Settings → Permissions), exactly as with the standalone bridge.
   • Folder sync only reaches folders picked in a native dialog.
   ============================================================ */

const { app, BrowserWindow, Menu, Notification, Tray, dialog, ipcMain, nativeImage, net, powerSaveBlocker, protocol, safeStorage, session, shell } = require("electron");
const { randomBytes } = require("node:crypto");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createFiles } = require("./files.cjs");
const { createSandbox } = require("./sandbox.cjs");
const { createWatcher } = require("./watch.cjs");
const { createCli } = require("./cli.cjs");
const { createUpdates } = require("./update.cjs");
const { createBrowser } = require("./browser.cjs");
const { createSessions } = require("./sessions.cjs");
const { googleSignIn } = require("./google.cjs");
const { createOAuth, SCHEME: OAUTH_SCHEME } = require("./oauth.cjs");
const { createComposio } = require("./composio.cjs");
const { createImap } = require("./imap.cjs");
const { accountSignIn, cancelAccountSignIn } = require("./account.cjs");
const { createGhosthand } = require("./ghosthand.cjs");
const { createOverlay, DEFAULT_SHORTCUT } = require("./overlay.cjs");
const { createWorktrees } = require("./worktree.cjs");
const { createNative } = require("./native.cjs");

const ORIGIN = "app://spark";
const DEV_URL = app.isPackaged ? "" : process.env.SPARK_DEV_URL || (process.argv.includes("--spark-dev") ? "http://localhost:5199" : "");
const ROOT = path.join(__dirname, "..");
const DIST = path.join(ROOT, "dist-desktop");
/** web search runs on Spark's server, which holds the search key */
const WEB = "https://sparkstudioai.vercel.app";
/** proves a request came from the app's own page (previews never see it) */
const PAGE_TOKEN = randomBytes(24).toString("base64url");

const icon = (name) => nativeImage.createFromPath(path.join(__dirname, "assets", name));
/** taskbar, Alt-Tab and title bar. Windows picks the right size out of the .ico */
const APP_ICON = path.join(__dirname, "assets", process.platform === "win32" ? "icon.ico" : "icon.png");

let win = null;
let tray = null;
let quitting = false;
let bridge = null;
let blocker = null;

const APP_ID = "ai.sparkstudio.desktop";
app.setAppUserModelId(APP_ID);
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } },
  { scheme: "preview", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

/* ---------------- preferences ---------------- */

const PREFS_FILE = () => path.join(app.getPath("userData"), "desktop.json");
let prefs = { closeToTray: true, minimizeToTray: false, startHidden: true, projectsFolder: "", folders: [], worktrees: [], trayHintShown: false, cli: false, autoUpdate: true, overlay: true, overlayShortcut: DEFAULT_SHORTCUT };

function loadPrefs() {
  try {
    const raw = JSON.parse(fs.readFileSync(PREFS_FILE(), "utf8"));
    prefs = { ...prefs, ...raw, folders: Array.isArray(raw.folders) ? raw.folders.filter((f) => typeof f === "string") : [] };
  } catch {
    /* first launch */
  }
}
function savePrefs(patch) {
  prefs = { ...prefs, ...patch };
  try {
    fs.mkdirSync(path.dirname(PREFS_FILE()), { recursive: true });
    fs.writeFileSync(PREFS_FILE(), JSON.stringify(prefs, null, 2));
  } catch (e) {
    console.error("could not save preferences:", e.message);
  }
}

/** the suggested projects folder: Documents/Spark Studio Projects */
const suggestedFolder = () => path.join(app.getPath("documents"), "Spark Studio Projects");
const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const workingDir = () => (prefs.projectsFolder && isDir(prefs.projectsFolder) ? prefs.projectsFolder : app.getPath("home"));

const files = createFiles({
  granted: () => prefs.folders,
  grant: (p) => !prefs.folders.includes(p) && savePrefs({ folders: [...prefs.folders, p] }),
  trash: (p) => shell.trashItem(p),
});

/** Fork to Worktree: Git worktrees Spark made for conversations */
const worktrees = createWorktrees({
  isGranted: (p) => files.isGranted(p),
  grant: (p) => files.grant(p),
  list: () => (Array.isArray(prefs.worktrees) ? prefs.worktrees.filter((w) => w && typeof w.dir === "string" && typeof w.root === "string") : []),
  save: (list) => savePrefs({ worktrees: list }),
});

/** website builder previews (preview://…) */
const sandbox = createSandbox({ fetch: (u, o) => net.fetch(u, { ...o, bypassCustomProtocolHandlers: true }), readAsset: (root, parts) => files.asset(root, parts) });
/** external edits in the connected folder */
const watcher = createWatcher((change) => win?.webContents.send("folder:changed", change));
/** the `spark` terminal command */
const cli = createCli({ app, root: ROOT, installed: () => prefs.cli, setInstalled: (on) => savePrefs({ cli: on }) });

/** web pages the agent works with */
const browser = createBrowser({ send: (...a) => win?.webContents.send(...a) });
// v8: the native Direct3D 12 + DXR renderer for the 3D sandbox (Windows)
const native = createNative({ getWindow: () => win, emit: (...a) => win?.webContents.send(...a) });

/** new versions of the app */
const updates = createUpdates({
  app,
  fetch: (u, o) => net.fetch(u, o),
  send: (s) => win?.webContents.send("update:changed", s),
  auto: () => prefs.autoUpdate,
  beforeRestart: () => {
    quitting = true;
    // the new version may start before this one is gone
    app.releaseSingleInstanceLock();
  },
});

/** Ghosthand: the agent on this computer's mouse and keyboard, with its HUD */
const ghosthand = createGhosthand({ app, send: (...a) => win?.webContents.send(...a), focusApp: () => showWindow() });

/** the Liquid Glass overlay; its commands go to the app page, which runs the agent even from the tray */
const overlay = createOverlay({
  origin: ORIGIN,
  preload: path.join(__dirname, "overlay-preload.cjs"),
  focusApp: () => showWindow(),
  relay: (cmd) => {
    if (!win) createWindow({ hidden: true });
    if (!win.webContents.isLoading()) win.webContents.send("overlay:cmd", cmd);
  },
});
/** register the overlay's global shortcut from the preferences; false when another app holds it */
const applyOverlayShortcut = () => overlay.setShortcut(prefs.overlay ? prefs.overlayShortcut || DEFAULT_SHORTCUT : "");

/** conversations shared with it */
const shared = createSessions({
  root: ROOT,
  send: (list) => win?.webContents.send("sessions:changed", list),
  grant: (p) => files.grant(p),
  confirm: async (folder) => {
    if (files.isGranted(folder)) return true;
    const r = await dialog.showMessageBox(win, { type: "question", message: "Work in this folder?", detail: `${folder}

This conversation was started there with the spark command. Spark Studio will read and change files in it.`, buttons: ["Connect folder", "Cancel"], defaultId: 0, cancelId: 1 });
    return r.response === 0;
  },
});

/* ---------------- app://spark ---------------- */

const apiModules = {};
async function apiHandler(name) {
  apiModules[name] ??= (await import(pathToFileURL(path.join(__dirname, "server", `${name}.mjs`)).href)).default;
  return apiModules[name];
}

const jsonResponse = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const bodyOf = async (request) => (request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer());

const DROP_RESPONSE = new Set(["content-encoding", "content-length", "transfer-encoding", "set-cookie", "connection"]);
function relay(res) {
  const headers = new Headers();
  res.headers.forEach((v, k) => !DROP_RESPONSE.has(k.toLowerCase()) && headers.set(k, v));
  headers.set("cache-control", "no-store");
  const empty = res.status === 204 || res.status === 205 || res.status === 304;
  return new Response(empty ? null : res.body, { status: res.status, statusText: res.statusText, headers });
}

/** only the app's own page knows the token: previews (sandboxed iframes) are refused */
const fromOurPage = (request) => request.headers.get("x-spark-page") === PAGE_TOKEN;

/** CORS-free HTTP for the app: AI providers, GitHub, Google, Supabase, Ollama on localhost… */
async function handleNet(request) {
  let url;
  let headers;
  try {
    url = new URL(decodeURIComponent(request.headers.get("x-spark-url") ?? ""));
    headers = JSON.parse(decodeURIComponent(request.headers.get("x-spark-headers") || "%7B%7D"));
  } catch {
    return jsonResponse(400, { error: "bad request" });
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return jsonResponse(400, { error: "only http(s) addresses are allowed" });
  try {
    return relay(await net.fetch(url.toString(), { method: request.method, headers, body: await bodyOf(request), credentials: "omit", signal: request.signal }));
  } catch (e) {
    // surfaces as a network error in the page, like a normal failed fetch
    console.error(`[net] ${url.host}: ${e.message}`);
    return Response.error();
  }
}

async function handleApi(request, url) {
  const name = url.pathname.slice("/api/".length);
  if (name === "search") {
    try {
      return relay(await net.fetch(`${WEB}/api/search${url.search}`, { credentials: "omit", signal: request.signal }));
    } catch {
      return jsonResponse(502, { error: "Couldn't reach Spark's search service. Check your internet connection." });
    }
  }
  // Composio: GET says whether it's set up, POST does the rest. Both go to the website, which holds the key.
  if (name === "composio" && (request.method === "GET" || request.method === "POST")) {
    try {
      const post = request.method === "POST";
      const init = post ? { method: "POST", headers: { "content-type": "application/json" }, body: await bodyOf(request) } : { method: "GET" };
      return relay(await net.fetch(`${WEB}/api/composio`, { ...init, credentials: "omit", signal: request.signal }));
    } catch {
      return jsonResponse(502, { error: "upstream_unreachable", message: "Couldn't reach Spark's connector service. Check your internet connection." });
    }
  }
  if (name === "fetch-page" || name === "mcp-proxy") {
    const handler = await apiHandler(name);
    // a plain http URL, so the shared handler's checks behave as they do on the web
    return handler.fetch(new Request(`http://spark.desktop${url.pathname}${url.search}`, { method: request.method, headers: { "content-type": request.headers.get("content-type") ?? "" }, body: await bodyOf(request) }));
  }
  return jsonResponse(404, { error: "not found" });
}

async function handleRequest(request) {
  const url = new URL(request.url);
  if (url.host !== "spark") return new Response("not found", { status: 404 });
  if (url.pathname === "/__net" || url.pathname.startsWith("/api/")) {
    if (!fromOurPage(request)) return jsonResponse(403, { error: "forbidden" });
    return url.pathname === "/__net" ? handleNet(request) : handleApi(request, url);
  }
  const p = url.pathname === "/" ? "/desktop.html" : decodeURIComponent(url.pathname);
  if (DEV_URL) return net.fetch(`${DEV_URL}${p}${url.search}`, { headers: request.headers, bypassCustomProtocolHandlers: true });
  const file = path.normalize(path.join(DIST, p));
  if (file !== DIST && !file.startsWith(DIST + path.sep)) return new Response("forbidden", { status: 403 });
  try {
    return await net.fetch(pathToFileURL(file).href);
  } catch {
    return new Response("not found", { status: 404 });
  }
}

/* ---------------- window ---------------- */

const ourUrl = (u) => typeof u === "string" && (u === ORIGIN || u.startsWith(`${ORIGIN}/`));

function openOutside(url) {
  if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
}

function createWindow({ hidden = false } = {}) {
  win = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 860,
    minHeight: 600,
    show: false,
    title: "Spark Studio",
    icon: nativeImage.createFromPath(APP_ICON),
    backgroundColor: "#1e1e21",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      // agents, schedules and streams keep full speed while the window is in the tray
      backgroundThrottling: false,
    },
  });
  // macOS takes its icon from the app bundle
  if (process.platform !== "darwin") win.setIcon(nativeImage.createFromPath(APP_ICON));
  if (process.platform === "win32") win.setAppDetails({ appId: APP_ID, appIconPath: app.isPackaged ? process.execPath : APP_ICON, appIconIndex: 0 });
  if (!hidden) win.once("ready-to-show", () => win?.show());

  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => {
    if (ourUrl(url)) return;
    e.preventDefault();
    openOutside(url);
  });
  wc.on("render-process-gone", (_e, d) => {
    overlay.hostGone();
    if (d.reason !== "clean-exit" && !quitting) win?.reload();
  });
  wc.on("did-start-loading", () => overlay.hostGone());
  wc.on("context-menu", (_e, p) => {
    if (!p.isEditable && !p.selectionText) return;
    Menu.buildFromTemplate([
      ...(p.misspelledWord ? p.dictionarySuggestions.slice(0, 4).map((w) => ({ label: w, click: () => wc.replaceMisspelling(w) })).concat({ type: "separator" }) : []),
      ...(p.isEditable ? [{ role: "cut" }] : []),
      { role: "copy" },
      ...(p.isEditable ? [{ role: "paste" }, { role: "selectAll" }] : []),
    ]).popup();
  });

  win.on("close", (e) => {
    // closing the window ends Ghosthand at once (minimizing doesn't)
    ghosthand.terminate();
    if (quitting || !prefs.closeToTray || !tray) return;
    e.preventDefault();
    win.hide();
    if (!prefs.trayHintShown) {
      savePrefs({ trayHintShown: true });
      new Notification({ title: "Spark Studio is still running", body: "Your SparkBuddies keep working. Right-click the tray icon to quit.", icon: icon("icon.png") }).show();
    }
  });
  win.on("minimize", () => {
    if (prefs.minimizeToTray && tray) win.hide();
  });
  // the native renderer's window follows the 3D viewport
  for (const e of ["move", "resize", "restore", "show", "hide", "minimize"]) win.on(e, () => native.reposition());
  win.on("closed", () => {
    watcher.stop();
    native.stop();
    // it would keep the app running
    browser.close();
    overlay.destroy();
    win = null;
  });
  void win.loadURL(`${ORIGIN}/`);
}

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/* ---------------- tray ---------------- */

/* registered with --hidden either way; whether that hides the window is the startHidden preference */
/* Linux has no login items in Electron: a freedesktop autostart entry does the same */
const AUTOSTART = () => path.join(app.getPath("appData"), "autostart", "spark-studio.desktop");
const linuxExec = () => (process.env.APPIMAGE || process.execPath).replace(/(["\\`$])/g, "\\$1");
const loginItem = () => (process.platform === "linux" ? fs.existsSync(AUTOSTART()) : app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin);
const setLoginItem = (on) => {
  if (process.platform !== "linux") return app.setLoginItemSettings({ openAtLogin: !!on, args: ["--hidden"] });
  try {
    if (!on) return fs.rmSync(AUTOSTART(), { force: true });
    fs.mkdirSync(path.dirname(AUTOSTART()), { recursive: true });
    fs.writeFileSync(AUTOSTART(), `[Desktop Entry]\nType=Application\nName=Spark Studio\nComment=Spark Studio in the system tray\nExec="${linuxExec()}" --hidden\nIcon=spark-studio\nTerminal=false\nX-GNOME-Autostart-enabled=true\n`);
  } catch (e) {
    console.error("could not change the autostart entry:", e.message);
  }
};
const canLoginItem = () => app.isPackaged;

function trayMenu() {
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open Spark Studio", click: showWindow },
      ...(prefs.overlay ? [{ label: "Spark Overlay", accelerator: overlay.shortcut() || undefined, registerAccelerator: false, click: () => overlay.show() }] : []),
      { type: "separator" },
      { label: "Keep running when the window is closed", type: "checkbox", checked: prefs.closeToTray, click: (i) => savePrefs({ closeToTray: i.checked }) },
      ...(canLoginItem() ? [{ label: "Start when I sign in", type: "checkbox", checked: loginItem(), click: (i) => setLoginItem(i.checked) }] : []),
      { type: "separator" },
      { label: "Quit Spark Studio", click: () => app.quit() },
    ])
  );
}

function createTray() {
  try {
    const img = icon(process.platform === "darwin" ? "trayTemplate.png" : "tray.png");
    if (process.platform === "darwin") img.setTemplateImage(true);
    tray = new Tray(img);
    tray.setToolTip("Spark Studio");
    tray.on("click", () => (process.platform === "darwin" ? undefined : showWindow()));
    trayMenu();
  } catch (e) {
    // some Linux desktops have no tray: closing the window then quits
    console.error("no system tray:", e.message);
    tray = null;
  }
}

/* ---------------- permissions ---------------- */

// "media": the microphone, for Ghosthand's spoken prompts
const APP_PERMISSIONS = new Set(["notifications", "clipboard-read", "clipboard-sanitized-write", "fullscreen", "pointerLock", "screen-wake-lock", "fileSystem", "media"]);
const FRAME_PERMISSIONS = new Set(["fullscreen", "pointerLock"]);

function setupPermissions() {
  const ok = (permission, url, mainFrame) => (mainFrame && ourUrl(url) ? APP_PERMISSIONS : FRAME_PERMISSIONS).has(permission);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done, d) => done(ok(permission, d.requestingUrl, d.isMainFrame)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission, origin, d) => ok(permission, d.requestingUrl ?? origin, d.isMainFrame && (origin === ORIGIN || origin === `${ORIGIN}/`)));
}

/* ---------------- Spark Cowork: a document as a PDF ---------------- */

// The export's HTML is printed in a hidden window that runs no scripts, can't navigate, and
// loads nothing but the page itself, inline images and https images.
async function coworkPdf(html, opts = {}) {
  if (typeof html !== "string" || html.length > 60_000_000) throw new Error("bad document");
  const ses = session.fromPartition("cowork-pdf");
  if (!ses.__sparkLocked) {
    ses.__sparkLocked = true;
    ses.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(data:|https:)/i.test(d.url) }));
    ses.setPermissionRequestHandler((_wc, _p, done) => done(false));
  }
  const w = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { session: ses, javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
  w.webContents.on("will-navigate", (e) => e.preventDefault());
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  try {
    await w.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html, "utf8").toString("base64")}`);
    const landscape = opts.landscape === true;
    const size = opts.pageSize === "slide" ? { width: 13.333, height: 7.5 } : opts.pageSize === "Letter" ? "Letter" : "A4";
    const pdf = await w.webContents.printToPDF({ landscape: landscape && typeof size === "string", printBackground: true, pageSize: size, margins: opts.pageSize === "slide" ? { marginType: "none" } : { marginType: "default" }, displayHeaderFooter: false, preferCSSPageSize: true });
    return new Uint8Array(pdf);
  } finally {
    w.destroy();
  }
}

/* ---------------- IPC ---------------- */

function trusted(event) {
  const f = event.senderFrame;
  return !!win && !!f && f === win.webContents.mainFrame && ourUrl(f.url);
}
function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trusted(event)) throw new Error("forbidden");
    return fn(...args);
  });
}

function desktopState() {
  return {
    closeToTray: prefs.closeToTray,
    minimizeToTray: prefs.minimizeToTray,
    startHidden: prefs.startHidden,
    openAtLogin: canLoginItem() ? loginItem() : false,
    canOpenAtLogin: canLoginItem(),
    tray: !!tray,
    autoUpdate: prefs.autoUpdate,
    overlay: prefs.overlay,
    overlayShortcut: prefs.overlayShortcut || DEFAULT_SHORTCUT,
    overlayRegistered: !!overlay.shortcut(),
    projectsFolder: prefs.projectsFolder,
    suggestedFolder: suggestedFolder(),
  };
}

function setupIpc() {
  ipcMain.on("spark:init", (event) => {
    event.returnValue = trusted(event) ? { version: app.getVersion(), platform: process.platform, arch: process.arch, pageToken: PAGE_TOKEN } : null;
  });

  handle("bridge", async (route, body) => {
    // errors cross IPC as data: Electron would otherwise prefix every message
    try {
      if (!bridge) return { ok: false, error: "The Local Bridge is still starting." };
      return { ok: true, data: await bridge.handle(String(route), body) };
    } catch (e) {
      return { ok: false, error: bridge.errorText(e) };
    }
  });

  handle("state", () => desktopState());
  handle("prefs", (patch) => {
    for (const k of ["closeToTray", "minimizeToTray", "startHidden", "autoUpdate", "overlay"]) if (typeof patch?.[k] === "boolean") savePrefs({ [k]: patch[k] });
    if (typeof patch?.overlayShortcut === "string" && patch.overlayShortcut.length < 60) savePrefs({ overlayShortcut: patch.overlayShortcut.trim() || DEFAULT_SHORTCUT });
    if ("overlay" in (patch ?? {}) || "overlayShortcut" in (patch ?? {})) applyOverlayShortcut();
    if (typeof patch?.openAtLogin === "boolean" && canLoginItem()) setLoginItem(patch.openAtLogin);
    trayMenu();
    return desktopState();
  });

  /** native folder picker; the chosen folder becomes readable/writable by folder sync */
  handle("folder:pick", async (opts) => {
    const r = await dialog.showOpenDialog(win, { title: opts?.title || "Choose a folder", defaultPath: workingDir(), properties: ["openDirectory", "createDirectory"] });
    if (r.canceled || !r.filePaths[0]) return null;
    return files.grant(r.filePaths[0]);
  });
  /** projects folder: where terminal commands start. "suggested" creates Documents/Spark Studio Projects */
  handle("folder:projects", async (choice) => {
    let folder = null;
    if (choice === "suggested") {
      fs.mkdirSync(suggestedFolder(), { recursive: true });
      folder = suggestedFolder();
    } else {
      const r = await dialog.showOpenDialog(win, { title: "Choose your projects folder", defaultPath: app.getPath("documents"), properties: ["openDirectory", "createDirectory"] });
      folder = r.canceled ? null : r.filePaths[0];
    }
    if (folder) {
      files.grant(folder);
      savePrefs({ projectsFolder: folder });
      bridge?.configure({ root: workingDir() });
    }
    return desktopState();
  });
  handle("folder:op", (root, op, parts, data) => files.run(root, op, parts, data));
  /** null stops watching; only folders the user connected can be watched */
  handle("folder:watch", (root) => {
    if (files.isGranted(root)) return watcher.start(root);
    watcher.stop();
    return false;
  });
  handle("preview:publish", (key, site) => sandbox.publish(key, files.isGranted(site?.root) ? site : { ...site, root: null }));
  // a picture of part of the window, for a Marketplace cover
  handle("page:capture", async (r) => {
    const n = (v) => Math.max(0, Math.round(Number(v) || 0));
    const rect = { x: n(r?.x), y: n(r?.y), width: n(r?.width), height: n(r?.height) };
    if (!win || rect.width < 8 || rect.height < 8) return null;
    const image = await win.webContents.capturePage(rect);
    return image.isEmpty() ? null : `data:image/jpeg;base64,${image.toJPEG(88).toString("base64")}`;
  });
  handle("cowork:pdf", (html, opts) => coworkPdf(html, opts));
  handle("preview:proxy", (key, target, head) => sandbox.proxy(key, target, head));
  handle("cli:status", () => cli.status());
  handle("cli:install", (config) => cli.install(config));
  handle("cli:uninstall", () => cli.uninstall());
  handle("cli:config", (config) => cli.share(config));
  handle("sessions:list", () => shared.list());
  handle("sessions:save", (s) => shared.save(s));
  handle("sessions:remove", (id) => shared.remove(id));
  handle("sessions:folder", (id) => shared.folder(id));
  handle("open", (url) => typeof url === "string" && /^(https?|mailto):/i.test(url) && openOutside(url));
  // errors cross IPC as data (Electron would otherwise prefix every message)
  const asData = (fn) => async (...a) => {
    try {
      return { ok: true, data: await fn(...a) };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  };
  handle("worktree:create", asData((root, name) => worktrees.create(root, name)));
  handle("worktree:status", asData((dir) => worktrees.status(dir)));
  handle("worktree:merge", asData((dir, message) => worktrees.merge(dir, message)));
  handle("worktree:discard", asData((dir) => worktrees.discard(dir)));
  handle("folder:reveal", (p) => {
    if (typeof p === "string" && isDir(p)) void shell.openPath(p);
  });

  // Spark SpeedMail's read-only IMAP: answers always come back as { ok, data | error }
  const imap = createImap();
  handle("imap:fetch", async (c) => {
    try {
      return { ok: true, data: await imap.fetch(c) };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    }
  });
  handle("imap:forget", (c) => imap.forget(c));
  handle("imap:saved", (c) => imap.saved(c));

  /* 1-click connectors (v7.7): sign in in the browser, tokens kept encrypted here */
  const ok = async (fn) => {
    try {
      return { ok: true, data: await fn() };
    } catch (e) {
      return { ok: false, error: e.message, code: e.code || "" };
    }
  };
  handle("oauth:providers", () => ok(() => oauth().providers()));
  handle("oauth:connect", (provider, opts) => ok(() => oauth().connect(String(provider), opts && typeof opts === "object" ? opts : {})));
  handle("oauth:token", (provider) => ok(() => oauth().token(String(provider))));
  handle("oauth:all", () => ok(() => oauth().all()));
  handle("oauth:disconnect", (provider) => ok(() => oauth().disconnect(String(provider))));
  /* v7.8: Composio managed sign-in */
  handle("composio:user", () => ok(() => composio().userId()));
  handle("composio:connect", (toolkit) => ok(() => composio().connect(String(toolkit))));

  handle("google", async (opts) => {
    try {
      return { ok: true, data: await googleSignIn(opts, (u) => shell.openExternal(u)) };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  handle("account:google", async (config) => {
    const r = await accountSignIn(config, (u) => shell.openExternal(u));
    if (r.ok) showWindow();
    return r;
  });
  handle("account:cancel", () => cancelAccountSignIn());

  /** a run is going: don't let the computer sleep in the middle of it */
  handle("busy", (on, label) => {
    if (on && blocker == null) blocker = powerSaveBlocker.start("prevent-app-suspension");
    if (!on && blocker != null) {
      powerSaveBlocker.stop(blocker);
      blocker = null;
    }
    tray?.setToolTip(on ? `Spark Studio: ${String(label || "working").slice(0, 80)}` : "Spark Studio");
  });
  handle("window:show", () => showWindow());

  /* Ghosthand */
  handle("ghosthand:arm", (opts) => ghosthand.arm(opts));
  handle("ghosthand:disarm", () => ghosthand.disarm());
  handle("ghosthand:stop", (label) => ghosthand.stop(typeof label === "string" ? label : "Stopped"));
  handle("ghosthand:status", (s) => ghosthand.status(s));
  handle("ghosthand:ask", (req) => ghosthand.ask(req));
  handle("ghosthand:resolved", (id) => ghosthand.resolved(String(id)));
  handle("ghosthand:theme", (t) => ghosthand.theme(t));
  handle("ghosthand:observe", (what, args) => ghosthand.observe(String(what), args));
  handle("ghosthand:act", (actions, opts) => ghosthand.act(actions, opts));
  handle("ghosthand:screenshot", (opts) => ghosthand.screenshot(opts));
  handle("ghosthand:minimize", () => {
    if (win && !win.isMinimized()) win.minimize();
  });

  /* Spark Overlay: the app page publishes, the overlay shows */
  handle("overlay:publish", (s) => overlay.publish(s && typeof s === "object" ? s : null));
  handle("overlay:frame", () => overlay.frame());
  handle("overlay:toggle", () => overlay.toggle());
  handle("overlay:yield", () => overlay.yieldFocus());

  handle("browser:open", () => browser.open());
  handle("browser:clear", () => browser.clear());
  handle("browser:send", (method, params) => browser.send(String(method), params));
  handle("browser:picture", () => browser.picture());
  handle("browser:watch", (on, size) => browser.watch(on, size));

  /* v8: the native 3D renderer (Windows) */
  handle("native:start", () => native.start());
  handle("native:stop", () => native.stop());
  handle("native:snapshot", () => native.snapshot());
  handle("native:licenses", () => native.licenses());
  // every frame: no answer, so nothing waits on it
  ipcMain.on("native:send", (event, type, data) => {
    if (trusted(event)) native.send(Number(type), data);
  });
  ipcMain.on("native:bounds", (event, rect, holes, show) => {
    if (trusted(event)) native.bounds(rect, holes, !!show);
  });

  handle("update:state", () => updates.state());
  handle("update:check", () => updates.check());
  handle("update:download", () => updates.download());
  handle("update:restart", () => updates.restart());
}

/* ---------------- Local Bridge engine ---------------- */

/** apps started from Finder / a desktop launcher get a minimal PATH: npx, git, uvx would be missing */
function fixPath() {
  if (process.platform === "win32" || !app.isPackaged) return Promise.resolve();
  return new Promise((resolve) => {
    execFile(process.env.SHELL || "/bin/sh", ["-ilc", 'printf "__SPARK__%s__SPARK__" "$PATH"'], { timeout: 5000 }, (_e, out) => {
      const m = /__SPARK__(.+?)__SPARK__/s.exec(String(out ?? ""));
      if (m) process.env.PATH = m[1];
      resolve();
    });
  });
}

async function startBridge() {
  await fixPath();
  const engine = await import(pathToFileURL(path.join(ROOT, "packages", "spark-bridge", "core.js")).href);
  // separate state from the standalone CLI, so both can exist on one machine
  engine.configure({ root: workingDir(), stateDir: path.join(app.getPath("userData"), "bridge"), host: "desktop" });
  await engine.start();
  bridge = engine;
}

/* ---------------- menu ---------------- */

function setupMenu() {
  const mac = process.platform === "darwin";
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(mac ? [{ role: "appMenu" }] : [{ label: "File", submenu: [{ label: "Close window", accelerator: "Ctrl+W", role: "close" }, { type: "separator" }, { label: "Quit", accelerator: "Ctrl+Q", click: () => app.quit() }] }]),
      { role: "editMenu" },
      { role: "viewMenu" },
      { role: "windowMenu" },
      { role: "help", submenu: [{ label: "Spark Studio website", click: () => openOutside(WEB) }] },
    ])
  );
}

/* ---------------- lifecycle ---------------- */

// the whole app is in English, also what Chromium draws itself (number fields, file pickers, menus)
app.commandLine.appendSwitch("lang", "en-US");

// everything the graphics card can do, it does: on laptops and desktops with two, the fast one
for (const s of ["enable-gpu-rasterization", "enable-zero-copy", "ignore-gpu-blocklist"]) app.commandLine.appendSwitch(s);
if (process.platform === "win32") {
  app.commandLine.appendSwitch("use-angle", "d3d11");
  app.commandLine.appendSwitch("force_high_performance_gpu");
}
if (process.platform === "linux") {
  // no working OpenGL driver: the next start tries Vulkan
  const mark = path.join(app.getPath("userData"), "use-vulkan");
  const vulkan = fs.existsSync(mark);
  if (vulkan) {
    app.commandLine.appendSwitch("use-angle", "vulkan");
    app.commandLine.appendSwitch("enable-features", "Vulkan");
  }
  app.once("gpu-info-update", () => {
    if (app.getGPUFeatureStatus().webgl === "enabled") return;
    try {
      vulkan ? fs.unlinkSync(mark) : fs.writeFileSync(mark, "");
    } catch {
      /* software rendering then */
    }
  });
}

/* the connectors' sign-in service; made once the app is ready (safeStorage needs it) */
let oauthApi = null;
function oauth() {
  if (!oauthApi) oauthApi = createOAuth({ app, safeStorage, shell, web: WEB, send: (ev) => win?.webContents.send("oauth:event", ev) });
  return oauthApi;
}
let composioApi = null;
function composio() {
  if (!composioApi) composioApi = createComposio({ app, safeStorage, shell, web: WEB });
  return composioApi;
}
/** sparkstudio://oauth/callback and sparkstudio://composio/callback: the fallback way back from a
    sign-in when the fixed ports are taken */
function openSchemeUrl(url) {
  if (typeof url !== "string" || !url.startsWith(`${OAUTH_SCHEME}://`) || !app.isReady()) return;
  if (!composio().handleUrl(url)) oauth().handleUrl(url);
}
if (process.defaultApp && process.argv.length >= 2) app.setAsDefaultProtocolClient(OAUTH_SCHEME, process.execPath, [path.resolve(process.argv[1])]);
else app.setAsDefaultProtocolClient(OAUTH_SCHEME);
app.on("open-url", (e, url) => {
  e.preventDefault();
  openSchemeUrl(url);
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", (_e, argv) => {
    const url = (argv || []).find((a) => typeof a === "string" && a.startsWith(`${OAUTH_SCHEME}://`));
    if (url) openSchemeUrl(url);
    showWindow();
  });
  app.on("before-quit", () => {
    quitting = true;
  });
  app.on("will-quit", () => {
    native.stop();
    ghosthand.dispose();
    overlay.dispose();
    oauthApi?.dispose();
    bridge?.stop();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("activate", showWindow);

  app.whenReady().then(async () => {
    loadPrefs();
    protocol.handle("app", handleRequest);
    protocol.handle("preview", (r) => sandbox.handle(r));
    setupPermissions();
    setupIpc();
    setupMenu();
    createTray();
    const started = startBridge().catch((e) => console.error("Local Bridge failed to start:", e));
    createWindow({ hidden: process.argv.includes("--hidden") && prefs.startHidden && !!tray });
    // the overlay shortcut works from anywhere; the window is built early so it opens at once
    applyOverlayShortcut();
    trayMenu();
    setTimeout(() => prefs.overlay && overlay.prewarm(), 2500);
    void cli.refresh();
    // connected accounts: refresh tokens that came due while the app was closed
    oauth();
    updates.start();
    await started;
  });
}
