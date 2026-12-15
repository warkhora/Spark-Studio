/* Conversations shared with the `spark` command: what happens in the terminal shows up here as
   it happens, and what happens here can be continued there. The files are in ~/.spark-studio
   (packages/spark-bridge/sessions.js); the main process reads and writes them. */

import { desktop, type SharedSession } from "@/core/platform";
import { asMode } from "@/core/types";
import type { Session, UiMessage } from "@/core/types";
import { getSyncRoot } from "@/core/workspace/disk";
import { nativePath } from "@/core/workspace/native";
import { clearTick, tickTimeout } from "@/core/runtime/clock";
import { recordUse } from "./lifetime";
import { useStore } from "./store";

const RECENT = 20;
const EVERY_MS = 900;

/** the session (and whether it was running) that the shared copy already shows */
const shown = new Map<string, { session: Session; running: boolean }>();
const isRunning = (id: string) => useStore.getState().running === id;

/* ---------------- from the terminal ---------------- */

const settled = (messages: UiMessage[], running: boolean): UiMessage[] => (running ? messages : messages.map((m) => (m.status === "streaming" ? { ...m, status: "paused" as const } : m)));

function take(list: SharedSession[]) {
  const st = useStore.getState();
  let sessions = st.sessions;
  for (const s of list) {
    if (!s.messages.length || isRunning(s.id)) continue;
    const mine = sessions.find((x) => x.id === s.id);
    if (mine?.buddy) continue;
    const terminal = { cwd: s.cwd, running: s.running };
    const next: Session =
      mine && mine.updatedAt > s.updatedAt
        ? { ...mine, terminal }
        : {
            ...mine,
            id: s.id,
            title: s.title || mine?.title || "Terminal session",
            mode: asMode(s.mode),
            createdAt: s.createdAt,
            updatedAt: s.updatedAt,
            messages: settled(s.messages, s.running),
            history: s.history,
            pendingAsk: undefined,
            terminal,
          };
    // what the terminal used counts too, once: when the figures of a reply first arrive
    if (next.messages !== mine?.messages)
      for (const m of s.messages)
        if (m.role === "assistant" && m.usage && m.model && s.by === "cli" && !s.running && !mine?.messages.find((x) => x.id === m.id)?.usage)
          recordUse({ where: next.mode, model: m.model, usage: m.usage, cost: m.cost ?? null });
    shown.set(s.id, { session: next, running: false });
    sessions = mine ? sessions.map((x) => (x.id === s.id ? next : x)) : [next, ...sessions];
  }
  if (sessions !== st.sessions) useStore.setState({ sessions });
}

/* ---------------- to the terminal ---------------- */

const shareable = (s: Session) => !s.buddy && !s.partner && s.messages.length > 0 && s.history.length > 0;

async function give(s: Session) {
  const running = isRunning(s.id);
  shown.set(s.id, { session: s, running });
  const { disk } = useStore.getState();
  const folder = disk.connected && disk.owner === s.id ? nativePath(getSyncRoot()) : null;
  await desktop!
    .saveSharedSession({ id: s.id, title: s.title, mode: s.mode, cwd: folder ?? s.terminal?.cwd ?? null, running, createdAt: s.createdAt, updatedAt: s.updatedAt, messages: s.messages, history: s.history })
    .catch(() => false);
}

let timer: number | null = null;
async function flush() {
  timer = null;
  const { sessions } = useStore.getState();
  const here = new Set(sessions.map((s) => s.id));
  for (const id of [...shown.keys()])
    if (!here.has(id)) {
      shown.delete(id);
      await desktop!.removeSharedSession(id).catch(() => undefined);
    }
  for (const s of sessions) {
    const before = shown.get(s.id);
    if (!shareable(s) || s.terminal?.running || (before?.session === s && before.running === isRunning(s.id))) continue;
    await give(s);
  }
}
const soon = () => {
  timer ??= tickTimeout(() => void flush(), EVERY_MS);
};

/** desktop only; returns a function that stops it */
export function startCliSync(): () => void {
  if (!desktop) return () => undefined;
  let stop = () => undefined as void;
  let ended = false;
  desktop.onSharedSessions((list) => !ended && take(list));
  void desktop
    .sharedSessions()
    .then((list) => {
      if (ended) return;
      take(list);
      // older conversations stay where they are; the latest can be picked up in the terminal
      const { sessions } = useStore.getState();
      const recent = new Set(sessions.filter(shareable).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, RECENT));
      for (const s of sessions) if (!shown.has(s.id) && !recent.has(s)) shown.set(s.id, { session: s, running: false });
      const off = useStore.subscribe((s, prev) => (s.sessions !== prev.sessions || s.running !== prev.running) && soon());
      stop = () => {
        off();
        if (timer != null) clearTick(timer);
        timer = null;
      };
      soon();
    })
    .catch(() => undefined);
  return () => {
    ended = true;
    stop();
  };
}
