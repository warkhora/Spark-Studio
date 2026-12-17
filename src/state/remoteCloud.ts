/* Mobile Remote in Firestore. Loaded when someone turns it on.

   remote_links/{link}          what the phone sees: tasks and open prompts (owner writes, link holders read)
   remote_links/{link}/inbox/*  what the phone asks for: a prompt, Accept/Deny, pause/stop (owner reads and deletes)

   The link id is the pairing secret: long, random, in the QR code, never listed.
   firestore.rules lets nobody list links, and the desktop throws the link away when Remote is turned off. */

import { collection, deleteDoc, doc, getDocs, onSnapshot, setDoc, Timestamp, type Unsubscribe } from "firebase/firestore";
import { auth, db } from "@/core/firebase";

export const LINKS = "remote_links";

export interface RemoteTask {
  sid: string;
  title: string;
  kind: string;
  state: string;
  label: string;
  snippet: string;
  at: number;
}

export interface RemotePrompt {
  sid: string;
  blockId: string;
  kind: "permission" | "approval" | "question";
  title: string;
  detail: string;
  ghost: boolean;
}

export interface RemoteSnapshot {
  device: string;
  tasks: RemoteTask[];
  prompts: RemotePrompt[];
  running: string | null;
  allowDecide: boolean;
}

export interface InboxItem {
  id: string;
  kind: "prompt" | "decide" | "stop" | "pause";
  sid?: string;
  text?: string;
  blockId?: string;
  decision?: "once" | "deny";
  at: number;
}

const uidNow = () => {
  const u = auth.currentUser;
  if (!u) throw new Error("Sign in to your Spark account to use Mobile Remote.");
  return u.uid;
};

/** the link's whole state, written again whenever what the phone sees changes */
export async function publish(link: string, createdAt: number, expiresAt: number, snap: RemoteSnapshot): Promise<void> {
  const owner = uidNow();
  await setDoc(doc(db, LINKS, link), { owner, createdAt, updatedAt: Date.now(), expiresAt: Timestamp.fromMillis(expiresAt), v: 1, ...snap });
}

export async function closeLink(link: string): Promise<void> {
  try {
    const items = await getDocs(collection(db, LINKS, link, "inbox"));
    await Promise.all(items.docs.map((d) => deleteDoc(d.ref)));
  } catch {
    /* the link goes anyway */
  }
  await deleteDoc(doc(db, LINKS, link));
}

export function watchInbox(link: string, onItem: (item: InboxItem) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    collection(db, LINKS, link, "inbox"),
    (snap) => {
      for (const ch of snap.docChanges()) {
        if (ch.type !== "added") continue;
        const d = ch.doc.data();
        const at = d.at instanceof Timestamp ? d.at.toMillis() : 0;
        void deleteDoc(ch.doc.ref).catch(() => undefined);
        onItem({ id: ch.doc.id, kind: d.kind, sid: d.sid, text: d.text, blockId: d.blockId, decision: d.decision, at });
      }
    },
    (e) => onError(e)
  );
}
