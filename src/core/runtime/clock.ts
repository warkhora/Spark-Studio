/* ============================================================
   Throttle-immune clock.
   Background tabs clamp setTimeout/setInterval (≥1s, sometimes
   minutes) and freeze rAF. A dedicated Web Worker's timers are not
   clamped the same way, so every agent-loop delay and HUD tick is
   driven from the worker. Elapsed time always uses performance.now()
   (monotonic, immune to wall-clock changes).
   ============================================================ */

const WORKER_SRC = `
const t = new Map();
self.onmessage = (e) => {
  const { op, id, ms } = e.data || {};
  if (op === 'timeout') t.set(id, setTimeout(() => { t.delete(id); self.postMessage(id); }, ms));
  else if (op === 'interval') t.set(id, setInterval(() => self.postMessage(id), ms));
  else if (op === 'clear') { const h = t.get(id); clearTimeout(h); clearInterval(h); t.delete(id); }
};`;

type Entry = { fn: () => void; repeat: boolean };

let worker: Worker | null = null;
let workerFailed = false;
const entries = new Map<number, Entry>();
const nativeHandles = new Map<number, number>();
let seq = 0;

function getWorker(): Worker | null {
  if (worker || workerFailed || typeof window === "undefined" || typeof Worker === "undefined") return worker;
  try {
    const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: "text/javascript" }));
    worker = new Worker(url);
    worker.onmessage = (e: MessageEvent<number>) => {
      const entry = entries.get(e.data);
      if (!entry) return;
      if (!entry.repeat) entries.delete(e.data);
      entry.fn();
    };
  } catch {
    workerFailed = true;
    worker = null;
  }
  return worker;
}

function schedule(fn: () => void, ms: number, repeat: boolean): number {
  const id = ++seq;
  entries.set(id, { fn, repeat });
  const w = getWorker();
  if (w) {
    w.postMessage({ op: repeat ? "interval" : "timeout", id, ms });
  } else {
    // graceful fallback (CSP blocks blob workers; the spark CLI runs in Node.js)
    const h = repeat
      ? setInterval(fn, ms)
      : setTimeout(() => {
          entries.delete(id);
          nativeHandles.delete(id);
          fn();
        }, ms);
    nativeHandles.set(id, h as unknown as number);
  }
  return id;
}

export const tickTimeout = (fn: () => void, ms: number) => schedule(fn, ms, false);
export const tickInterval = (fn: () => void, ms: number) => schedule(fn, ms, true);

export function clearTick(id: number): void {
  entries.delete(id);
  const h = nativeHandles.get(id);
  if (h != null) {
    clearTimeout(h);
    clearInterval(h);
    nativeHandles.delete(id);
  } else {
    worker?.postMessage({ op: "clear", id });
  }
}

/** await-able delay that keeps running in background tabs */
export const sleep = (ms: number) => new Promise<void>((r) => tickTimeout(r, ms));

export const now = () => performance.now();

/* ---- visibility ---- */
export const isHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

export function onVisibility(fn: (hidden: boolean) => void): () => void {
  const h = () => fn(isHidden());
  document.addEventListener("visibilitychange", h);
  return () => document.removeEventListener("visibilitychange", h);
}

/* ---- wake lock: keeps the screen (and full-rate timers) alive while working ---- */
type Sentinel = { release: () => Promise<void> };
let lock: Sentinel | null = null;

export async function holdWakeLock(): Promise<void> {
  try {
    const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<Sentinel> } };
    if (!nav.wakeLock || lock || isHidden()) return;
    lock = await nav.wakeLock.request("screen");
  } catch {
    lock = null;
  }
}

export function releaseWakeLock(): void {
  lock?.release().catch(() => undefined);
  lock = null;
}
