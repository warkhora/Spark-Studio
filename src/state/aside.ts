/* /btw: a question on the side. It's answered with the conversation in mind, also while Spark works,
   and it doesn't become part of the conversation. */

import { create } from "zustand";

export interface Aside {
  sid: string;
  question: string;
  text: string;
  status: "asking" | "done" | "failed";
}

interface AsideState {
  aside: Aside | null;
  stop: (() => void) | null;
  close(): void;
}

export const useAside = create<AsideState>((set, get) => ({
  aside: null,
  stop: null,
  close: () => {
    get().stop?.();
    set({ aside: null, stop: null });
  },
}));
