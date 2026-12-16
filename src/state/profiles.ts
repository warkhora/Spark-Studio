/* ============================================================
   One workspace per account on a shared computer.

   Everything Spark keeps in localStorage (chats, settings, themes, SparkBuddies, keys, the
   onboarding flag…) belongs to the account that is signed in: the "owner". When another
   account signs in, or the owner signs out, the app asks for a switch and reloads. On the next
   load, before any of the app reads storage (main.tsx waits for `applyProfileSwitch`), the
   owner's keys are put away in IndexedDB under its uid and the other account's keys come back.
   Nothing of one account is in memory or in the live keys while the other is signed in.

   IndexedDB data (Cowork files, checkpoints, folder handles) lives in databases named per
   account (`dbName`). The account that owned this computer's data before 7.3.1 keeps the
   original names, so nothing moves for it.

   Put away as:  IndexedDB "spark-profiles" / "stash" / <uid>  →  { [key]: value }
   Device-level, never switched: the keys in DEVICE below.
   ============================================================ */

/** who the live keys belong to: a uid, or "guest" (signed out) */
const OWNER = "spark.owner";
/** the switch the last page asked for */
const SWITCH = "spark.switchTo";
/** a switch half done (the app closed in the middle): finished on the next load */
const JOURNAL = "spark.switching";
/** { [owner]: suffix of its IndexedDB names } */
const PROFILES = "spark.profiles";
/** a switch that couldn't be done (no room to put the data away) */
export const SWITCH_FAILED = "spark.switchFailed";

const DEVICE = new Set([OWNER, SWITCH, JOURNAL, PROFILES, SWITCH_FAILED, "spark.device", "spark.cloud.profile"]);
const GUEST = "guest";

const ls = (): Storage | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};
const get = (k: string) => ls()?.getItem(k) ?? null;
const set = (k: string, v: string) => ls()?.setItem(k, v);
const del = (k: string) => ls()?.removeItem(k);

/** the keys that belong to the signed-in account */
function accountKeys(): string[] {
  const s = ls();
  if (!s) return [];
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (k && k.startsWith("spark") && !DEVICE.has(k)) out.push(k);
  }
  return out;
}

function profiles(): Record<string, string> {
  try {
    const p = JSON.parse(get(PROFILES) || "{}");
    return p && typeof p === "object" ? p : {};
  } catch {
    return {};
  }
}

/** IndexedDB names: the original for the account that already had data here, one of its own for every other */
const suffix = (() => {
  const owner = get(OWNER);
  if (!owner) return "";
  const s = profiles()[owner];
  return typeof s === "string" ? s : `@${owner}`;
})();
export const dbName = (base: string) => base + suffix;

/* ---------------- the stash (IndexedDB) ---------------- */

const STASH_DB = "spark-profiles";
function stashDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(STASH_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("stash");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function stash<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | void): Promise<T | undefined> {
  return stashDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const t = db.transaction("stash", mode);
        const req = fn(t.objectStore("stash"));
        t.oncomplete = () => {
          db.close();
          resolve(req ? (req.result as T) : undefined);
        };
        t.onerror = t.onabort = () => {
          db.close();
          reject(t.error ?? new Error("The account switch couldn't be saved."));
        };
      })
  );
}

/* ---------------- switching (runs before the app loads) ---------------- */

function restore(to: string, data: Record<string, string> | undefined) {
  for (const k of accountKeys()) del(k);
  for (const [k, v] of Object.entries(data ?? {})) set(k, v);
  const p = profiles();
  if (p[to] === undefined) p[to] = `@${to}`;
  set(PROFILES, JSON.stringify(p));
  set(OWNER, to);
}

/** do the switch the last page asked for. main.tsx awaits this before it imports the app. */
export async function applyProfileSwitch(): Promise<void> {
  if (!ls() || typeof indexedDB === "undefined") return;
  try {
    // a switch the app closed in the middle of: the old data is already put away
    const journal = get(JOURNAL);
    if (journal) {
      const { to } = JSON.parse(journal) as { from: string; to: string };
      restore(to, await stash<Record<string, string>>("readonly", (s) => s.get(to)));
      await stash("readwrite", (s) => s.delete(to));
      del(JOURNAL);
      del(SWITCH);
      return;
    }
    const to = get(SWITCH);
    const from = get(OWNER);
    if (!to || !from || to === from) {
      del(SWITCH);
      return;
    }
    const mine: Record<string, string> = {};
    for (const k of accountKeys()) mine[k] = get(k) ?? "";
    try {
      await stash("readwrite", (s) => s.put(mine, from));
    } catch {
      // nothing has changed yet: the app signs out of the new account and says why
      set(SWITCH_FAILED, to);
      del(SWITCH);
      return;
    }
    set(JOURNAL, JSON.stringify({ from, to }));
    restore(to, await stash<Record<string, string>>("readonly", (s) => s.get(to)));
    await stash("readwrite", (s) => s.delete(to));
    del(JOURNAL);
    del(SWITCH);
  } catch (e) {
    console.error("Spark couldn't switch accounts:", e);
  }
}

/* ---------------- asking for a switch (the app) ---------------- */

let switching = false;
let flush: () => void = () => undefined;
/** the store registers how to save what it holds in memory, for a switch */
export function setProfileFlush(fn: () => void) {
  flush = fn;
}

/**
 * The signed-in account is now `uid` (null: signed out). Returns true when the app is reloading
 * into that account's own workspace: the caller should then do nothing more.
 */
export function switchProfileTo(uid: string | null, legacyOwner?: string): boolean {
  if (switching || !ls()) return switching;
  const to = uid ?? GUEST;
  let owner = get(OWNER);
  if (!owner) {
    // before 7.3.1 there was one workspace: it belongs to the account it last synced with,
    // or else to whoever signs in first (it keeps the original database names)
    owner = legacyOwner || to;
    set(OWNER, owner);
    set(PROFILES, JSON.stringify({ ...profiles(), [owner]: "" }));
  }
  if (owner === to) {
    if (get(SWITCH_FAILED)) del(SWITCH_FAILED);
    return false;
  }
  // couldn't be done last time: the caller signs out instead of showing this data to `to`
  if (get(SWITCH_FAILED) === to) return false;
  switching = true;
  try {
    flush();
  } catch {
    /* saved as far as it could be */
  }
  set(SWITCH, to);
  location.reload();
  return true;
}

/** the switch to this account couldn't be done last time (cleared once read) */
export function takeSwitchFailure(uid: string | null): boolean {
  const failed = get(SWITCH_FAILED);
  if (!failed || failed !== (uid ?? GUEST)) return false;
  del(SWITCH_FAILED);
  return true;
}

/** a switch is underway: the page is reloading */
export const switchingProfile = () => switching;

/** the account whose data is live (null before anyone signed in) */
export const profileOwner = () => get(OWNER);
