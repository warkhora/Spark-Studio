/* The only door between the Spark Studio page and the desktop (see main.cjs). */

const { contextBridge, ipcRenderer } = require("electron");

const init = ipcRenderer.sendSync("spark:init");

/** Local Bridge engine route, e.g. bridge("POST /exec", { command }) */
async function bridge(route, body) {
  const r = await ipcRenderer.invoke("bridge", route, body);
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

if (init) {
  contextBridge.exposeInMainWorld("sparkDesktop", {
    version: init.version,
    platform: init.platform,
    arch: init.arch,
    pageToken: init.pageToken,

    bridge,
    terminal: { run: (command, opts = {}) => bridge("POST /exec", { ...opts, command }) },
    fs: {
      read: (path) => bridge("POST /fs/read", { path }),
      write: (path, content) => bridge("POST /fs/write", { path, content }),
      list: (path) => bridge("POST /fs/list", { path }),
    },

    state: () => ipcRenderer.invoke("state"),
    setPrefs: (patch) => ipcRenderer.invoke("prefs", patch),
    pickFolder: (title) => ipcRenderer.invoke("folder:pick", { title }),
    chooseProjectsFolder: (choice) => ipcRenderer.invoke("folder:projects", choice),
    folderOp: (root, op, parts, data) => ipcRenderer.invoke("folder:op", root, op, parts, data),
    watchFolder: (root) => ipcRenderer.invoke("folder:watch", root),
    onFolderChange: (cb) => void ipcRenderer.on("folder:changed", (_e, change) => cb(change)),
    publishPreview: (key, site) => ipcRenderer.invoke("preview:publish", key, site),
    proxyPreview: (key, target, head) => ipcRenderer.invoke("preview:proxy", key, target, head),
    cliStatus: () => ipcRenderer.invoke("cli:status"),
    cliInstall: (config) => ipcRenderer.invoke("cli:install", config),
    cliUninstall: () => ipcRenderer.invoke("cli:uninstall"),
    cliShare: (config) => ipcRenderer.invoke("cli:config", config),
    capture: (rect) => ipcRenderer.invoke("page:capture", rect),
    coworkPdf: (html, opts) => ipcRenderer.invoke("cowork:pdf", html, opts),
    imapFetch: (c) => ipcRenderer.invoke("imap:fetch", c),
    imapForget: (c) => ipcRenderer.invoke("imap:forget", c),
    imapSaved: (c) => ipcRenderer.invoke("imap:saved", c),
    sharedSessions: () => ipcRenderer.invoke("sessions:list"),
    saveSharedSession: (s) => ipcRenderer.invoke("sessions:save", s),
    removeSharedSession: (id) => ipcRenderer.invoke("sessions:remove", id),
    sharedFolder: (id) => ipcRenderer.invoke("sessions:folder", id),
    onSharedSessions: (cb) => void ipcRenderer.on("sessions:changed", (_e, list) => cb(list)),
    openExternal: (url) => ipcRenderer.invoke("open", url),
    revealFolder: (path) => ipcRenderer.invoke("folder:reveal", path),
    worktree: {
      create: (root, name) => ipcRenderer.invoke("worktree:create", root, name),
      status: (dir) => ipcRenderer.invoke("worktree:status", dir),
      merge: (dir, message) => ipcRenderer.invoke("worktree:merge", dir, message),
      discard: (dir) => ipcRenderer.invoke("worktree:discard", dir),
    },

    googleSignIn: (opts) => ipcRenderer.invoke("google", opts),
    accountSignIn: (config) => ipcRenderer.invoke("account:google", config),
    cancelAccountSignIn: () => ipcRenderer.invoke("account:cancel"),
    setBusy: (on, label) => ipcRenderer.invoke("busy", !!on, label),
    showWindow: () => ipcRenderer.invoke("window:show"),

    browser: {
      open: () => ipcRenderer.invoke("browser:open"),
      clear: () => ipcRenderer.invoke("browser:clear"),
      send: (method, params) => ipcRenderer.invoke("browser:send", method, params),
      picture: () => ipcRenderer.invoke("browser:picture"),
      watch: (on, size) => ipcRenderer.invoke("browser:watch", on, size),
      onEvent: (cb) => void ipcRenderer.on("browser:event", (_e, method, params) => cb(method, params)),
      onClosed: (cb) => void ipcRenderer.on("browser:closed", () => cb()),
      onFrame: (cb) => {
        const on = (_e, jpeg, size) => cb(jpeg, size);
        ipcRenderer.on("browser:frame", on);
        return () => void ipcRenderer.removeListener("browser:frame", on);
      },
    },

    oauth: {
      providers: () => ipcRenderer.invoke("oauth:providers"),
      connect: (provider, opts) => ipcRenderer.invoke("oauth:connect", provider, opts),
      token: (provider) => ipcRenderer.invoke("oauth:token", provider),
      all: () => ipcRenderer.invoke("oauth:all"),
      disconnect: (provider) => ipcRenderer.invoke("oauth:disconnect", provider),
      onEvent: (cb) => void ipcRenderer.on("oauth:event", (_e, ev) => cb(ev)),
    },
    composio: {
      user: () => ipcRenderer.invoke("composio:user"),
      connect: (toolkit) => ipcRenderer.invoke("composio:connect", toolkit),
    },
    ghosthand: {
      arm: (opts) => ipcRenderer.invoke("ghosthand:arm", opts),
      disarm: () => ipcRenderer.invoke("ghosthand:disarm"),
      stop: (label) => ipcRenderer.invoke("ghosthand:stop", label),
      status: (s) => ipcRenderer.invoke("ghosthand:status", s),
      ask: (req) => ipcRenderer.invoke("ghosthand:ask", req),
      resolved: (id) => ipcRenderer.invoke("ghosthand:resolved", id),
      theme: (t) => ipcRenderer.invoke("ghosthand:theme", t),
      observe: (what, args) => ipcRenderer.invoke("ghosthand:observe", what, args),
      act: (actions, opts) => ipcRenderer.invoke("ghosthand:act", actions, opts),
      screenshot: (opts) => ipcRenderer.invoke("ghosthand:screenshot", opts),
      minimize: () => ipcRenderer.invoke("ghosthand:minimize"),
      onEvent: (cb) => void ipcRenderer.on("ghosthand:event", (_e, ev) => cb(ev)),
    },

    overlay: {
      publish: (state) => ipcRenderer.invoke("overlay:publish", state),
      frame: () => ipcRenderer.invoke("overlay:frame"),
      toggle: () => ipcRenderer.invoke("overlay:toggle"),
      yieldFocus: () => ipcRenderer.invoke("overlay:yield"),
      onCommand: (cb) => void ipcRenderer.on("overlay:cmd", (_e, cmd) => cb(cmd)),
    },

    /* v8: the native Direct3D 12 + DXR renderer for the 3D sandbox (Windows) */
    native: {
      start: () => ipcRenderer.invoke("native:start"),
      stop: () => ipcRenderer.invoke("native:stop"),
      send: (type, data) => ipcRenderer.send("native:send", type, data),
      bounds: (rect, holes, show) => ipcRenderer.send("native:bounds", rect, holes, show),
      snapshot: () => ipcRenderer.invoke("native:snapshot"),
      licenses: () => ipcRenderer.invoke("native:licenses"),
      onEvent: (cb) => {
        const on = (_e, m) => cb(m);
        ipcRenderer.on("native:event", on);
        return () => void ipcRenderer.removeListener("native:event", on);
      },
    },

    updateState: () => ipcRenderer.invoke("update:state"),
    checkForUpdates: () => ipcRenderer.invoke("update:check"),
    downloadUpdate: () => ipcRenderer.invoke("update:download"),
    restartToUpdate: () => ipcRenderer.invoke("update:restart"),
    onUpdate: (cb) => void ipcRenderer.on("update:changed", (_e, s) => cb(s)),
  });
}
