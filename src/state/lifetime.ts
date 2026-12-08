/* Lifetime usage (Settings → Usage & Budget): counted here, and added up with the account's other
   computers by ./cloud, which keeps one document for each of them. */

import { create } from "zustand";
import { addUse, fromLedger, merge, noLifetime, normalizeLifetime, totalRequests, type Lifetime } from "@/core/lifetime";
import { KEYS, load, remove, save } from "./persist";

interface Saved extends Lifetime {
  /** the computer that counted it */
  device: string;
  /** the account it belongs to; "" = not signed in yet */
  uid: string;
}

interface LifetimeState {
  mine: Lifetime;
  /** the account's other computers */
  others: Record<string, Lifetime>;
}

/** not part of a backup: restored on another computer, it's still that other computer */
const DEVICE = "spark.device";

export const device: string = (() => {
  const known = load<string>(DEVICE, "");
  if (/^[a-z0-9]{12}$/.test(known)) return known;
  const id = Math.random().toString(36).slice(2).padEnd(12, "0").slice(0, 6) + Math.random().toString(36).slice(2).padEnd(12, "0").slice(0, 6);
  save(DEVICE, id);
  return id;
})();

let uid = "";

function start(): Lifetime | null {
  const s = load<Partial<Saved> | null>(KEYS.lifetime, null);
  if (!s) return null;
  uid = s.uid ?? "";
  // a backup from another computer whose share is in the account anyway
  if (s.device !== device && uid) return noLifetime();
  return normalizeLifetime(s);
}

const saved = start();
export const useLifetime = create<LifetimeState>(() => ({ mine: saved ?? noLifetime(), others: {} }));

let timer: ReturnType<typeof setTimeout> | null = null;
export function saveLifetime(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  save(KEYS.lifetime, { ...useLifetime.getState().mine, device, uid } satisfies Saved);
}
useLifetime.subscribe((s, prev) => {
  if (s.mine !== prev.mine) timer ??= setTimeout(saveLifetime, 800);
});
if (typeof window !== "undefined") window.addEventListener("pagehide", saveLifetime);

/** called once by the store: before 6.1, only the ledger knew */
export function seedLifetime(...from: Parameters<typeof fromLedger>): void {
  if (saved) return;
  useLifetime.setState({ mine: fromLedger(...from) });
  saveLifetime();
}

export const recordUse = (use: Parameters<typeof addUse>[1]): void => useLifetime.setState((s) => ({ mine: addUse(s.mine, use) }));

export const allOf = (s: LifetimeState): Lifetime => merge([s.mine, ...Object.values(s.others)]);

/** somebody signed in: what was counted without an account is theirs, what another account used isn't */
export function lifetimeOf(account: string): void {
  if (account === uid) return;
  saveLifetime();
  const before = useLifetime.getState().mine;
  if (uid) {
    save(`${KEYS.lifetime}.${uid}`, { ...before, device, uid } satisfies Saved);
    const back = load<Saved | null>(`${KEYS.lifetime}.${account}`, null);
    remove(`${KEYS.lifetime}.${account}`);
    useLifetime.setState({ mine: back ? normalizeLifetime(back) : noLifetime(), others: {} });
  }
  uid = account;
  saveLifetime();
}

/** what the account knows of each computer */
export function lifetimeFromCloud(docs: Map<string, unknown>): void {
  const own = docs.get(device);
  const others = Object.fromEntries([...docs].filter(([id]) => id !== device).map(([id, d]) => [id, normalizeLifetime(d)]));
  useLifetime.setState((s) => {
    const there = own ? normalizeLifetime(own) : null;
    if (!there || totalRequests(there) <= totalRequests(s.mine)) return { others, mine: s.mine };
    // the same count, from before a crash or in an old backup; or this computer was reset and started from zero
    return { others, mine: there.since === s.mine.since ? there : merge([there, s.mine]) };
  });
}
