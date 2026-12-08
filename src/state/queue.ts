/* Messages written while Spark works. They're sent one by one as it finishes. */

import { create } from "zustand";
import type { Attachment } from "@/core/types";

export interface Queued {
  id: string;
  text: string;
  attachments: Attachment[];
}

interface QueueState {
  items: Record<string, Queued[] | undefined>;
  add(sid: string, text: string, attachments: Attachment[], first?: boolean): void;
  remove(sid: string, id: string): void;
  /** the next one, taken out */
  next(sid: string): Queued | null;
  forget(sid: string): void;
}

const uid = () => Math.random().toString(36).slice(2, 10);

export const useQueue = create<QueueState>((set, get) => ({
  items: {},
  add: (sid, text, attachments, first) =>
    set((s) => {
      const q = { id: uid(), text, attachments };
      const list = s.items[sid] ?? [];
      return { items: { ...s.items, [sid]: first ? [q, ...list] : [...list, q] } };
    }),
  remove: (sid, id) => set((s) => ({ items: { ...s.items, [sid]: s.items[sid]?.filter((q) => q.id !== id) } })),
  next: (sid) => {
    const [q] = get().items[sid] ?? [];
    if (q) get().remove(sid, q.id);
    return q ?? null;
  },
  forget: (sid) => set((s) => ({ items: { ...s.items, [sid]: undefined } })),
}));
