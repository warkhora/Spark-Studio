/* Mobile Remote: follow and steer Spark from a phone.
   Turning it on makes a fresh random link (shown as a QR code). The phone opens the link on
   the Spark website and sees the tasks and the prompts waiting for an answer; what it sends
   comes through the link's inbox, and this computer decides what to do with it.
   Off by default, ends by itself after 12 hours, and turning it off deletes the link. */

import { create } from "zustand";
import type { Unsubscribe } from "firebase/firestore";
import { desktop } from "@/core/platform";
import { useAccount } from "./account";
import { useGhost } from "./ghost";
import { missionRows } from "./mission";
import { load, remove, save } from "./persist";
import { useQueue } from "./queue";
import type { InboxItem, RemoteSnapshot } from "./remoteCloud";
import { useStore } from "./store";

export const REMOTE_PAGE = "https://sparkstudioai.vercel.app/remote";
const KEY = "spark.remote";
const LIFETIME = 12 * 3_600_000;
const STALE = 120_000;

interface Saved {
  link: string;
  createdAt: number;
  expiresAt: number;
  allowDecide: boolean;
}

interface RemoteState {
  status: "off" | "starting" | "live" | "error";
  link: string | null;
  createdAt: number;
  expiresAt: number;
  /** the phone may Accept/Deny prompts (Ghosthand included) */
  allowDecide: boolean;
  error: string | null;
  /** when the phone last sent something */
  lastPhone: number | null;
}

const saved = load<Saved | null>(KEY, null);
export const useRemote = create<RemoteState>(() => ({ status: "off", link: null, createdAt: 0, expiresAt: 0, allowDecide: saved?.allowDecide ?? true, error: null, lastPhone: null }));

export const remoteUrl = (link: string) => `${REMOTE_PAGE}#${link}`;

/** 32 random bytes, base64url: the pairing secret */
function newLink(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const device = () => `Spark Studio on ${desktop ? ({ win32: "Windows", darwin: "macOS", linux: "Linux" } as Record<string, string>)[desktop.platform] ?? "desktop" : "the web"}`;

function snapshot(): RemoteSnapshot {
  const st = useStore.getState();
  const rows = missionRows(st);
  const busy = rows.filter((r) => r.state !== "idle");
  const tasks = [...busy, ...rows.filter((r) => r.state === "idle").slice(0, Math.max(0, 8 - busy.length))].slice(0, 30);
  return {
    device: device(),
    running: st.running,
    allowDecide: useRemote.getState().allowDecide,
    tasks: tasks.map((r) => ({ sid: r.sid, title: r.title.slice(0, 80), kind: r.kind, state: r.state, label: r.label.slice(0, 80), snippet: r.snippet.slice(0, 160), at: r.at })),
    prompts: rows.flatMap((r) => r.prompts).slice(0, 12).map((p) => ({ sid: p.sid, blockId: p.blockId, kind: p.kind, title: p.title.slice(0, 160), detail: p.detail.slice(0, 300), ghost: p.ghost })),
  };
}

let cloud: typeof import("./remoteCloud") | null = null;
let stopInbox: Unsubscribe | null = null;
const unsubs: (() => void)[] = [];
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let expiryTimer: ReturnType<typeof setTimeout> | null = null;
let lastPushed = "";
let lastPushAt = 0;
const recent: number[] = [];

function schedule() {
  if (pushTimer || useRemote.getState().status !== "live") return;
  const wait = Math.max(250, 1500 - (Date.now() - lastPushAt));
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void push();
  }, wait);
}

async function push() {
  const r = useRemote.getState();
  if (r.status !== "live" || !r.link || !cloud) return;
  const snap = snapshot();
  const json = JSON.stringify(snap);
  if (json === lastPushed) return;
  lastPushed = json;
  lastPushAt = Date.now();
  try {
    await cloud.publish(r.link, r.createdAt, r.expiresAt, snap);
  } catch (e) {
    lastPushed = "";
    useRemote.setState({ error: `Couldn't update your phone: ${(e as Error).message}` });
  }
}

async function handle(item: InboxItem) {
  const now = Date.now();
  // old or replayed requests do nothing
  if (!item.at || now - item.at > STALE || item.at - now > STALE) return;
  while (recent.length && now - recent[0] > 60_000) recent.shift();
  if (recent.length >= 30) return;
  recent.push(now);
  useRemote.setState({ lastPhone: now });
  const st = useStore.getState();
  const rows = missionRows(st);
  switch (item.kind) {
    case "decide": {
      if (!useRemote.getState().allowDecide || !item.blockId) return;
      // only a prompt that's open right now
      const p = rows.flatMap((r) => r.prompts).find((x) => x.blockId === item.blockId);
      if (!p || p.kind === "question") return;
      const yes = item.decision === "once";
      if (p.kind === "permission") st.decidePermission(p.blockId, yes ? "once" : "deny");
      else st.decideApproval(p.blockId, yes);
      st.toast(`${yes ? "Accepted" : "Denied"} from your phone: ${p.title.slice(0, 80)}`, "info");
      return;
    }
    case "prompt": {
      const text = (item.text ?? "").trim().slice(0, 4000);
      if (!text) return;
      const sid = item.sid && st.sessions.some((s) => s.id === item.sid) ? item.sid : st.activeId;
      if (st.running) {
        useQueue.getState().add(sid, text, []);
        st.toast("A message from your phone is waiting for the running task.", "info");
        return;
      }
      if (st.activeId !== sid) st.openTarget(sid);
      st.toast("Message from your phone", "info");
      await useStore.getState().send(text, []);
      return;
    }
    case "stop":
    case "pause":
      if (!st.running || (item.sid && st.running !== item.sid)) return;
      if (item.kind === "stop") st.stop();
      else st.pauseRun();
      return;
  }
}

/** fresh: a new link (and QR code); otherwise the saved one comes back after a restart */
export async function startRemote(fresh = true): Promise<void> {
  if (useRemote.getState().status === "starting") return;
  if (useAccount.getState().status !== "signedIn") {
    useRemote.setState({ status: "error", error: "Sign in to your Spark account to use Mobile Remote." });
    return;
  }
  await stopListening();
  const old = load<Saved | null>(KEY, null);
  const reuse = !fresh && old && old.expiresAt > Date.now() + 60_000 ? old : null;
  if (fresh && old?.link) void import("./remoteCloud").then((c) => c.closeLink(old.link)).catch(() => undefined);
  const link = reuse?.link ?? newLink();
  const createdAt = reuse?.createdAt ?? Date.now();
  const expiresAt = reuse?.expiresAt ?? createdAt + LIFETIME;
  useRemote.setState({ status: "starting", error: null, link, createdAt, expiresAt });
  try {
    cloud = await import("./remoteCloud");
    lastPushed = "";
    await cloud.publish(link, createdAt, expiresAt, snapshot());
    stopInbox = cloud.watchInbox(link, (i) => void handle(i), (e) => useRemote.setState({ status: "error", error: `Mobile Remote stopped listening: ${e.message}` }));
    unsubs.push(useStore.subscribe(schedule), useGhost.subscribe(schedule), useQueue.subscribe(schedule));
    expiryTimer = setTimeout(() => void stopRemote(), expiresAt - Date.now());
    save(KEY, { link, createdAt, expiresAt, allowDecide: useRemote.getState().allowDecide } satisfies Saved);
    useRemote.setState({ status: "live" });
  } catch (e) {
    await stopListening();
    useRemote.setState({ status: "error", error: (e as Error).message.includes("permission") ? "Your Spark account refused Mobile Remote. Sign in again and retry." : (e as Error).message });
  }
}

async function stopListening() {
  stopInbox?.();
  stopInbox = null;
  for (const u of unsubs.splice(0)) u();
  if (pushTimer) clearTimeout(pushTimer);
  if (expiryTimer) clearTimeout(expiryTimer);
  pushTimer = expiryTimer = null;
}

export async function stopRemote(): Promise<void> {
  const { link } = useRemote.getState();
  await stopListening();
  remove(KEY);
  useRemote.setState({ status: "off", link: null, error: null, lastPhone: null });
  if (link) await (cloud ?? (await import("./remoteCloud"))).closeLink(link).catch(() => undefined);
}

export function setAllowDecide(on: boolean): void {
  useRemote.setState({ allowDecide: on });
  const s = load<Saved | null>(KEY, null);
  if (s) save(KEY, { ...s, allowDecide: on });
  lastPushed = "";
  schedule();
}

/** after sign-in: a link that was on when Spark closed comes back, until it expires */
export function resumeRemote(): void {
  const s = load<Saved | null>(KEY, null);
  if (!s) return;
  if (s.expiresAt < Date.now() + 60_000) {
    remove(KEY);
    void import("./remoteCloud").then((c) => c.closeLink(s.link)).catch(() => undefined);
    return;
  }
  void startRemote(false);
}
