/* Watches the connected project folder, so edits made in another editor (or by git, a
   build, the terminal…) show up in Spark Studio at once. */

const fs = require("node:fs");

const SKIP = new Set(["node_modules", ".git", "dist", "build", ".next", ".vercel", ".cache", "coverage", "__pycache__", ".venv", "venv", ".idea", ".turbo"]);
const QUIET_MS = 120; // editors save in bursts
const MAX_WAIT_MS = 800;

function createWatcher(send) {
  let watcher = null;
  let root = null;
  let pending = new Set();
  let timer = null;
  let first = 0;

  function flush() {
    clearTimeout(timer);
    timer = null;
    const paths = [...pending];
    pending = new Set();
    if (root && paths.length) send({ root, paths });
  }
  function stop() {
    clearTimeout(timer);
    timer = null;
    pending = new Set();
    root = null;
    try {
      watcher?.close();
    } catch {
      /* already closed */
    }
    watcher = null;
  }
  return {
    get root() {
      return root;
    },
    start(folder) {
      if (folder === root) return true;
      stop();
      try {
        watcher = fs.watch(folder, { recursive: true, persistent: false }, (_event, name) => {
          const rel = name ? String(name).replace(/\\/g, "/") : "";
          if (rel.split("/").some((part) => SKIP.has(part))) return;
          if (!pending.size) first = Date.now();
          pending.add(rel); // "" = something changed, we don't know what
          clearTimeout(timer);
          if (Date.now() - first > MAX_WAIT_MS) flush();
          else timer = setTimeout(flush, QUIET_MS);
        });
        watcher.on("error", stop); // e.g. the folder was deleted
        root = folder;
        return true;
      } catch (e) {
        console.error("can't watch the folder:", e.message);
        stop();
        return false;
      }
    },
    stop,
  };
}

module.exports = { createWatcher };
