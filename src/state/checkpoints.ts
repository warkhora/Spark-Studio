/* What Spark changed in each conversation, kept on this computer (IndexedDB), so that it can be undone. */

import { create } from "zustand";
import { recordChange, without, type Checkpoint, type FileChange } from "@/core/workspace/checkpoints";
import type { ChatMsg, UiMessage } from "@/core/types";

import { dbName } from "@/state/profiles";
/** what the last undo took away */
export interface Undone {
  files: Record<string, FileChange>;
  checkpoints: Checkpoint[];
  /** the conversation as it was; absent when only files were put back */
  chat?: { messages: UiMessage[]; history: ChatMsg[] };
}

interface CheckpointState {
  lists: Record<string, Checkpoint[]>;
  undone: Record<string, Undone | undefined>;
}

export const useCheckpoints = create<CheckpointState>(() => ({ lists: {}, undone: {} }));

const EMPTY: Checkpoint[] = [];
export const checkpointsOf = (sid: string): Checkpoint[] => useCheckpoints.getState().lists[sid] ?? EMPTY;

/* ---------------- storage ---------------- */

/** one database per account on this computer (./profiles) */
const DB = dbName("spark-checkpoints");
const STORE = "sessions";

let db: Promise<IDBDatabase> | null = null;
const open = () =>
  (db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((e) => {
    db = null;
    throw e;
  }));

async function store<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  try {
    const d = await open();
    return await new Promise((resolve) => {
      const req = fn(d.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    // undo still works until the app is closed
    return null;
  }
}

const loading = new Map<string, Promise<void>>();

/** a conversation's checkpoints, from disk the first time */
export function loadCheckpoints(sid: string): Promise<void> {
  let p = loading.get(sid);
  if (!p) {
    p = store<Checkpoint[]>("readonly", (s) => s.get(sid)).then((list) => {
      if (list?.length && !useCheckpoints.getState().lists[sid]) useCheckpoints.setState((s) => ({ lists: { ...s.lists, [sid]: list } }));
    });
    loading.set(sid, p);
  }
  return p;
}

const timers = new Map<string, number>();
function saveSoon(sid: string) {
  window.clearTimeout(timers.get(sid));
  timers.set(
    sid,
    window.setTimeout(() => void store("readwrite", (s) => s.put(checkpointsOf(sid), sid)), 800)
  );
}

export function setCheckpoints(sid: string, list: Checkpoint[]): void {
  useCheckpoints.setState((s) => ({ lists: { ...s.lists, [sid]: list } }));
  saveSoon(sid);
}

export async function noteChange(sid: string, id: string, label: string, path: string, before: string | null, after: string | null): Promise<void> {
  if (before === after) return;
  await loadCheckpoints(sid);
  setCheckpoints(sid, recordChange(checkpointsOf(sid), id, label, path, before, after));
}

export const dropCheckpoints = (sid: string, ids: ReadonlySet<string>): void => setCheckpoints(sid, without(checkpointsOf(sid), ids));

export function forgetCheckpoints(sid: string): void {
  window.clearTimeout(timers.get(sid));
  loading.delete(sid);
  useCheckpoints.setState((s) => {
    const lists = { ...s.lists };
    const undone = { ...s.undone };
    delete lists[sid];
    delete undone[sid];
    return { lists, undone };
  });
  void store("readwrite", (s) => s.delete(sid));
}

export const setUndone = (sid: string, u: Undone | undefined): void => useCheckpoints.setState((s) => ({ undone: { ...s.undone, [sid]: u } }));
