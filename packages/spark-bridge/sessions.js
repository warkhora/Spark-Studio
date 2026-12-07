/* Conversations shared between the Spark Studio app and the `spark` command on this computer.

     ~/.spark-studio/sessions.json         what there is: titles, folders, who is working on it
     ~/.spark-studio/sessions/<id>.json    one conversation

   Both programs write here after every change and watch for what the other one writes, so a
   task started in the terminal shows up in the app's sidebar while it runs, and the other way
   around. Files are readable by this user only, and never hold API keys. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const HOME = process.env.SPARK_STUDIO_HOME || path.join(os.homedir(), ".spark-studio");
const INDEX = path.join(HOME, "sessions.json");
const DIR = path.join(HOME, "sessions");
const LOCK = path.join(HOME, ".lock");
const KEEP = 100;
const MAX_BYTES = 12_000_000;

const validId = (id) => typeof id === "string" && /^[\w-]{1,64}$/.test(id);
const fileOf = (id) => path.join(DIR, `${id}.json`);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function writeFile(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  // Windows refuses to replace a file somebody is reading right now
  for (let i = 0; ; i++) {
    try {
      return fs.renameSync(tmp, file);
    } catch (e) {
      if (i >= 20) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      sleep(15);
    }
  }
}
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** one program at a time changes the list */
function locked(fn) {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  let mine = false;
  for (let i = 0; i < 40 && !mine; i++) {
    try {
      fs.closeSync(fs.openSync(LOCK, "wx"));
      mine = true;
    } catch {
      try {
        if (Date.now() - fs.statSync(LOCK).mtimeMs > 4000) fs.rmSync(LOCK, { force: true });
      } catch {
        /* gone already */
      }
      sleep(15);
    }
  }
  try {
    return fn();
  } finally {
    if (mine) fs.rmSync(LOCK, { force: true });
  }
}

/** is the program that was working on it still there? */
export function working(meta) {
  if (!meta || meta.status !== "running" || !meta.pid) return false;
  try {
    process.kill(meta.pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

const metaOf = (s) => ({ id: s.id, title: s.title, mode: s.mode, cwd: s.cwd ?? null, source: s.source, by: s.by, status: s.status, pid: s.pid, createdAt: s.createdAt, updatedAt: s.updatedAt, turns: s.messages.filter((m) => m.role === "user").length });

/** newest first */
export function list() {
  const all = readJson(INDEX)?.sessions;
  return (Array.isArray(all) ? all : []).filter((m) => validId(m?.id)).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function read(id) {
  if (!validId(id)) return null;
  const s = readJson(fileOf(id));
  return s && s.id === id && Array.isArray(s.messages) && Array.isArray(s.history) ? s : null;
}

/** pictures are the only big thing in a conversation */
const withoutPictures = (s) => ({
  ...s,
  history: s.history.map((m) => (m.attachments || m.images ? { ...m, attachments: undefined, images: undefined } : m)),
  messages: s.messages.map((m) => ({ ...m, attachments: undefined, blocks: m.blocks?.map((b) => (b.image ? { ...b, image: undefined } : b)) })),
});

/** `by` is the program that writes: "cli" or "app" */
export function write(session, by) {
  if (!validId(session?.id) || !Array.isArray(session.messages) || !Array.isArray(session.history)) throw new Error("not a conversation");
  return locked(() => {
    const before = list().find((m) => m.id === session.id);
    const s = { ...session, by, source: before?.source ?? session.source ?? by, createdAt: before?.createdAt ?? session.createdAt ?? Date.now(), updatedAt: session.updatedAt ?? Date.now() };
    let text = JSON.stringify(s);
    if (text.length > MAX_BYTES) text = JSON.stringify(withoutPictures(s));
    if (text.length > MAX_BYTES) return metaOf(s);
    writeFile(fileOf(s.id), text);
    const all = [metaOf(s), ...list().filter((m) => m.id !== s.id)].sort((a, b) => b.updatedAt - a.updatedAt);
    for (const old of all.slice(KEEP)) fs.rmSync(fileOf(old.id), { force: true });
    writeFile(INDEX, JSON.stringify({ version: 1, sessions: all.slice(0, KEEP) }, null, 1));
    return metaOf(s);
  });
}

export function remove(id) {
  if (!validId(id) || !fs.existsSync(INDEX)) return;
  locked(() => {
    fs.rmSync(fileOf(id), { force: true });
    writeFile(INDEX, JSON.stringify({ version: 1, sessions: list().filter((m) => m.id !== id) }, null, 1));
  });
}

/** call back with the conversations another program changed; returns a function that stops it */
export function watch(mine, onChange) {
  const key = (m) => `${m.updatedAt}|${m.status}|${working(m)}`;
  let seen = new Map(list().map((m) => [m.id, key(m)]));
  let timer = null;
  const look = () => {
    timer = null;
    const now = list();
    const changed = now.filter((m) => m.by !== mine && seen.get(m.id) !== key(m));
    seen = new Map(now.map((m) => [m.id, key(m)]));
    if (changed.length) onChange(changed);
  };
  const soon = () => (timer ??= setTimeout(look, 60));
  let watcher = null;
  try {
    fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
    watcher = fs.watch(HOME, { persistent: false }, (_e, name) => (!name || String(name) === "sessions.json") && soon());
    watcher.on("error", () => watcher?.close());
  } catch {
    /* the slow look below still finds it */
  }
  // file events can get lost, and a program that was killed writes nothing
  const slow = setInterval(look, 5000);
  slow.unref?.();
  return () => {
    clearTimeout(timer);
    clearInterval(slow);
    watcher?.close();
  };
}
