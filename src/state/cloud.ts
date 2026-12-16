/* ============================================================
   Cloud accounts and sync (Firebase).

   users/{uid}/spark/{item}   one document per theme, skill and SparkBuddy, plus
                              "prefs" and (opt-in, encrypted) "keys":
                              { kind, id, data, at }  or  { kind, id, deleted, at }
                              "usage-<computer>": what that computer has ever used (./lifetime)
   A subcollection, so nothing else the Firebase project keeps in users/{uid} is touched.

   Three-way merge (core/cloud/merge.ts) between this computer, the account, and the
   last version both agreed on. The base only moves when the server confirms, so quitting
   offline loses nothing. A missing item is never taken for a deletion: only deletions
   seen while signed in are sent.

   Every promise here is caught: an unhandled rejection would pause a running agent.
   ============================================================ */

import {
  browserPopupRedirectResolver,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as fbSignOut,
  type User,
} from "firebase/auth";
import { collection, doc, getDocsFromServer, onSnapshot, setDoc, waitForPendingWrites, writeBatch, type QuerySnapshot } from "firebase/firestore";
import { deriveKey, seal, unseal, type KeyState, type Sealed } from "@/core/cloud/crypto";
import { clean, COWORK_MAX, docIdOf, withKeys, type Data, type Item, type Kind, type SyncedBuddy, type SyncedPrefs, type SyncedProvider } from "@/core/cloud/items";
import { decide, GONE, hashOf } from "@/core/cloud/merge";
import { auth, db, emulatorAuthUrl, firebaseConfig } from "@/core/firebase";
import { desktop } from "@/core/platform";
import { normalizeCustomTheme, themeSignature } from "@/core/theme";
import { newBuddyConfig, type Session } from "@/core/types";
import { setUser, useAccount, type AccountUser } from "./account";
import { normalizeLifetime, totalRequests } from "@/core/lifetime";
import { device, lifetimeFromCloud, lifetimeOf, useLifetime } from "./lifetime";
import { KEYS, load, remove, save } from "./persist";
import { persistNow, useStore, type Store } from "./store";
import { applyRemoteFile, applyRemoteFolders, removeRemoteFile, useCowork } from "./cowork";
import type { CoworkFile, CoworkFolder } from "@/core/cowork/types";

/* ---------------- sign-in ---------------- */

const MESSAGES: Record<string, string> = {
  "auth/invalid-credential": "That email and password don't match.",
  "auth/wrong-password": "That email and password don't match.",
  "auth/user-not-found": "That email and password don't match.",
  "auth/email-already-in-use": "There's already an account with that email. Sign in instead.",
  "auth/account-exists-with-different-credential": "There's already an account with that email. Sign in with your password instead.",
  "auth/invalid-email": "That doesn't look like an email address.",
  "auth/missing-password": "Enter your password.",
  "auth/weak-password": "Use at least 6 characters for the password.",
  "auth/too-many-requests": "Too many attempts. Wait a few minutes, or reset your password.",
  "auth/network-request-failed": "Couldn't reach the sign-in service. Check your internet connection.",
  "auth/user-disabled": "This account has been disabled.",
  "auth/operation-not-allowed": "This way of signing in isn't turned on for Spark Studio.",
  "auth/unauthorized-domain": "Google sign-in isn't allowed from this address. Add it in Firebase → Authentication → Settings → Authorized domains.",
  "auth/popup-blocked": "Your browser blocked the Google window. Allow pop-ups and try again.",
  "permission-denied": "Your account can't store data yet: the Firestore rules for users/{your id} haven't been published.",
  unavailable: "Couldn't reach the sync service. Check your internet connection.",
  "resource-exhausted": "The sync service is over its limit for now. Try again later.",
};
const CANCELLED = new Set(["auth/popup-closed-by-user", "auth/cancelled-popup-request", "auth/user-cancelled"]);

function explain(e: unknown): string {
  const code = String((e as { code?: string })?.code ?? "");
  return MESSAGES[code] ?? MESSAGES[code.replace(/^firestore\//, "")] ?? (e as Error)?.message ?? "Something went wrong.";
}

/** runs a sign-in step; resolves false when the user backed out, throws a readable error otherwise */
async function attempt(fn: () => Promise<unknown>): Promise<boolean> {
  boot();
  try {
    await fn();
    return true;
  } catch (e) {
    if (CANCELLED.has(String((e as { code?: string })?.code))) return false;
    throw new Error(explain(e));
  }
}

const email = (e: string) => e.trim();
export const signIn = (e: string, password: string) => attempt(() => signInWithEmailAndPassword(auth, email(e), password));
export const signUp = (e: string, password: string) => attempt(() => createUserWithEmailAndPassword(auth, email(e), password));
export const sendPasswordReset = (e: string) => attempt(() => sendPasswordResetEmail(auth, email(e)));

export const signInWithGoogle = () =>
  attempt(async () => {
    if (!desktop) return signInWithPopup(auth, new GoogleAuthProvider(), browserPopupRedirectResolver);
    // Google refuses embedded windows: the main process opens the system browser (electron/account.cjs)
    const r = await desktop.accountSignIn({ apiKey: firebaseConfig.apiKey, authDomain: firebaseConfig.authDomain, projectId: firebaseConfig.projectId, emulator: emulatorAuthUrl });
    if (!r.ok) throw r.cancelled ? Object.assign(new Error("cancelled"), { code: "auth/user-cancelled" }) : new Error(r.error);
    return signInWithCredential(auth, GoogleAuthProvider.credential(r.data.idToken, r.data.accessToken));
  });

const profile = (u: User): AccountUser => ({
  uid: u.uid,
  email: u.email ?? "",
  emailVerified: u.emailVerified,
  name: u.displayName ?? "",
  photo: u.photoURL ?? "",
  created: Date.parse(u.metadata.creationTime ?? "") || undefined,
  password: u.providerData.some((p) => p.providerId === "password"),
});

let booted = false;
/** follow the signed-in user (once) */
export function boot(): void {
  if (booted) return;
  booted = true;
  onAuthStateChanged(auth, (u) => {
    stop();
    // another account than the one whose data is here: the page reloads into its own workspace
    if (setUser(u ? profile(u) : null) || !u) return;
    lifetimeOf(u.uid);
    start(u.uid);
  });
}

export async function signOut(forget: boolean): Promise<void> {
  // give edits made a moment ago a chance to reach the account
  if (sent.size) await Promise.race([waitForPendingWrites(db).catch(() => undefined), new Promise((r) => setTimeout(r, 2500))]);
  stop();
  remove(KEY);
  if (forget) remove(STATE);
  savedState = "";
  await fbSignOut(auth).catch(() => undefined);
  setUser(null);
}

/** out of Firebase only: the local data stays as it is (a switch that couldn't be done) */
export async function signOutQuietly(): Promise<void> {
  stop();
  await fbSignOut(auth).catch(() => undefined);
}

/** the onboarding was finished for this account (the local flag is per account already) */
export function markOnboarded(): void {
  const id = auth.currentUser?.uid;
  if (!id) return;
  void setDoc(doc(db, "users", id, "spark", "onboarding"), { kind: "onboarding", id: "onboarding", done: true, at: Date.now() }, { merge: true }).catch(() => undefined);
}

/* ---------------- sync state ---------------- */

interface SyncState {
  uid: string;
  base: Record<string, string>;
  edited: Record<string, number>;
  deleted: Record<string, number>;
  paused?: boolean;
}

/* Under spark.v2.* on purpose: a backup or a reset treats it together with the data it describes. */
const STATE = "spark.v2.cloud";
const KEY = "spark.cloud.key";

const fresh = (uid: string): SyncState => ({ uid, base: {}, edited: {}, deleted: {} });

interface Remote {
  kind: Kind;
  id: string;
  /** null = deleted */
  data: Data | null;
  hash: string;
  at: number;
}

let uid = "";
let state: SyncState = fresh("");
let remotes = new Map<string, Remote>();
/** versions written but not confirmed yet */
const sent = new Map<string, string>();
/** local versions last seen, to notice edits and deletions as they happen */
let seen = new Map<string, string>();
let ready = false;
let applying = false;
let unsubscribe: (() => void) | null = null;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

let keyState: KeyState | null = null;
/** the account's encrypted keys as last received */
let sealed: (Sealed & { at: number }) | null = null;
/** bumped on every stop, so work started before it doesn't finish after it */
let run = 0;

const items = () => collection(db, "users", uid, "spark");
const setSync = useAccount.setState;

/** the data is saved first: the base must never describe something that isn't on disk */
let savedState = "";
function saveState() {
  const now = JSON.stringify(state);
  if (now === savedState) return;
  persistNow();
  save(STATE, state);
  savedState = now;
}

function stop() {
  run++;
  unsubscribe?.();
  unsubscribe = null;
  if (pushTimer) clearTimeout(pushTimer);
  if (retryTimer) clearTimeout(retryTimer);
  if (usageTimer) clearTimeout(usageTimer);
  pushTimer = retryTimer = usageTimer = null;
  ready = false;
  remotes = new Map();
  sent.clear();
  sealed = null;
  keyState = null;
  sentUses = -1;
}

function start(id: string) {
  uid = id;
  const last = load<SyncState | null>(STATE, null);
  savedState = "";
  if (last?.uid && last.uid !== uid) {
    setSync({ sync: "ask", error: null });
    return;
  }
  state = last?.uid ? { ...fresh(uid), ...last } : fresh(uid);
  if (state.paused) setSync({ sync: "paused", error: null });
  else listen();
}

export function restart() {
  if (!uid) return;
  stop();
  start(uid);
}

export function pause(reason: string | null = null) {
  stop();
  state.paused = true;
  saveState();
  setSync({ sync: "paused", error: reason });
}

/** also the answer to "ask": from now on this computer's data belongs to this account */
export function resume() {
  stop();
  if (state.uid !== uid) state = fresh(uid);
  delete state.paused;
  saveState();
  listen();
}

function listen() {
  setSync({ sync: "connecting", error: null });
  saveState();
  keyState = load<KeyState | null>(KEY, null);
  setSync({ keys: keyState ? "on" : "off" });
  seen = versions();
  const unsubStore = useStore.subscribe(onLocalChange);
  const unsubUse = useLifetime.subscribe(() => ready && sendUsage(15_000));
  const unsubSnap = onSnapshot(items(), { includeMetadataChanges: true }, onRemote, failed);
  const unsubCowork = useCowork.subscribe((c, p) => (c.files !== p.files || c.folders !== p.folders || c.ready !== p.ready) && onCoworkChange());
  unsubscribe = () => {
    unsubCowork();
    if (coworkTimer) clearTimeout(coworkTimer);
    unsubStore();
    unsubUse();
    unsubSnap();
  };
}

/** stop on any refusal: carrying on would send the same refused write again and again */
function failed(e: unknown) {
  stop();
  setSync({ sync: "error", error: explain(e) });
  if ((e as { code?: string }).code !== "permission-denied") retryTimer = setTimeout(restart, 30_000);
}

/* ---------------- this computer's side ---------------- */

function localItems(s: Store = useStore.getState()): Map<string, Item> {
  const out = new Map<string, Item>();
  const add = (kind: Kind, id: string, raw: unknown) => {
    const data = clean(kind, id, raw as Data);
    if (data) out.set(docIdOf(kind, id), { kind, id, data });
  };
  for (const t of s.settings.customThemes) add("theme", t.id, t);
  for (const k of s.settings.skills) add("skill", k.id, k);
  for (const x of s.sessions) if (x.buddy) add("buddy", x.id, x.buddy);
  add("prefs", "prefs", s.settings);
  if (keyState) add("keys", "keys", s.settings);
  const cw = useCowork.getState();
  if (cw.ready) {
    tooBig.clear();
    for (const f of Object.values(cw.files)) {
      const data = synced(f);
      if (data) add("cowork", f.id, data);
      else tooBig.add(docIdOf("cowork", f.id));
    }
    if (cw.folders.length || state.base[docIdOf("cowork", "_folders")]) add("cowork", "_folders", foldersItem(cw.folders));
  }
  return out;
}

/** Cowork files too big for the account: they stay here, and aren't taken for deleted */
const tooBig = new Set<string>();
const projections = new WeakMap<CoworkFile, Data | null>();
function synced(f: CoworkFile): Data | null {
  if (projections.has(f)) return projections.get(f)!;
  const { openedAt: _opened, id: _id, ...rest } = f;
  const data = JSON.stringify(rest).length > COWORK_MAX ? null : (rest as unknown as Data);
  projections.set(f, data);
  return data;
}
let lastFolders: { list: CoworkFolder[]; item: Data } | null = null;
const foldersItem = (list: CoworkFolder[]): Data => {
  if (lastFolders?.list !== list) lastFolders = { list, item: { folders: list } };
  return lastFolders.item;
};

const hashes = new WeakMap<object, string>();
const hashed = (d: Data) => {
  let h = hashes.get(d);
  if (!h) hashes.set(d, (h = hashOf(d)));
  return h;
};
const versions = () => new Map([...localItems()].map(([id, i]) => [id, hashed(i.data)]));

/** cheap enough for every streamed token: did anything that syncs change? */
function touches(s: Store, p: Store): boolean {
  if (s.settings !== p.settings || s.running !== p.running) return true;
  if (s.sessions === p.sessions) return false;
  const a = s.sessions.filter((x) => x.buddy);
  const b = p.sessions.filter((x) => x.buddy);
  return a.length !== b.length || a.some((x, i) => x.buddy !== b[i].buddy || x.id !== b[i].id);
}

function onLocalChange(s: Store, prev: Store) {
  if (applying || !touches(s, prev)) return;
  localChanged(s.running !== prev.running);
}

/** Cowork files change with every keystroke: looked at once typing pauses */
let coworkTimer: ReturnType<typeof setTimeout> | null = null;
function onCoworkChange() {
  if (applying) return;
  if (coworkTimer) clearTimeout(coworkTimer);
  coworkTimer = setTimeout(() => {
    coworkTimer = null;
    if (unsubscribe && !applying) localChanged(false);
  }, 1500);
}

function localChanged(runEnded: boolean) {
  const now = versions();
  let changed = false;
  for (const [id, h] of now)
    if (seen.get(id) !== h) {
      state.edited[id] = Date.now();
      delete state.deleted[id];
      changed = true;
    }
  for (const id of seen.keys())
    if (!now.has(id) && !tooBig.has(id)) {
      state.deleted[id] = Date.now();
      delete state.edited[id];
      changed = true;
    }
  seen = now;
  if (changed) saveState();
  // also after a run ends: changes to a busy SparkBuddy wait for it
  if (changed || runEnded) {
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(reconcile, 1000);
  }
}

/** set an account item on this computer; false = not now */
function apply(kind: Kind, id: string, data: Data): boolean {
  const { settings, sessions, running, updateBuddy } = useStore.getState();
  const patch = (p: Partial<typeof settings>) => useStore.setState({ settings: { ...useStore.getState().settings, ...p } });

  if (kind === "theme") {
    const t = normalizeCustomTheme({ ...data, id });
    const exists = settings.customThemes.some((x) => x.id === id);
    // a copy of a theme that's here under another id stays out: one copy of each
    if (t && !exists && settings.customThemes.some((x) => x.id !== id && themeSignature(x) === themeSignature(t))) return true;
    if (!t || (!exists && settings.customThemes.length >= 24)) return false;
    patch({ customThemes: exists ? settings.customThemes.map((x) => (x.id === id ? t : x)) : [...settings.customThemes, t] });
  } else if (kind === "skill") {
    const skill = { ...(data as unknown as (typeof settings.skills)[number]), updatedAt: Date.now() };
    const exists = settings.skills.some((x) => x.id === id);
    patch({ skills: exists ? settings.skills.map((x) => (x.id === id ? skill : x)) : [...settings.skills, skill] });
  } else if (kind === "buddy") {
    const b = data as unknown as SyncedBuddy;
    // missing optional fields must clear the ones here
    const full = { provider: undefined, model: undefined, effort: undefined, team: undefined, ...b };
    const here = sessions.find((x) => x.id === id);
    if (running === id) return false;
    if (here?.buddy) updateBuddy(id, full);
    else {
      // arrives paused: a schedule must not start running on two computers by itself
      const buddy = newBuddyConfig({ ...full, paused: b.schedule !== "manual" });
      const now = Date.now();
      const s: Session = here ? { ...here, title: b.name, mode: "cowork", buddy } : { id, title: b.name || "SparkBuddy", mode: "cowork", createdAt: now, updatedAt: now, messages: [], history: [], buddy };
      useStore.setState({ sessions: here ? sessions.map((x) => (x.id === id ? s : x)) : [...sessions, s] });
    }
  } else if (kind === "prefs") {
    const p = data as unknown as SyncedPrefs;
    const known = !p.theme.startsWith("custom:") || settings.customThemes.some((t) => t.id === p.theme);
    const own = Object.fromEntries(Object.entries(settings.models).filter(([k]) => k.startsWith("custom:")));
    patch({ ...p, theme: known ? p.theme : settings.theme, models: { ...own, ...p.models } });
  } else if (kind === "keys") {
    const next = (data as { providers: Record<string, SyncedProvider> }).providers;
    patch({ providers: Object.fromEntries(Object.entries(next).map(([k, v]) => [k, withKeys(settings.providers[k], v)])) });
  } else if (kind === "cowork") {
    if (!useCowork.getState().ready) return false;
    if (id === "_folders") applyRemoteFolders((data.folders as CoworkFolder[]) ?? []);
    else applyRemoteFile({ ...(data as unknown as CoworkFile), id });
  }
  return true;
}

/** remove an item that was deleted on another computer; false = not now */
function applyDelete(docId: string): boolean {
  const st = useStore.getState();
  const item = localItems(st).get(docId);
  if (!item) return true;
  if (item.kind === "theme") st.deleteCustomTheme(item.id as `custom:${string}`);
  else if (item.kind === "skill") st.deleteSkill(item.id);
  else if (item.kind === "cowork") {
    if (!useCowork.getState().ready) return false;
    if (item.id !== "_folders") removeRemoteFile(item.id);
  }
  else if (item.kind === "buddy") {
    if (st.running === item.id) return false;
    const s = st.sessions.find((x) => x.id === item.id)!;
    const used = s.messages.length || st.disk.owner === s.id || (st.activeId === s.id ? Object.keys(st.files).length : load<object | null>(`${KEYS.files}.${s.id}`, null));
    // its conversation and files exist only here: they stay, as an ordinary session
    if (used) useStore.setState({ sessions: st.sessions.map((x) => (x.id === s.id ? { ...x, buddy: undefined } : x)) });
    else st.deleteSession(s.id);
  }
  return true;
}

/* ---------------- the account's side ---------------- */

const parsed = new Map<string, Remote>();
function parse(raw: Data): Remote | null {
  const kind = raw.kind as Kind;
  const id = raw.id;
  if (typeof id !== "string" || !["theme", "skill", "buddy", "prefs", "cowork"].includes(kind)) return null;
  const at = Number(raw.at) || 0;
  if (raw.deleted) return { kind, id, data: null, hash: GONE, at };
  // a big document that hasn't changed since the last snapshot isn't worked out again
  const known = kind === "cowork" ? parsed.get(id) : undefined;
  if (known && known.at === at) return known;
  const data = clean(kind, id, (raw.data ?? {}) as Data);
  const r = data && { kind, id, data, hash: hashOf(data), at };
  if (r && kind === "cowork") parsed.set(id, r);
  return r;
}

function confirm(id: string, hash: string) {
  if (sent.get(id) === hash) state.base[id] = hash;
  sent.delete(id);
}

function onRemote(snap: QuerySnapshot) {
  if (snap.metadata.fromCache) {
    setSync({ sync: "offline" });
    return;
  }
  const usage = new Map(snap.docs.filter((d) => d.id.startsWith(USAGE)).map((d) => [d.id.slice(USAGE.length), d.data()]));
  if (snap.size === usage.size && Object.keys(state.base).length && !sent.size) {
    state = fresh(uid);
    pause("Your cloud copy was deleted, so sync is paused here. Nothing on this computer was removed.");
    return;
  }
  const next = new Map<string, Remote>();
  let keysDoc: Data | null = null;
  for (const d of snap.docs) {
    // our own write, not confirmed yet: what the server has is still the previous version
    if (d.metadata.hasPendingWrites) {
      const before = remotes.get(d.id);
      if (before) next.set(d.id, before);
      if (d.id === "keys") keysDoc = d.data();
      continue;
    }
    if (d.id === "keys") {
      keysDoc = d.data();
      continue;
    }
    const r = parse(d.data());
    if (!r || docIdOf(r.kind, r.id) !== d.id) continue;
    next.set(d.id, r);
    confirm(d.id, r.hash);
  }
  const keysPending = snap.docs.some((d) => d.id === "keys" && d.metadata.hasPendingWrites);
  if (!keysPending && remotes.has("keys")) next.set("keys", remotes.get("keys")!);
  remotes = next;
  ready = true;
  lifetimeFromCloud(usage);
  if (totalRequests(normalizeLifetime(usage.get(device))) < totalRequests(useLifetime.getState().mine)) sendUsage(2000);
  if (keysPending) reconcile();
  else void onKeysDoc(keysDoc).then(reconcile, reconcile);
}

async function onKeysDoc(raw: Data | null) {
  const mine = run;
  const at = Number(raw?.at) || 0;
  if (!raw || raw.deleted || typeof raw.box !== "string") {
    sealed = null;
    remotes.delete("keys");
    setSync({ cloudKeys: false });
    if (raw?.deleted && keyState && !sent.has("keys")) {
      forgetKey();
      useStore.getState().toast("API key sync was turned off on another computer. Your keys are still here.");
    }
    return;
  }
  const box = { salt: String(raw.salt), iv: String(raw.iv), box: raw.box, at };
  const same = sealed?.iv === box.iv;
  sealed = box;
  setSync({ cloudKeys: true });
  if (!keyState || (same && remotes.has("keys"))) return;
  try {
    const data = clean("keys", "keys", (await unseal(keyState, uid, box)) as Data)!;
    if (mine !== run) return;
    const hash = hashOf(data);
    remotes.set("keys", { kind: "keys", id: "keys", data, hash, at });
    confirm("keys", hash);
    setSync({ keys: "on" });
  } catch {
    if (mine !== run) return;
    // the passphrase was changed on another computer
    forgetKey();
    setSync({ keys: "locked" });
  }
}

/* ---------------- lifetime usage ---------------- */

const USAGE = "usage-";
let usageTimer: ReturnType<typeof setTimeout> | null = null;

function sendUsage(wait: number) {
  usageTimer ??= setTimeout(() => {
    usageTimer = null;
    const mine = run;
    const now = useLifetime.getState().mine;
    if (!unsubscribe || !ready || !now.rows.length || totalRequests(now) === sentUses) return;
    const n = totalRequests(now);
    setDoc(doc(items(), USAGE + device), { kind: "usage", id: device, ...now, at: Date.now() }).then(
      () => mine === run && (sentUses = n),
      (e) => mine === run && failed(e)
    );
  }, wait);
}
let sentUses = -1;

/* ---------------- merge ---------------- */

const ORDER: Kind[] = ["theme", "skill", "buddy", "prefs", "keys", "cowork"];
const newId = (kind: Kind) => (kind === "theme" ? "custom:" : "") + crypto.randomUUID().replace(/-/g, "").slice(0, 12);

function reconcile(): void {
  if (!ready || !unsubscribe) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = null;
  const local = localItems();
  const pushes: { docId: string; item: Item | null; kind: Kind; id: string; hash: string }[] = [];
  const pulls: { docId: string; r: Remote }[] = [];
  const copies: Remote[] = [];
  const drops: string[] = [];
  const settle = (docId: string, hash?: string) => {
    if (hash) state.base[docId] = hash;
    else delete state.base[docId];
    delete state.edited[docId];
    delete state.deleted[docId];
  };

  for (const docId of new Set([...local.keys(), ...remotes.keys(), ...Object.keys(state.base), ...Object.keys(state.deleted)])) {
    if (docId === "keys" && !keyState) continue;
    const item = local.get(docId);
    const r = remotes.get(docId);
    const hash = item ? hashed(item.data) : null;
    const push = () => item && sent.get(docId) !== hash && pushes.push({ docId, item, kind: item.kind, id: item.id, hash: hash! });
    switch (decide({ local: hash, remote: r?.hash, base: state.base[docId], editedAt: state.edited[docId], deletedAt: state.deleted[docId], remoteAt: r?.at })) {
      case "forget":
        settle(docId);
        break;
      case "agree":
        settle(docId, r!.hash);
        break;
      case "push":
        push();
        break;
      case "pushDelete":
        if (sent.get(docId) !== GONE) pushes.push({ docId, item: null, kind: r!.kind, id: r!.id, hash: GONE });
        break;
      case "pull":
        pulls.push({ docId, r: r! });
        break;
      case "pullDelete":
        drops.push(docId);
        break;
      case "both":
        if (r!.kind === "prefs" || (r!.kind === "cowork" && r!.id === "_folders")) pulls.push({ docId, r: r! });
        else if (r!.kind === "keys") {
          // unlocking the account's keys here: they win, and providers only this computer has are added
          const mine = (item!.data as { providers: Data }).providers;
          pulls.push({ docId, r: { ...r!, data: { providers: { ...mine, ...(r!.data as { providers: Data }).providers } } } });
        } else {
          copies.push(r!);
          push();
        }
    }
  }

  if (pulls.length || copies.length || drops.length) {
    applying = true;
    try {
      pulls.sort((a, b) => ORDER.indexOf(a.r.kind) - ORDER.indexOf(b.r.kind));
      for (const { docId, r } of pulls) if (apply(r.kind, r.id, r.data!)) settle(docId, r.hash);
      for (const r of copies)
        apply(r.kind, newId(r.kind), r.kind === "cowork" ? { ...r.data!, title: `${String(r.data!.title)} (from your account)`.slice(0, 200) } : { ...r.data!, name: `${String(r.data!.name)} (from your account)`.slice(0, 200) });
      for (const docId of drops) if (applyDelete(docId)) settle(docId, GONE);
    } finally {
      applying = false;
      seen = versions();
    }
  }
  saveState();
  // a copy is new here, and so is a merged set of keys: send those too
  if (copies.length || pulls.some((p) => p.r.kind === "keys")) pushTimer = setTimeout(reconcile, 50);
  if (pushes.length) void push(pushes);
  if (!sent.size) setSync({ sync: "synced", error: null, lastSynced: Date.now() });
}

async function push(list: { docId: string; item: Item | null; kind: Kind; id: string; hash: string }[]) {
  const mine = run;
  for (const p of list) sent.set(p.docId, p.hash);
  setSync({ sync: "syncing" });
  try {
    const at = Date.now();
    const bodies: [string, Data][] = [];
    for (const p of list) {
      if (p.kind === "keys" && p.item && keyState) bodies.push([p.docId, { kind: "keys", at, ...(await seal(keyState, uid, p.item.data)) }]);
      else if (p.kind !== "keys") bodies.push([p.docId, p.item ? { kind: p.kind, id: p.id, data: p.item.data, at } : { kind: p.kind, id: p.id, deleted: true, at }]);
    }
    if (mine !== run) return;
    for (let i = 0; i < bodies.length; i += 10) {
      const batch = writeBatch(db);
      for (const [id, body] of bodies.slice(i, i + 10)) batch.set(doc(items(), id), body);
      // resolves when the server has it; offline, Firestore keeps it and sends it later
      batch.commit().then(
        () => mine === run && setSync({ lastSynced: Date.now() }),
        (e) => mine === run && failed(e)
      );
    }
  } catch (e) {
    if (mine === run) failed(e);
  }
}

/* ---------------- API keys (opt-in) ---------------- */

function forgetKey() {
  keyState = null;
  remove(KEY);
  remotes.delete("keys");
  sent.delete("keys");
  seen.delete("keys");
  delete state.base.keys;
  delete state.edited.keys;
  delete state.deleted.keys;
  saveState();
  setSync({ keys: "off" });
}

export async function enableKeys(passphrase: string): Promise<void> {
  if (!ready) throw new Error("Wait until sync is connected.");
  const mine = run;
  const k = await deriveKey(passphrase, sealed?.salt);
  if (sealed) {
    try {
      await unseal(k, uid, sealed);
    } catch {
      throw new Error("That isn't the passphrase your keys were locked with.");
    }
  }
  if (mine !== run) return;
  keyState = k;
  save(KEY, k);
  setSync({ keys: "on" });
  seen = versions();
  if (sealed) {
    const box = sealed;
    await onKeysDoc({ ...box });
  }
  reconcile();
}

/** stop syncing keys and delete the encrypted copy from the account; keys on computers stay */
export function disableKeys(): void {
  forgetKey();
  sealed = null;
  setSync({ cloudKeys: false });
  // not awaited: offline it finishes when the connection is back
  setDoc(doc(items(), "keys"), { kind: "keys", deleted: true, at: Date.now() }).catch(failed);
}

/* ---------------- delete the cloud copy ---------------- */

export async function deleteCloudCopy(): Promise<void> {
  stop();
  remove(KEY);
  try {
    const all = await getDocsFromServer(items());
    for (let i = 0; i < all.docs.length; i += 400) {
      const batch = writeBatch(db);
      for (const d of all.docs.slice(i, i + 400)) batch.delete(d.ref);
      await batch.commit();
    }
  } catch (e) {
    const message = explain(e);
    restart();
    throw new Error(message);
  }
  state = fresh(uid);
  setSync({ cloudKeys: false, keys: "off" });
  pause("Your cloud copy was deleted. Everything on this computer is still here.");
}
