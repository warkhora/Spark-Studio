/* ============================================================
   Real local-disk sync via the File System Access API.

   • A strictly sequential write queue (handles reject concurrent
     createWritable() on the same file).
   • Per-path coalescing: if a path is queued twice, only the newest
     content is written and both callers share the result.
   • Retry with exponential backoff, timed by the worker clock so it
     keeps progressing while the tab is in the background.
   • The directory handle is persisted in IndexedDB so the folder can
     be reconnected after reload with one click.
   ============================================================ */

import { isDesktop } from "../platform";
import { sleep } from "../runtime/clock";
import { pickNativeFolder, reviveNative, storeNative } from "./native";
import type { Files } from "./vfs";

import { dbName } from "@/state/profiles";
type Perm = "granted" | "denied" | "prompt";
export type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?: (d: { mode: "read" | "readwrite" }) => Promise<Perm>;
  requestPermission?: (d: { mode: "read" | "readwrite" }) => Promise<Perm>;
  values?: () => AsyncIterable<FileSystemHandle>;
};

export const diskSupported = () => isDesktop || (typeof window !== "undefined" && "showDirectoryPicker" in window);

export async function pickFolder(): Promise<DirHandle | null> {
  if (isDesktop) return pickNativeFolder();
  try {
    const picker = (window as unknown as { showDirectoryPicker: (o: { mode: string }) => Promise<DirHandle> }).showDirectoryPicker;
    return await picker({ mode: "readwrite" });
  } catch {
    return null;
  }
}

export async function ensurePermission(h: DirHandle, write = true): Promise<boolean> {
  const mode = write ? "readwrite" : "read";
  try {
    if ((await h.queryPermission?.({ mode })) === "granted") return true;
    return (await h.requestPermission?.({ mode })) === "granted";
  } catch {
    return false;
  }
}

async function hasPermission(h: DirHandle): Promise<boolean> {
  try {
    return (await h.queryPermission?.({ mode: "readwrite" })) === "granted";
  } catch {
    return false;
  }
}

async function subdir(root: DirHandle, parts: string[], create: boolean): Promise<FileSystemDirectoryHandle> {
  let dir: FileSystemDirectoryHandle = root;
  for (const p of parts) dir = await dir.getDirectoryHandle(p, { create });
  return dir;
}

/* ---------------- import ---------------- */

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", ".vercel", ".cache", "coverage", "__pycache__", ".venv", "venv", ".idea", ".turbo"]);
const TEXT_EXT = /\.(txt|md|mdx|json|jsonc|js|mjs|cjs|jsx|ts|tsx|css|scss|sass|less|html|htm|svg|xml|yml|yaml|toml|ini|env\.example|py|rb|go|rs|java|kt|swift|c|h|cpp|hpp|cs|php|sh|bat|ps1|sql|graphql|vue|svelte|astro|lua|r|dart|gitignore|editorconfig|prettierrc|eslintrc|lock)$/i;
const TEXT_NAMES = /^(Dockerfile|Makefile|LICENSE|README|Procfile|\.gitignore|\.npmrc|\.nvmrc)$/i;

const MAX_FILE_BYTES = 300_000;
/** source and text files; never .env secrets */
const importable = (name: string) => (TEXT_EXT.test(name) || TEXT_NAMES.test(name)) && (!/^\.env(\.|$)/.test(name) || name.endsWith(".example"));

export async function importFolder(
  root: DirHandle,
  opts: { maxFiles?: number; maxBytes?: number; maxFileBytes?: number } = {}
): Promise<{ files: Files; skipped: number }> {
  const maxFiles = opts.maxFiles ?? 400;
  const maxBytes = opts.maxBytes ?? 4_000_000;
  const maxFileBytes = opts.maxFileBytes ?? MAX_FILE_BYTES;
  const files: Files = {};
  let bytes = 0;
  let skipped = 0;

  async function walk(dir: DirHandle, prefix: string, depth: number) {
    if (depth > 8 || !dir.values) return;
    for await (const entry of dir.values()) {
      if (Object.keys(files).length >= maxFiles) return;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === "directory") {
        if (SKIP_DIRS.has(entry.name)) continue;
        await walk(entry as DirHandle, path, depth + 1);
      } else {
        if (!importable(entry.name)) {
          skipped++;
          continue;
        }
        const file = await (entry as FileSystemFileHandle).getFile();
        if (file.size > maxFileBytes || bytes + file.size > maxBytes) {
          skipped++;
          continue;
        }
        bytes += file.size;
        files[path] = { content: await file.text(), updatedAt: file.lastModified };
      }
    }
  }
  await walk(root, "", 0);
  return { files, skipped };
}

/* ---------------- sequential, coalescing, retry-safe write queue ---------------- */

export type SyncState = "queued" | "writing" | "synced" | "failed";
export interface SyncEvent {
  path: string;
  state: SyncState;
  bytes?: number;
  attempts?: number;
  error?: string;
}

type Op = { kind: "write"; content: string } | { kind: "delete" };
type Result = { ok: true; bytes: number; attempts: number } | { ok: false; error: string };
type Job = { path: string; op: Op; waiters: ((r: Result) => void)[] };

const MAX_ATTEMPTS = 5;
const queue: Job[] = [];
const listeners = new Set<(e: SyncEvent) => void>();
let draining = false;
let root: DirHandle | null = null;

export const setSyncRoot = (h: DirHandle | null) => {
  root = h;
};
export const getSyncRoot = () => root;
export const pendingWrites = () => queue.length;

export function onSync(fn: (e: SyncEvent) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const emit = (e: SyncEvent) => listeners.forEach((l) => l(e));

function enqueue(path: string, op: Op): Promise<Result> {
  if (!root) return Promise.resolve({ ok: false, error: "No local folder connected." });
  return new Promise((resolve) => {
    // coalesce with a job for the same path that has not started yet
    const existing = queue.find((j, i) => j.path === path && !(draining && i === 0));
    if (existing) {
      existing.op = op;
      existing.waiters.push(resolve);
    } else {
      queue.push({ path, op, waiters: [resolve] });
      emit({ path, state: "queued" });
    }
    void drain();
  });
}

export const queueWrite = (path: string, content: string) => enqueue(path, { kind: "write", content });
export const queueDelete = (path: string) => enqueue(path, { kind: "delete" });

async function runJob(job: Job): Promise<Result> {
  const parts = job.path.split("/").filter(Boolean);
  const name = parts.pop();
  if (!name || !root) return { ok: false, error: "Invalid path." };
  let lastErr = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      if (!(await hasPermission(root))) return { ok: false, error: "Folder write permission is not granted — reconnect the folder." };
      if (job.op.kind === "delete") {
        const dir = await subdir(root, parts, false);
        await dir.removeEntry(name);
        return { ok: true, bytes: 0, attempts: attempt };
      }
      const dir = await subdir(root, parts, true);
      const fh = await dir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(job.op.content);
      await w.close();
      return { ok: true, bytes: new Blob([job.op.content]).size, attempts: attempt };
    } catch (e) {
      lastErr = (e as Error)?.message || String(e);
      if ((e as Error)?.name === "NotFoundError" && job.op.kind === "delete") return { ok: true, bytes: 0, attempts: attempt };
      if (attempt < MAX_ATTEMPTS) await sleep(150 * 2 ** (attempt - 1));
    }
  }
  return { ok: false, error: `Failed after ${MAX_ATTEMPTS} attempts: ${lastErr}` };
}

async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    while (queue.length) {
      const job = queue[0];
      emit({ path: job.path, state: "writing" });
      const r = await runJob(job);
      queue.shift();
      emit(r.ok ? { path: job.path, state: "synced", bytes: r.bytes, attempts: r.attempts } : { path: job.path, state: "failed", error: r.error });
      job.waiters.forEach((w) => w(r));
      await sleep(4);
    }
  } finally {
    draining = false;
  }
}

/* ---------------- handle persistence (IndexedDB) ---------------- */

/** one database per account on this computer (./profiles) */
const DB = dbName("spark-studio");
const STORE = "handles";

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  try {
    const db = await idb();
    return await new Promise((resolve) => {
      const req = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function idbPut(key: string, value: unknown): Promise<void> {
  try {
    const db = await idb();
    db.transaction(STORE, "readwrite").objectStore(STORE).put(value, key);
  } catch {
    /* persistence is optional */
  }
}

async function idbDelete(key: string): Promise<void> {
  try {
    const db = await idb();
    db.transaction(STORE, "readwrite").objectStore(STORE).delete(key);
  } catch {
    /* ignore */
  }
}

/* ---------------- recent folders ----------------
   Metadata (name, last used) lives in localStorage so the menu renders
   instantly; the directory handles themselves can only be stored in
   IndexedDB. Recent folders are NEVER connected automatically — the user
   picks one, and the browser re-asks for permission on that click. */

export interface RecentFolder {
  id: string;
  name: string;
  lastUsed: number;
}

const RECENT_KEY = "spark.v2.recentFolders";
const MAX_RECENT = 8;

export function recentFolders(): RecentFolder[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((r) => r && typeof r.id === "string" && typeof r.name === "string") : [];
  } catch {
    return [];
  }
}

function saveRecent(list: RecentFolder[]): RecentFolder[] {
  const sorted = [...list].sort((a, b) => b.lastUsed - a.lastUsed).slice(0, MAX_RECENT);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(sorted));
  } catch {
    /* optional */
  }
  return sorted;
}

/** add (or bump) a folder in the recent list; returns the new list */
export async function rememberFolder(h: DirHandle): Promise<RecentFolder[]> {
  const list = recentFolders();
  let existing: RecentFolder | undefined;
  for (const r of list) {
    const other = await reviveNative(await idbGet<DirHandle>(`recent:${r.id}`));
    try {
      if (other && (await other.isSameEntry(h))) {
        existing = r;
        break;
      }
    } catch {
      /* handle from another origin/profile — treat as different */
    }
  }
  const id = existing?.id ?? Math.random().toString(36).slice(2, 10);
  await idbPut(`recent:${id}`, storeNative(h));
  const next = saveRecent([...list.filter((r) => r.id !== id), { id, name: h.name, lastUsed: Date.now() }]);
  // drop handles that fell off the end of the list
  for (const r of list) if (!next.some((n) => n.id === r.id)) void idbDelete(`recent:${r.id}`);
  return next;
}

export const loadRecentHandle = async (id: string) => reviveNative(await idbGet<DirHandle>(`recent:${id}`), true);

export async function forgetRecentFolder(id: string): Promise<RecentFolder[]> {
  await idbDelete(`recent:${id}`);
  return saveRecent(recentFolders().filter((r) => r.id !== id));
}

/** v2.2 stored a single auto-restored "root" handle: move it into the recent list once */
export async function migrateLegacyHandle(): Promise<RecentFolder[] | null> {
  const legacy = await idbGet<DirHandle>("root");
  if (!legacy) return null;
  await idbDelete("root");
  return rememberFolder(legacy);
}

/* ---------------- direct reads / folders (Code-mode direct editing) ---------------- */

/** read one file straight from the connected folder; null when missing or not connected */
export async function readDiskFile(path: string): Promise<string | null> {
  if (!root) return null;
  const parts = path.split("/").filter(Boolean);
  const name = parts.pop();
  if (!name) return null;
  try {
    const dir = await subdir(root, parts, false);
    const fh = await dir.getFileHandle(name);
    return await (await fh.getFile()).text();
  } catch {
    return null;
  }
}

/** a path another program just touched: its text, or what else it turned out to be */
export async function inspectDiskPath(path: string): Promise<{ kind: "file"; content: string } | { kind: "dir" | "gone" | "other" }> {
  const parts = path.split("/").filter(Boolean);
  const name = parts.pop();
  if (!root || !name) return { kind: "dir" };
  try {
    const dir = await subdir(root, parts, false);
    const fh = await dir.getFileHandle(name);
    if (!importable(name)) return { kind: "other" };
    const file = await fh.getFile();
    return file.size > MAX_FILE_BYTES ? { kind: "other" } : { kind: "file", content: await file.text() };
  } catch (e) {
    return { kind: (e as Error).name === "TypeMismatchError" ? "dir" : (e as Error).name === "NotFoundError" ? "gone" : "other" };
  }
}

/** a write to this path is waiting or under way */
export const writePending = (path: string) => queue.some((j) => j.path === path);

/** create a folder (and parents) in the connected folder */
export async function makeDiskDir(path: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!root) return { ok: false, error: "No local folder connected." };
  try {
    await subdir(root, path.split("/").filter(Boolean), true);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
