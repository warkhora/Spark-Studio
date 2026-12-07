/* Conversations shared with the `spark` command (packages/spark-bridge/sessions.js): hands the
   page what the terminal writes, and writes what the page changes. */

const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

function createSessions({ root, send, grant, confirm }) {
  let store = null;
  let stop = null;
  const load = async () => (store ??= await import(pathToFileURL(path.join(root, "packages", "spark-bridge", "sessions.js")).href));

  /** a conversation as the page sees it */
  const full = (meta) => {
    const s = store.read(meta.id);
    return s && { ...s, by: meta.by, source: meta.source, running: store.working(meta) };
  };

  return {
    /** what the terminal worked on last; from now on changes are reported */
    async list() {
      await load();
      stop ??= store.watch("app", (changed) => {
        const list = changed.map(full).filter(Boolean);
        if (list.length) send(list);
      });
      return store.list().filter((m) => m.by === "cli" || m.source === "cli").map(full).filter(Boolean);
    },
    async save(s) {
      await load();
      const before = store.list().find((m) => m.id === s?.id);
      // the terminal is writing this one
      if (before?.by === "cli" && store.working(before)) return false;
      // which folder belongs to a terminal conversation is the terminal's to say
      const cwd = before?.source === "cli" ? before.cwd : typeof s.cwd === "string" ? s.cwd : null;
      store.write({ id: s.id, title: String(s.title ?? ""), mode: s.mode, cwd, status: s.running ? "running" : "idle", pid: process.pid, createdAt: s.createdAt, updatedAt: s.updatedAt, messages: s.messages, history: s.history }, "app");
      return true;
    },
    async remove(id) {
      await load();
      store.remove(id);
    },
    /** open the folder a terminal conversation works in; the user is asked */
    async folder(id) {
      await load();
      const meta = store.list().find((m) => m.id === id);
      if (meta?.source !== "cli" || !meta.cwd || !fs.existsSync(meta.cwd)) return null;
      return (await confirm(meta.cwd)) ? grant(meta.cwd) : null;
    },
    stop: () => stop?.(),
  };
}

module.exports = { createSessions };
