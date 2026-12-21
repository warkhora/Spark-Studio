/* ============================================================
   Chat sync: the minimal Chat's conversations follow the person between the desktop app and
   sparkstudioai.vercel.app/chat.

   users/{uid}/chats/{sessionId}   { v, title, createdAt, updatedAt, json }   one conversation
                                   { v, deleted: true, at }                   one the person deleted
   Inside users/{uid}, which firestore.rules already gives to that person alone.

   Only sessions made in the minimal Chat (`chatView`) sync; Code, Cowork and SparkBuddy
   conversations stay on the computer, as before. The newer copy wins, conversation by
   conversation. A conversation is sent once it's done (never mid-reply), as JSON (Firestore
   refuses some shapes a model's history can have), without pictures, under 900 KB.

   Every promise here is caught: an unhandled rejection would pause a running agent.
   ============================================================ */

import { onAuthStateChanged } from "firebase/auth";
import { collection, doc, onSnapshot, setDoc, type Unsubscribe } from "firebase/firestore";
import { auth, db } from "@/core/firebase";
import type { Attachment, ChatMsg, Session, UiMessage } from "@/core/types";
import { load, save } from "./persist";
import { sessionDeleted, useStore } from "./store";

const MAX = 900_000;
const TOMBSTONES = "spark.chatSync.deleted";

interface Remote {
  updatedAt: number;
  deleted?: boolean;
  title?: string;
  createdAt?: number;
  json?: string;
}

/** pictures stay on the device they were added on: the name goes, the picture doesn't */
const lighter = (a: Attachment): Attachment => (a.kind === "image" ? { id: a.id, name: a.name, kind: "binary", mime: a.mime, size: a.size } : a);

function payload(s: Session): string | null {
  let messages: UiMessage[] = s.messages.map((m) => (m.attachments?.length ? { ...m, attachments: m.attachments.map(lighter) } : m));
  let history: ChatMsg[] = s.history.map((h) => (h.role === "user" && h.attachments?.length ? { ...h, attachments: h.attachments.map(lighter) } : h));
  for (;;) {
    const json = JSON.stringify({ messages, history });
    if (json.length <= MAX) return json;
    // too long for one document: the oldest turns stay on this device only
    if (messages.length <= 2) return null;
    messages = messages.slice(Math.ceil(messages.length / 4));
    history = history.slice(Math.ceil(history.length / 4));
    while (history.length && history[0].role !== "user") history = history.slice(1);
  }
}

function sessionOf(id: string, r: Remote, here?: Session): Session | null {
  try {
    const { messages, history } = JSON.parse(r.json ?? "") as { messages: UiMessage[]; history: ChatMsg[] };
    if (!Array.isArray(messages) || !Array.isArray(history)) return null;
    return {
      ...(here ?? {}),
      id,
      mode: "chat",
      chatView: true,
      title: String(r.title || "New chat").slice(0, 80),
      createdAt: Number(r.createdAt) || r.updatedAt,
      updatedAt: r.updatedAt,
      // a reply cut off on the other device isn't still streaming here
      messages: messages.map((m) => (m.status === "streaming" ? { ...m, status: "stopped" } : m)) as UiMessage[],
      history,
    };
  } catch {
    return null;
  }
}

/** start syncing for whoever is signed in; returns stop */
export function startChatSync(): () => void {
  let stopUser: Unsubscribe | null = null;
  let stopDocs: Unsubscribe | null = null;
  let stopStore: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let uid: string | null = null;
  /** what the account holds, as last seen */
  let remote = new Map<string, Remote>();
  /** updatedAt of what was sent (or received), per conversation */
  const sent = new Map<string, number>();
  /** deleted here, not yet confirmed by the account */
  const tombstones = new Map<string, number>(Object.entries(load<Record<string, number>>(TOMBSTONES, {})));
  let applying = false;

  const keepTombstones = () => save(TOMBSTONES, Object.fromEntries(tombstones));
  const ref = (id: string) => doc(db, "users", uid!, "chats", id);

  const push = () => {
    timer = null;
    if (!uid) return;
    const st = useStore.getState();
    for (const s of st.sessions) {
      if (!s.chatView || !s.messages.length || st.running === s.id) continue;
      if ((sent.get(s.id) ?? 0) >= s.updatedAt || (remote.get(s.id)?.updatedAt ?? 0) >= s.updatedAt) continue;
      const json = payload(s);
      sent.set(s.id, s.updatedAt);
      if (!json) continue;
      void setDoc(ref(s.id), { v: 1, title: s.title, createdAt: s.createdAt, updatedAt: s.updatedAt, json }).catch(() => sent.delete(s.id));
    }
    for (const [id, at] of tombstones)
      void setDoc(ref(id), { v: 1, deleted: true, at, updatedAt: at })
        .then(() => {
          tombstones.delete(id);
          keepTombstones();
        })
        .catch(() => undefined);
  };
  const later = (ms = 1500) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(push, ms);
  };

  const onRemote = (list: Map<string, Remote>) => {
    remote = list;
    const st = useStore.getState();
    let sessions = st.sessions;
    const gone: string[] = [];
    for (const [id, r] of list) {
      const here = sessions.find((s) => s.id === id);
      if (r.deleted) {
        if (here?.chatView && here.updatedAt <= r.updatedAt && st.running !== id) gone.push(id);
        continue;
      }
      if (tombstones.has(id)) continue;
      if (here && (here.updatedAt >= r.updatedAt || st.running === id)) continue;
      const next = sessionOf(id, r, here);
      if (!next) continue;
      sent.set(id, r.updatedAt);
      sessions = here ? sessions.map((s) => (s.id === id ? next : s)) : [...sessions, next];
    }
    applying = true;
    try {
      if (sessions !== st.sessions) useStore.setState({ sessions });
      for (const id of gone) useStore.getState().deleteSession(id);
    } finally {
      applying = false;
    }
    later(300);
  };

  const onDeleted = (s: Session) => {
    if (!s.chatView || applying) return;
    tombstones.set(s.id, Date.now());
    keepTombstones();
    later(0);
  };
  sessionDeleted.add(onDeleted);

  stopUser = onAuthStateChanged(auth, (user) => {
    stopDocs?.();
    stopStore?.();
    stopDocs = stopStore = null;
    remote = new Map();
    sent.clear();
    uid = user?.uid ?? null;
    if (!uid) return;
    stopDocs = onSnapshot(
      collection(db, "users", uid, "chats"),
      (snap) => {
        const list = new Map<string, Remote>();
        snap.forEach((d) => {
          const x = d.data() as Remote & { at?: number };
          list.set(d.id, { ...x, updatedAt: Number(x.updatedAt ?? x.at) || 0 });
        });
        onRemote(list);
      },
      () => undefined
    );
    // a conversation that changed is sent once it rests: the end of a reply, a rename
    stopStore = useStore.subscribe((s, p) => {
      if (s.sessions !== p.sessions || s.running !== p.running) later();
    });
  });

  return () => {
    sessionDeleted.delete(onDeleted);
    if (timer) clearTimeout(timer);
    stopUser?.();
    stopDocs?.();
    stopStore?.();
  };
}
