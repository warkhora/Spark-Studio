/* App updates, from this project's GitHub Releases.

   Windows (installed) and Linux (AppImage): downloaded, checked against the checksum in the
   release's latest.yml, put in place, and the app starts again.
   macOS and the portable Windows app can't replace themselves (macOS only lets apps signed with
   a paid certificate do that): they say there's a new version and open its download page. */

const path = require("node:path");

const REPO = "warkhora/Spark-Studio";
const FIRST = 6_000;
const EVERY = 4 * 60 * 60_000;

/** is version a newer than b? ("6.1.0", "v6.1.0") */
function newer(a, b) {
  const n = (v) => /^v?(\d+)\.(\d+)\.(\d+)/.exec(v ?? "")?.slice(1).map(Number);
  const x = n(a);
  const y = n(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

function createUpdates({ app, fetch, send, auto, beforeRestart }) {
  const can = app.isPackaged && ((process.platform === "win32" && !process.env.PORTABLE_EXECUTABLE_FILE) || (process.platform === "linux" && !!process.env.APPIMAGE));
  /* phase: idle, checking, current, available, downloading, ready, error */
  let state = { phase: "idle", canInstall: can, version: null, notes: "", url: `https://github.com/${REPO}/releases/latest`, percent: 0, error: "" };
  let timer = null;
  let updater = null;

  const set = (patch) => {
    state = { ...state, ...patch };
    send(state);
    return state;
  };

  function engine() {
    if (updater) return updater;
    updater = require(path.join(__dirname, "server", "updater.cjs")).autoUpdater;
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.logger = null;
    // every call below reports its own failure
    updater.on("error", () => {});
    updater.on("download-progress", (p) => state.phase === "downloading" && set({ percent: Math.max(0, Math.min(100, Math.floor(p.percent))) }));
    return updater;
  }

  /** what a new release says about itself; null when there's none newer */
  async function look() {
    if (can) {
      const info = (await engine().checkForUpdates())?.updateInfo;
      if (!info || !newer(info.version, app.getVersion())) return null;
      const notes = Array.isArray(info.releaseNotes) ? info.releaseNotes.map((n) => n.note).join("\n\n") : info.releaseNotes;
      return { version: info.version, notes: notes || "" };
    }
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { accept: "application/vnd.github+json" }, credentials: "omit", signal: AbortSignal.timeout(20_000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    const j = await r.json();
    return newer(j.tag_name, app.getVersion()) ? { version: String(j.tag_name).replace(/^v/, ""), notes: j.body || "" } : null;
  }

  async function check({ quiet = false } = {}) {
    if (["checking", "downloading", "ready"].includes(state.phase)) return state;
    const before = state;
    if (!quiet) set({ phase: "checking", error: "" });
    try {
      const found = await look();
      if (!found) return set({ phase: "current", version: null, notes: "", error: "" });
      return set({ phase: "available", error: "", ...found, url: `https://github.com/${REPO}/releases/tag/v${found.version}` });
    } catch (e) {
      console.error("update check:", e.message);
      // without being asked, a failed check is nobody's business
      if (quiet) return set(before);
      return set({ phase: "error", error: "Couldn't reach GitHub to look for updates. Check your internet connection and try again." });
    }
  }

  async function download() {
    if (!can || state.phase === "downloading" || state.phase === "ready") return state;
    set({ phase: "downloading", percent: 0, error: "" });
    try {
      // also when the check was hours ago
      const r = await engine().checkForUpdates();
      if (r && newer(r.updateInfo.version, app.getVersion())) set({ version: r.updateInfo.version });
      await engine().downloadUpdate();
      return set({ phase: "ready", percent: 100 });
    } catch (e) {
      console.error("update download:", e.message);
      return set({ phase: "available", error: "The update couldn't be downloaded. Check your internet connection and try again." });
    }
  }

  function restart() {
    if (state.phase !== "ready") return;
    beforeRestart();
    // silently, then start the new version
    engine().quitAndInstall(true, true);
  }

  return {
    state: () => state,
    check: () => check(),
    download,
    restart,
    start() {
      // a copy run from its source code is updated with git
      if (!app.isPackaged || timer) return;
      const tick = () => auto() && void check({ quiet: true });
      setTimeout(tick, FIRST);
      timer = setInterval(tick, EVERY);
    },
  };
}

module.exports = { createUpdates, newer };
