/* Spark Cowork: the files, folders and open tabs, kept on this computer (IndexedDB) and, when
   signed in, in the account (./cloud). Every change goes through `change`, so the editors,
   the AI and undo all see the same thing. */

import { create } from "zustand";
import { revertStep } from "@/core/cowork/revert";
import { TEMPLATES } from "@/core/cowork/templates";
import { KIND_NAME, newId, type CoworkData, type CoworkFile, type CoworkFolder, type CoworkKind, type CoworkMeta } from "@/core/cowork/types";
import { load, save } from "./persist";

import { dbName } from "@/state/profiles";
/** one change in the action feed */
export interface FeedStep {
  id: string;
  file: string;
  label: string;
  by: "spark" | "you";
  at: number;
  before: CoworkData;
  after: CoworkData;
  /** the block, slide, element or cell it was about */
  target?: string;
  undone?: boolean;
}

export type HubPlace = "home" | "recent" | "starred" | "trash" | "folder" | "shared";

export interface PartnerCursor {
  file: string;
  target: string;
  label: string;
  at: number;
}

interface History {
  past: { data: CoworkData; key?: string; at: number }[];
  future: CoworkData[];
}

export interface CoworkState {
  ready: boolean;
  files: Record<string, CoworkFile>;
  folders: CoworkFolder[];
  /** open files, in tab order */
  tabs: string[];
  /** the open tab; null = the Hub */
  active: string | null;
  feed: FeedStep[];
  cursor: PartnerCursor | null;
  drawer: boolean;
  hub: { place: HubPlace; folder: string | null; kind: CoworkKind | "all"; query: string; tag: string | null; view: "grid" | "list" };
  /** what the editors are showing, for the AI: { file, target, text } */
  focus: { file: string; target?: string; selection?: string } | null;
}

const TABS = "spark.v7.cowork.tabs";
const UI = "spark.v7.cowork.ui";

const ui = load<{ tabs: string[]; active: string | null; drawer: boolean; hub?: Partial<CoworkState["hub"]> }>(TABS, { tabs: [], active: null, drawer: true });
const hubUi = load<Partial<CoworkState["hub"]>>(UI, {});

export const useCowork = create<CoworkState>(() => ({
  ready: false,
  files: {},
  folders: [],
  tabs: ui.tabs ?? [],
  active: ui.active ?? null,
  feed: [],
  cursor: null,
  drawer: ui.drawer !== false,
  hub: { place: "home", folder: null, kind: "all", query: "", tag: null, view: hubUi.view ?? "grid" },
  focus: null,
}));

const set = useCowork.setState;
const get = useCowork.getState;

/* ---------------- storage (IndexedDB) ---------------- */

/** one database per account on this computer (./profiles) */
const DB = dbName("spark-cowork");
let db: Promise<IDBDatabase> | null = null;
const open = () =>
  (db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("files");
      req.result.createObjectStore("meta");
      const v = req.result.createObjectStore("versions", { keyPath: "key" });
      v.createIndex("file", "file");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((e) => {
    db = null;
    throw e;
  }));

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | null> {
  return open()
    .then(
      (d) =>
        new Promise<T | null>((resolve) => {
          const t = d.transaction(store, mode);
          const req = fn(t.objectStore(store));
          t.oncomplete = () => resolve(req ? (req.result ?? null) : null);
          t.onerror = () => resolve(null);
          t.onabort = () => resolve(null);
        })
    )
    .catch(() => null);
}

let readyResolve: () => void = () => undefined;
export const coworkReady = new Promise<void>((r) => (readyResolve = r));
let started = false;

/** load everything (once, at launch) */
export function startCowork(): void {
  if (started) return;
  started = true;
  void (async () => {
    const all = (await tx<CoworkFile[]>("files", "readonly", (s) => s.getAll())) ?? [];
    const folders = (await tx<CoworkFolder[]>("meta", "readonly", (s) => s.get("folders"))) ?? [];
    const files = Object.fromEntries(all.filter((f) => f && f.id && f.data).map((f) => [f.id, f]));
    const tabs = get().tabs.filter((id) => files[id] && !files[id].trashed);
    set({ ready: true, files, folders: Array.isArray(folders) ? folders : [], tabs, active: get().active && files[get().active!] ? get().active : (tabs[0] ?? null) });
    readyResolve();
  })();
}

const dirty = new Set<string>();
let foldersDirty = false;
let timer: ReturnType<typeof setTimeout> | null = null;

function persist() {
  if (timer) return;
  timer = setTimeout(flush, 600);
}

export async function flush(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  const ids = [...dirty];
  dirty.clear();
  const files = get().files;
  if (ids.length)
    await tx("files", "readwrite", (s) => {
      for (const id of ids) {
        if (files[id]) s.put(files[id], id);
        else s.delete(id);
      }
    });
  if (foldersDirty) {
    foldersDirty = false;
    await tx("meta", "readwrite", (s) => void s.put(get().folders, "folders"));
  }
}
if (typeof window !== "undefined") window.addEventListener("beforeunload", () => void flush());

useCowork.subscribe((s, p) => {
  if (s.tabs !== p.tabs || s.active !== p.active || s.drawer !== p.drawer) save(TABS, { tabs: s.tabs, active: s.active, drawer: s.drawer });
  if (s.hub.view !== p.hub.view) save(UI, { view: s.hub.view });
});

const putFile = (f: CoworkFile) => {
  set((s) => ({ files: { ...s.files, [f.id]: f } }));
  dirty.add(f.id);
  persist();
};

/* ---------------- files ---------------- */

export const fileOf = (id: string | null | undefined): CoworkFile | undefined => (id ? get().files[id] : undefined);

/** a file by id, or by its title when the id doesn't match */
export function findFile(ref: string, kind?: CoworkKind): CoworkFile | undefined {
  const files = Object.values(get().files).filter((f) => !f.trashed && (!kind || f.kind === kind));
  const r = ref.trim();
  return get().files[r] && (!kind || get().files[r].kind === kind) ? get().files[r] : (files.find((f) => f.title.toLowerCase() === r.toLowerCase()) ?? files.find((f) => f.title.toLowerCase().includes(r.toLowerCase())));
}

export function createFile(kind: CoworkKind, opts: { template?: string; title?: string; data?: CoworkData; folder?: string | null; open?: boolean; tags?: string[] } = {}): CoworkFile {
  const t = TEMPLATES.find((x) => x.id === opts.template) ?? TEMPLATES.find((x) => x.kind === kind)!;
  const made = t.make();
  const now = Date.now();
  const f = {
    id: newId(),
    kind,
    title: (opts.title ?? made.title).slice(0, 200) || `Untitled ${KIND_NAME[kind]}`,
    folder: opts.folder !== undefined ? opts.folder : get().hub.place === "folder" ? get().hub.folder : null,
    tags: opts.tags ?? [],
    createdAt: now,
    updatedAt: now,
    openedAt: now,
    data: opts.data ?? made.data,
  } as CoworkFile;
  putFile(f);
  if (opts.open !== false) openFile(f.id);
  return f;
}

export function openFile(id: string): void {
  const f = fileOf(id);
  if (!f) return;
  if (f.trashed) patchMeta(id, { trashed: false });
  set((s) => ({ tabs: s.tabs.includes(id) ? s.tabs : [...s.tabs, id], active: id, files: { ...s.files, [id]: { ...s.files[id], openedAt: Date.now(), trashed: false } } }));
  dirty.add(id);
  persist();
  void autoVersion(id);
}

export function closeTab(id: string): void {
  set((s) => {
    const i = s.tabs.indexOf(id);
    const tabs = s.tabs.filter((x) => x !== id);
    return { tabs, active: s.active === id ? (tabs[Math.min(i, tabs.length - 1)] ?? null) : s.active };
  });
}

export const showHub = () => set({ active: null });

export function patchMeta(id: string, patch: Partial<Omit<CoworkMeta, "id" | "kind">>): void {
  const f = fileOf(id);
  if (!f) return;
  putFile({ ...f, ...patch, updatedAt: patch.openedAt && Object.keys(patch).length === 1 ? f.updatedAt : Date.now() } as CoworkFile);
}

export function duplicateFile(id: string): CoworkFile | undefined {
  const f = fileOf(id);
  if (!f) return;
  return createFile(f.kind, { title: `${f.title} (copy)`, data: structuredClone(f.data), folder: f.folder, tags: f.tags, open: false });
}

export function trashFile(id: string): void {
  patchMeta(id, { trashed: true });
  closeTab(id);
}

export function deleteForever(id: string): void {
  closeTab(id);
  set((s) => {
    const files = { ...s.files };
    delete files[id];
    return { files, feed: s.feed.filter((x) => x.file !== id) };
  });
  history.delete(id);
  dirty.add(id);
  persist();
  void tx("versions", "readwrite", (s) => {
    const idx = s.index("file").openCursor(IDBKeyRange.only(id));
    idx.onsuccess = () => {
      const c = idx.result;
      if (c) {
        c.delete();
        c.continue();
      }
    };
  });
}

/* ---------------- folders ---------------- */

export function createFolder(name: string, parent: string | null = null): CoworkFolder {
  const f: CoworkFolder = { id: newId(), name: name.trim().slice(0, 80) || "New folder", parent, createdAt: Date.now() };
  set((s) => ({ folders: [...s.folders, f] }));
  foldersDirty = true;
  persist();
  return f;
}

export function renameFolder(id: string, name: string): void {
  set((s) => ({ folders: s.folders.map((f) => (f.id === id ? { ...f, name: name.trim().slice(0, 80) || f.name } : f)) }));
  foldersDirty = true;
  persist();
}

/** the folder goes; what was in it moves up a level */
export function deleteFolder(id: string): void {
  const gone = get().folders.find((f) => f.id === id);
  if (!gone) return;
  for (const f of Object.values(get().files)) if (f.folder === id) patchMeta(f.id, { folder: gone.parent });
  set((s) => ({ folders: s.folders.filter((f) => f.id !== id).map((f) => (f.parent === id ? { ...f, parent: gone.parent } : f)) }));
  foldersDirty = true;
  persist();
}

export function folderPath(id: string | null): CoworkFolder[] {
  const out: CoworkFolder[] = [];
  const all = get().folders;
  for (let f = all.find((x) => x.id === id); f && out.length < 20; f = all.find((x) => x.id === f!.parent)) out.unshift(f);
  return out;
}

/* ---------------- changes, undo and the action feed ---------------- */

const history = new Map<string, History>();
const hist = (id: string) => {
  let h = history.get(id);
  if (!h) history.set(id, (h = { past: [], future: [] }));
  return h;
};

export interface ChangeOpts {
  /** shown in the action feed (AI steps) */
  label?: string;
  by?: "spark" | "you";
  target?: string;
  /** typing in the same place within a moment is one undo step */
  coalesce?: string;
}

/** change a file's contents. Returns the step id for AI changes. */
export function change<T extends CoworkData>(id: string, mutate: (d: T) => T, opts: ChangeOpts = {}): string | null {
  const f = fileOf(id);
  if (!f) return null;
  const before = f.data;
  const after = mutate(f.data as T);
  if (after === before) return null;
  const h = hist(id);
  const now = Date.now();
  const last = h.past[h.past.length - 1];
  if (!(opts.coalesce && last?.key === opts.coalesce && now - last.at < 1200)) h.past.push({ data: before, key: opts.coalesce, at: now });
  else last.at = now;
  if (h.past.length > 200) h.past.shift();
  h.future = [];
  putFile({ ...f, data: after, updatedAt: now } as CoworkFile);
  if (opts.by === "spark" || opts.label) {
    const step: FeedStep = { id: newId(), file: id, label: opts.label ?? "Edited", by: opts.by ?? "you", at: now, before, after, target: opts.target };
    set((s) => ({ feed: [...s.feed.slice(-149), step], ...(opts.by === "spark" && opts.target ? { cursor: { file: id, target: opts.target, label: opts.label ?? "Editing", at: now } } : {}) }));
    return step.id;
  }
  return null;
}

export const canUndo = (id: string) => (history.get(id)?.past.length ?? 0) > 0;
export const canRedo = (id: string) => (history.get(id)?.future.length ?? 0) > 0;

export function undo(id: string): boolean {
  const f = fileOf(id);
  const h = history.get(id);
  const prev = h?.past.pop();
  if (!f || !h || !prev) return false;
  h.future.push(f.data);
  putFile({ ...f, data: prev.data, updatedAt: Date.now() } as CoworkFile);
  return true;
}

export function redo(id: string): boolean {
  const f = fileOf(id);
  const h = history.get(id);
  const next = h?.future.pop();
  if (!f || !h || !next) return false;
  h.past.push({ data: f.data, at: Date.now() });
  putFile({ ...f, data: next, updatedAt: Date.now() } as CoworkFile);
  return true;
}

/** take back one step of the feed; later edits elsewhere in the file stay */
export function undoStep(stepId: string): { ok: boolean; kept: number } {
  const step = get().feed.find((x) => x.id === stepId);
  const f = step && fileOf(step.file);
  if (!step || !f || step.undone) return { ok: false, kept: 0 };
  const { data, kept } = revertStep(f.kind, f.data, step.before, step.after);
  const h = hist(f.id);
  h.past.push({ data: f.data, at: Date.now() });
  h.future = [];
  putFile({ ...f, data, updatedAt: Date.now() } as CoworkFile);
  set((s) => ({ feed: s.feed.map((x) => (x.id === stepId ? { ...x, undone: true } : x)) }));
  return { ok: true, kept };
}

/** add a line to the feed that isn't a change (the partner's notes) */
export function note(file: string, label: string): void {
  const f = fileOf(file);
  if (!f) return;
  set((s) => ({ feed: [...s.feed.slice(-149), { id: newId(), file, label, by: "spark", at: Date.now(), before: f.data, after: f.data, undone: true }] }));
}

export const setFocus = (focus: CoworkState["focus"]) => {
  const cur = get().focus;
  if (cur?.file === focus?.file && cur?.target === focus?.target && cur?.selection === focus?.selection) return;
  set({ focus });
};

/* ---------------- versions ---------------- */

export interface Version {
  key: string;
  file: string;
  at: number;
  title: string;
  name?: string;
  auto?: boolean;
  data: CoworkData;
}

export async function saveVersion(id: string, name?: string, auto = false): Promise<void> {
  const f = fileOf(id);
  if (!f) return;
  const at = Date.now();
  await tx("versions", "readwrite", (s) => void s.put({ key: `${id}:${at}`, file: id, at, title: f.title, name, auto, data: f.data } satisfies Version));
  const list = await versionsOf(id);
  // keep 40: the oldest automatic ones go first
  const extra = list.length - 40;
  if (extra > 0) {
    const drop = [...list.filter((v) => v.auto), ...list.filter((v) => !v.auto)].sort((a, b) => a.at - b.at).slice(0, extra);
    await tx("versions", "readwrite", (s) => drop.forEach((v) => s.delete(v.key)));
  }
}

export async function versionsOf(id: string): Promise<Version[]> {
  const list = (await tx<Version[]>("versions", "readonly", (s) => s.index("file").getAll(IDBKeyRange.only(id)))) ?? [];
  return list.sort((a, b) => b.at - a.at);
}

/** an automatic snapshot, at most every 10 minutes of a file's life */
const lastAuto = new Map<string, number>();
async function autoVersion(id: string) {
  const now = Date.now();
  if (now - (lastAuto.get(id) ?? 0) < 600_000) return;
  lastAuto.set(id, now);
  const latest = (await versionsOf(id))[0];
  const f = fileOf(id);
  if (!f || (latest && (latest.at >= f.updatedAt || now - latest.at < 600_000))) return;
  await saveVersion(id, undefined, true);
}
useCowork.subscribe((s, p) => {
  if (s.files === p.files) return;
  for (const id of s.tabs) if (s.files[id] !== p.files[id]) void autoVersion(id);
});

export function restoreVersion(v: Version): void {
  const f = fileOf(v.file);
  if (!f) return;
  const restore = () => change(f.id, () => v.data, { label: `Restored the version from ${new Date(v.at).toLocaleString()}`, by: "you" });
  // the restore is undoable either way: a failed safety copy doesn't block it
  void saveVersion(f.id, "Before restoring an older version", true).then(restore, restore);
}

/* ---------------- the account (./cloud) ---------------- */

/** a file from another computer */
export function applyRemoteFile(f: CoworkFile): void {
  const here = fileOf(f.id);
  putFile({ ...f, openedAt: here?.openedAt ?? f.openedAt });
}

export function removeRemoteFile(id: string): void {
  if (!fileOf(id)) return;
  closeTab(id);
  set((s) => {
    const files = { ...s.files };
    delete files[id];
    return { files };
  });
  dirty.add(id);
  persist();
}

export function applyRemoteFolders(folders: CoworkFolder[]): void {
  set({ folders });
  foldersDirty = true;
  persist();
}

/* ---------------- what the partner sees ---------------- */

/** a few lines about the open files, for every partner turn */
export function coworkContext(): string {
  const s = get();
  const open = s.tabs.map((id) => s.files[id]).filter(Boolean);
  const recent = Object.values(s.files)
    .filter((f) => !f.trashed && !s.tabs.includes(f.id))
    .sort((a, b) => (b.openedAt ?? b.updatedAt) - (a.openedAt ?? a.updatedAt))
    .slice(0, 6);
  const line = (f: CoworkFile) => `- ${f.title} (${KIND_NAME[f.kind]}, id ${f.id}${f.id === s.active ? ", on screen" : ""})`;
  const focus = s.focus && s.files[s.focus.file] ? `\nThe user is at ${s.focus.target ? `"${s.focus.target}" in ` : ""}${s.files[s.focus.file].title}${s.focus.selection ? `, with this selected: "${s.focus.selection.slice(0, 600)}"` : ""}.` : "";
  return `[Spark Cowork]
You're the user's co-creator in Spark Cowork, working right inside their documents, presentations, spreadsheets, Motion animations, SpeedMail mailbox and Canvas boards with the cowork_* tools. Read a file before you change it, change only what was asked, and say in a sentence or two what you did; the user sees each change and can undo it. For spelling, grammar or tone passes on a document, use track changes (cowork_docs_edit with track: true) so the user can accept or dismiss each one. In SpeedMail you only ever write drafts: the user reads them and presses Send, so never say a message was sent.
Open files:
${open.length ? open.map(line).join("\n") : "- none"}${recent.length ? `\nOther recent files:\n${recent.map(line).join("\n")}` : ""}${focus}`;
}
